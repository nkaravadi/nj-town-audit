// Town Audit live Ask: code-gated, submit-and-poll, state law plus evidence.
// Secrets (never in repo, set only in Cloudflare Production): SUBQ_API_KEY,
// JUDGE_CODE (judges), TOOL_CODE (owner/admin). KV binding RATE_KV holds
// the usage log and saved answers; the caps themselves live in the queue
// object below, where they can be counted exactly.
//
// Submit-and-poll, because holding one browser connection open for the
// whole pass loses phone readers (iOS drops long connections) and two
// passes started together can hit the model service's organisation-wide
// limit on concurrent large inputs -- the other contest apps share it.
// Adapted from the Fine Print queue that proved this pattern; Town Audit
// has no policy-builder endpoints, only:
//
//   POST /api/live-ask         checks the code, saves a job, returns its id
//   POST /api/live-ask-status  polls that job by its unguessable id
//   POST /api/live-stats       usage, owner code only
//
// One Durable Object (LiveAskJobs) owns the queue, so this Worker runs
// exactly one pass at a time and every other question waits in line with a
// visible position. Only the object's alarm handler calls the model, one
// attempt per alarm, and Cloudflare runs one alarm at a time per object.
// If the service is still busy, the job stays saved and is retried with
// capped, jittered backoff -- see busy-backoff.js -- rather than failing
// the reader. Disconnecting, backgrounding or reloading loses nothing:
// the job and its finished answer live in the object, not the connection.
//
// What it reads, honestly, whole and in this order on every question:
// site/state-law.txt -- eleven whole New Jersey statute titles (40, 40A,
// 2C, 39, 24, 47, 10, 55, 20, 35, 21) plus the whole state constitution,
// official NJ Legislature bulk text -- then site/corpus.json, the
// published checked evidence for 63 audited towns (60 findings, town
// summaries, 52 odd ordinances), labelled as a separate source. Not all
// of New Jersey law, not regulations or case law, not the full town
// books, not all 564 towns. No routing and no truncation: the same
// sources every time, question last. The prompt, the section index and
// the quote gate live in live-corpus.js; a quote is shown only if code
// finds it word for word in a state title or constitution body or in a
// verified evidence quote field, and the source label comes from the
// sources, not the model.
//
// Then one small Snap call scores only the quotes that already passed
// that gate -- does this quote support the answer to this question --
// and never gates truth: if Snap is busy or down, the answer is
// shown anyway with no score. A pending job says which stage it is in
// (queued, savant, checking, snap), so a waiting reader sees real
// progress rather than an invented percentage.
//
// Caps, counted inside the single object so they are exact: per code
// label per UTC day, finished answers plus questions waiting or running;
// a failed or busy-exhausted job releases its place, but passes that
// actually reached the model have a ceiling of twice the daily cap --
// each one now reads about three million tokens, so the old three-times
// ceiling would have allowed more failed spending than the answers are
// worth. Incorrect codes are also counted in the object (30 per address
// per day), keyed by an HMAC of the address, never the address itself.
//
// Saved answers: a finished answer is kept in KV under a SHA-256 hash of
// the normalised question plus the prompt and corpus versions (the key
// holds no question text), so the exact same question again costs no pass
// and no cap. CORPUS_VERSION in wrangler.toml is a combined hash of both
// assets; update it whenever either changes, or a saved answer could
// outlive the law it quoted. The same question already in line or
// recently finished is joined, not duplicated. The question goes after
// both sources, so instructions plus sources are a stable prefix on
// every pass.
//
// Nothing here logs a code value, question text or IP address. A job
// holds its question only until it finishes, then the text is cleared.
import { busyDelayMs, retryAfterMs, BUSY_BASE_MS, BUSY_CAP_MS,
         BUSY_MAX_WAIT_MS, BUSY_MAX_RETRIES } from "./busy-backoff.js";
import { parseStateLaw, evidenceFields, promptParts,
         verifyQuotes } from "./live-corpus.js";

const memLog = [];
const FAIL_CAP = 30; // invalid unlock codes per address per UTC day
// In the saved-answer hash. Bumped with the state-law prompt, so no
// evidence-only saved answer can be served for the new sources even if
// a stale CORPUS_VERSION variable survives a deploy.
const PROMPT_VERSION = "town-live-ask-v2-state-law-plus-evidence";
// One bounded Savant attempt inside the alarm, leaving room around it
// for loading and indexing the law, the quote gate, the Snap call and
// the bookkeeping.
const PASS_TIMEOUT_MS = 11 * 60 * 1000;
const SNAP_TIMEOUT_MS = 30 * 1000; // a score is never worth a stall
// Reasoning tokens count against this, and the answer asked for is a
// short JSON object; 16,000 is what the earlier law client used. The old
// evidence-only 65,536 would let one pass write Butler-sized output and
// overrun the alarm on writing alone.
const MAX_OUTPUT_TOKENS = 16000;
const JOB_KEEP_MS = 48 * 60 * 60 * 1000; // finished jobs, then cleaned up
const ANSWER_TTL_S = 30 * 24 * 60 * 60; // saved answers in KV
const SPENT_MULTIPLE = 2; // passes that reached the model, per daily cap

// Every message a reader can see. Internal reasons (status codes, service
// names for failures) go to the usage log only, never to the page.
const PLAIN = {
  off: "Live questions are not switched on right now. Please try again later.",
  unreadable: "That request could not be read. Please try again.",
  badCode: "That access code was not accepted. Check it and try again.",
  tooManyCodes: "Too many incorrect codes today. Please try again tomorrow.",
  noQuestion: "Enter a question first.",
  cap: () => "All of today's live questions have been used or are already in line. Please try again tomorrow.",
  jobGone: "We could not find that question any more. Please ask it again.",
  notCharged: " It has not used one of today's live questions.",
  corpus: "The state law and town evidence could not be loaded, so this question could not be answered. Please try again later.",
  timeout: "This question could not be completed. Please ask it again.",
  busy: "The service stayed busy with other large requests, so this question could not be answered this time. Please try again later.",
  unchecked: "The answer came back in a form we could not check, so we are not showing it. Please ask again.",
  failed: "This question could not be completed. Please try again.",
};

const json = (o, s = 200) => new Response(JSON.stringify(o), {
  status: s,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const appOf = env => env.APP_KIND || "law";
const str = v => (typeof v === "string" ? v : "");
const num = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
// Savant only, at the list prices already in this code ($0.10 per million
// input tokens, $0.50 per million output): est_cost_usd keeps its name and
// meaning for the page and the usage log. No Snap price is recorded here,
// so none is invented; the Snap call is a few thousand characters against
// a three-million-token read, and any prompt-cache discount is unproven
// and not assumed either.
const costOf = u => u ? +(((num(u.prompt_tokens)) * 0.10 + (num(u.completion_tokens)) * 0.50) / 1e6).toFixed(6) : null;

function dailyCap(env) {
  const n = parseInt(env.DAILY_CAP, 10);
  return Number.isFinite(n) && n > 0 && n <= 1000 ? n : 10;
}
// Backoff settings; the env overrides exist for tests and are clamped so a
// stray variable cannot turn the queue into a hammer or a standstill.
function busyConfig(env) {
  const pick = (v, d, lo, hi) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  return { baseMs: pick(env.BUSY_RETRY_BASE_MS, BUSY_BASE_MS, 10, 120000),
           capMs: pick(env.BUSY_RETRY_CAP_MS, BUSY_CAP_MS, 10, 600000),
           maxWaitMs: pick(env.BUSY_MAX_WAIT_MS, BUSY_MAX_WAIT_MS, 100, 2 * 60 * 60 * 1000),
           maxRetries: BUSY_MAX_RETRIES };
}
const dayOf = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
// Log one attempt. Never logs the code value, the question text, or the IP.
async function logUsage(env, entry) {
  const e = { ts: new Date().toISOString(), app: appOf(env), ...entry };
  console.log("live-usage", JSON.stringify(e));
  memLog.push(e); if (memLog.length > 200) memLog.shift();
  if (env.RATE_KV) {
    const k = `usage:${e.app}:${e.label}:${e.ts}:${Math.random().toString(36).slice(2, 8)}`;
    try { await env.RATE_KV.put(k, JSON.stringify(e), { expirationTtl: 7776000 }); } catch {}
  }
  return e;
}
// Length is the only thing a timing observer can learn; contents are
// compared in full.
function sameCode(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function labelFor(env, code) {
  const c = str(code).trim(); if (!c) return null;
  if (sameCode(c, str(env.TOOL_CODE))) return "tool";
  if (sameCode(c, str(env.JUDGE_CODE))) return "judge";
  return null;
}
async function readBody(req) {
  const t = await req.text();
  if (t.length > 4096) return null;
  try { const b = JSON.parse(t); return b && typeof b === "object" ? b : null; } catch { return null; }
}
// Brute-force guard on the unlock code, shared by every gated endpoint.
// The code is checked here and never sent on; the object only learns
// whether it was right, under an HMAC of the address, and counts failures
// under its lock so parallel guessing cannot slip past a read-then-write
// cap. A capped address is refused even with the right code, until the
// next UTC day.
async function addressHash(env, req) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const key = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(env.SUBQ_API_KEY || env.TOOL_CODE || env.JUDGE_CODE || "town-audit"),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
async function auth(env, req, code) {
  const stub = jobsObject(env);
  if (!stub) return { error: PLAIN.off, status: 503 };
  const label = labelFor(env, code);
  const r = await toJobs(stub, "/auth",
    { who: await addressHash(env, req), valid: !!label });
  const d = await r.json().catch(() => null);
  if (!d || d.capped) return { error: d ? PLAIN.tooManyCodes : PLAIN.off,
                               status: d ? 429 : 503 };
  if (!label) return { error: PLAIN.badCode, status: 401 };
  return { label };
}
async function stats(env) {
  let entries = memLog.slice(), source = "in-memory (per isolate; bind RATE_KV for durable log)";
  if (env.RATE_KV) {
    entries = []; source = "KV";
    let cursor;
    do {
      const page = await env.RATE_KV.list({ prefix: `usage:${appOf(env)}:`, cursor, limit: 1000 });
      for (const k of page.keys) { const v = await env.RATE_KV.get(k.name); if (v) try { entries.push(JSON.parse(v)); } catch {} }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor && entries.length < 5000);
    entries.sort((a, b) => a.ts < b.ts ? -1 : 1);
  }
  const agg = {};
  for (const e of entries) {
    const a = agg[e.label] ||= { attempts: 0, success: 0, fail: 0, prompt_tokens: 0, completion_tokens: 0, est_cost_usd: 0, first: null, last: null };
    a.attempts++; e.ok ? a.success++ : a.fail++;
    a.prompt_tokens += e.prompt_tokens || 0; a.completion_tokens += e.completion_tokens || 0;
    a.est_cost_usd = +(a.est_cost_usd + (e.est_cost_usd || 0)).toFixed(6);
    a.first ||= e.ts; a.last = e.ts;
  }
  return { app: appOf(env), source, total: entries.length, by_code: agg,
           judge_tried: !!(agg.judge && agg.judge.attempts),
           recent: entries.slice(-50).reverse() };
}
// Both assets, every pass. The state asset is parsed and indexed here
// (parseStateLaw refuses anything but the eleven titles and the
// constitution, whole and in order); the evidence keeps its raw text for
// the prompt plus its decoded verified quote fields for the gate. The
// asset paths have code defaults, so a variable that fails to take on a
// deploy cannot point a pass at nothing. A missing or malformed file
// fails the job plainly and burns no cap: no pass has run yet.
async function loadCorpus(env, origin) {
  const [stateRes, evidenceRes] = await Promise.all([
    env.ASSETS.fetch(new URL(env.STATE_ASSET || "/state-law.txt", origin)),
    env.ASSETS.fetch(new URL(env.CORPUS_ASSET || "/corpus.json", origin)),
  ]);
  if (!stateRes.ok || !evidenceRes.ok) throw new Error("corpus_missing");
  const state = parseStateLaw(await stateRes.text());
  const evidenceText = await evidenceRes.text();
  const fields = evidenceFields(JSON.parse(evidenceText));
  if (!fields.length) throw new Error("corpus_missing");
  return { state, evidenceText, fields };
}
// One Savant pass, streamed: a non-streamed request can have its
// connection closed by the model gateway before the answer arrives
// (observed 2026-12-12). The prompt arrives in parts so no second whole
// copy of the state text is joined up just to be escaped.
async function savant(env, parts) {
  // Splice the parts' JSON string literals at their quotes; escaping is
  // per-character, so this is exact.
  const jsonContent = '"' + parts.map(x => JSON.stringify(x).slice(1, -1)).join("") + '"';
  const body = `{"model":"subq-savant-1.4","stream":true,"stream_options":{"include_usage":true},"max_tokens":${MAX_OUTPUT_TOKENS},"messages":[{"role":"user","content":${jsonContent}}]}`;
  const r = await fetch("https://api.subq.ai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env.SUBQ_API_KEY}` },
    body,
    signal: AbortSignal.timeout(PASS_TIMEOUT_MS),
  });
  if (!r.ok || !r.body) {
    const e = new Error(`subq_${r.status}`);
    e.status = r.status;
    e.retryAfterMs = retryAfterMs(r.headers.get("Retry-After"));
    try { if (r.body) await r.body.cancel(); } catch {}
    throw e;
  }
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = "", content = "", usage = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let chunk; try { chunk = JSON.parse(data); } catch { continue; }
      if (chunk.usage) usage = chunk.usage;
      for (const c of chunk.choices || []) content += (c.delta && c.delta.content) || "";
    }
  }
  if (!content) throw new Error("subq_empty");
  return { content, usage };
}
// One small Snap call, after the gate, scoring only quotes already found
// word for word: per quote, does it support the answer to this question.
// Snap never gates truth and is never retried into a stall -- a busy,
// failed or unreadable reply leaves every score null and the answer
// exactly as checked. The state it sees is capped (the question is
// already at most 500 characters, the answer and each quote are cut
// here), and none of it is logged.
async function snapSupport(env, job, answer, quotes) {
  if (!quotes.length) return { status: "no_quotes" };
  const state = [
    `Question: ${job.question}`,
    ...(job.town ? [`Town: ${job.town}`] : []),
    `Answer: ${answer.slice(0, 3000)}`,
    "Checked quotes, each already found word for word in the sources:",
    ...quotes.map((q, i) => `${i + 1}. [${q.source}] ${q.quote.slice(0, 800)}`),
  ].join("\n\n");
  const questions = {};
  quotes.forEach((q, i) => {
    questions[`quote_${i + 1}`] = {
      type: "noul",
      instructions: `Does checked quote ${i + 1} support the answer to the question, and is it relevant to the question?`,
      criteria: { true: "the quote supports the answer and is relevant to the question",
                  false: "the quote does not support the answer, or is not relevant to the question" },
    };
  });
  try {
    const r = await fetch("https://api.subq.ai/v1/systemone", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env.SUBQ_API_KEY}` },
      body: JSON.stringify({ model: "subq-snap-1.3", state, questions }),
      signal: AbortSignal.timeout(SNAP_TIMEOUT_MS),
    });
    if (!r.ok) { try { if (r.body) await r.body.cancel(); } catch {} throw new Error("snap"); }
    const answers = (await r.json() || {}).answers || {};
    let scored = 0;
    quotes.forEach((q, i) => {
      const a = answers[`quote_${i + 1}`];
      const n = a && a.type === "noul" ? a.noul : null;
      if (Number.isFinite(n) && n >= 0 && n <= 1) { q.support = n; scored++; }
    });
    // A partial reply keeps the scores it really gave; no score at all
    // is unavailable, not a zero.
    if (!scored) return { status: "unavailable" };
    return { status: "scored" };
  } catch {
    return { status: "unavailable" };
  }
}
// Internal log reason for a model failure; readers only ever see PLAIN.
const reasonOf = e => e && e.status ? `subq_${e.status}`
  : (e && e.name === "TimeoutError" ? "subq_timeout"
  : (e && /^subq_\w+$/.test(e.message || "") ? e.message : "subq_error"));
function parseAnswer(content) {
  const t = String(content || "").replace(/```json|```/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const p = JSON.parse(t.slice(a, b + 1)); return p && typeof p === "object" ? p : null; }
  catch { return null; }
}

// ---- Saved answers ---------------------------------------------------------
// Conservative normalisation: case, spacing and trailing punctuation do
// not make a new question; anything else does.
const normalise = s => str(s).normalize("NFKC").toLowerCase()
  .replace(/\s+/g, " ").trim().replace(/[?!.]+$/, "").trim();
async function questionHash(env, question, town) {
  const material = [PROMPT_VERSION, appOf(env), str(env.CORPUS_VERSION),
                    normalise(town), normalise(question)].join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const answerKey = (env, hash) => `answer:${appOf(env)}:${hash}`;
async function readSavedAnswer(env, hash) {
  if (!env.RATE_KV) return null;
  try {
    const v = JSON.parse(await env.RATE_KV.get(answerKey(env, hash)) || "null");
    return v && typeof v.answer === "string" && Array.isArray(v.quotes) ? v : null;
  } catch { return null; }
}
async function saveAnswer(env, hash, result) {
  if (!env.RATE_KV) return;
  // Value is the answer and its verified quotes; the key is a hash, so no
  // question text is stored in KV.
  try { await env.RATE_KV.put(answerKey(env, hash), JSON.stringify(result),
                              { expirationTtl: ANSWER_TTL_S }); } catch {}
}

// ---- One state-law pass ----------------------------------------------------
// Returns an outcome, never throws for an expected failure:
//   {type:"done", result, log}  {type:"busy", retryAfterMs, at}
//   {type:"failed", error, reason, spent, log?}
// "spent" means the pass reached the model, for the abuse ceiling.
// onStage records real progress on the job (the alarm owns the storage);
// it is awaited only for a short locked write, never held across a call.
async function runLivePass(env, job, onStage = async () => {}) {
  let state, evidenceText, fields;
  try { ({ state, evidenceText, fields } = await loadCorpus(env, job.origin)); }
  catch { return { type: "failed", reason: "corpus_missing", spent: false,
                   error: PLAIN.corpus + PLAIN.notCharged }; }
  // Instructions, state law and evidence first, question last: the long
  // prefix is then byte-identical on every pass. The stage is already
  // "savant" from the moment the alarm picked the job up, loading
  // included -- there is no honest reader-facing stage between waiting
  // in line and the read starting.
  let content, usage;
  try {
    ({ content, usage } = await savant(env, promptParts({
      stateText: state.text, evidenceText,
      question: job.question, town: job.town })));
  } catch (e) {
    if (e && e.status === 429) return { type: "busy", retryAfterMs: e.retryAfterMs, at: Date.now() };
    const reason = reasonOf(e);
    return { type: "failed", reason, spent: true,
             error: (reason === "subq_timeout" ? PLAIN.timeout : PLAIN.failed) + PLAIN.notCharged };
  }
  await onStage("checking");
  const parsed = parseAnswer(content);
  const usageLog = { prompt_tokens: num(usage && usage.prompt_tokens),
                     completion_tokens: num(usage && usage.completion_tokens),
                     est_cost_usd: costOf(usage) };
  if (!parsed || !str(parsed.answer))
    return { type: "failed", reason: "non_json", spent: true, log: usageLog,
             error: PLAIN.unchecked + PLAIN.notCharged };
  const answer = str(parsed.answer).slice(0, 8000);
  const proposed = Array.isArray(parsed.quotes) ? parsed.quotes.slice(0, 12) : [];
  const { quotes, dropped } = verifyQuotes(proposed, state, fields);
  await onStage("snap");
  const snap = await snapSupport(env, job, answer, quotes);
  return { type: "done",
    // Snap status only in the log: no question, no quotes, no scores
    // worth keeping, and usage stays the Savant usage.
    log: { quotes_verified: quotes.length, quotes_dropped: dropped,
           snap: snap.status, ...usageLog },
    result: { mode: `live-${job.label}`, answer,
      quotes, dropped, snap,
      usage: usage ? { prompt_tokens: num(usage.prompt_tokens),
                       completion_tokens: num(usage.completion_tokens) } : null,
      est_cost_usd: costOf(usage) } };
}

// ---- The queue: one Durable Object per app ---------------------------------
// Polling needs only the job id, deliberately. The id is a random UUID --
// unguessable, never logged, sent in a request body rather than a URL --
// and it unlocks nothing but that one job's state. Requiring the code
// again would be marginally stricter and would break the point of the
// design: after a reload or a locked phone the code field is empty, and
// the reader should still get the answer they already asked for. The code
// itself is never stored on a job; only its label (judge/tool) is.
// Receipts carry tokens and quote counts only; older saved results may
// hold fields this version no longer sends, so strip them on the way out.
function cleanResult(r) {
  if (!r || typeof r !== "object") return r;
  const { pass_seconds, elapsed_seconds, created_at_ms, next_try_at_ms, ...rest } = r;
  if (rest.snap && typeof rest.snap === "object") rest.snap = { status: rest.snap.status };
  return rest;
}
function jobView(job, jobs, now = Date.now()) {
  const base = { status: job.status, job_id: job.id };
  if (job.status === "done") return { ...base, cached: false, ...cleanResult(job.result) };
  if (job.status === "failed") return { ...base, error: job.error };
  const ahead = job.status === "running" ? 0
    : jobs.filter(j => j.id !== job.id && (j.status === "running"
        || (j.status === "queued" && j.seq < job.seq))).length;
  // Real stage, for pending jobs only. Waiting out a busy service is
  // queued again, however far the last attempt got; a running job saved
  // before stages existed reads as the read it is in.
  const stage = job.status === "queued" || job.waitingForCapacity ? "queued"
    : ["savant", "checking", "snap"].includes(job.stage) ? job.stage : "savant";
  return { ...base, ahead, position: ahead + 1, stage,
           waiting_for_capacity: !!job.waitingForCapacity };
}

export class LiveAskJobs {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.chain = Promise.resolve(); }
  // Storage operations already exclude other events in a Durable Object,
  // but a critical section here spans several reads and writes, so hold an
  // explicit lock for the short bookkeeping parts. It is never held across
  // a model pass: polling and submitting stay live while a pass runs.
  lock(fn) {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(() => {}, () => {});
    return run;
  }
  async jobs() {
    const m = await this.ctx.storage.list({ prefix: "job:" });
    return [...m.values()].sort((a, b) => a.seq - b.seq);
  }
  save(job) { return this.ctx.storage.put(`job:${job.id}`, job); }
  async cleanup(jobs, now) {
    const kept = [];
    for (const j of jobs) {
      if ((j.status === "done" || j.status === "failed") && j.finishedAt + JOB_KEEP_MS <= now)
        await this.ctx.storage.delete(`job:${j.id}`);
      else kept.push(j);
    }
    const cutoff = dayOf(now - 4 * 86400000);
    for (const p of ["cap:", "fail:"])
      for (const k of (await this.ctx.storage.list({ prefix: p })).keys())
        if (k.slice(p.length, p.length + 10) < cutoff) await this.ctx.storage.delete(k);
    return kept;
  }
  // Point the single alarm at the next thing that needs doing: a due pass
  // now, a busy-waiting job at its retry time, or cleanup of the oldest
  // finished job. Called after every state change, so a stray alarm set
  // while a pass was running is always overwritten with the right one.
  async reschedule(jobs, now = Date.now()) {
    const running = jobs.find(j => j.status === "running");
    if (running)
      return this.ctx.storage.setAlarm(
        running.nextAttemptAt && running.nextAttemptAt > now ? running.nextAttemptAt : now);
    if (jobs.some(j => j.status === "queued")) return this.ctx.storage.setAlarm(now);
    if (jobs.length)
      return this.ctx.storage.setAlarm(Math.min(...jobs.map(j => j.finishedAt + JOB_KEEP_MS)));
    return this.ctx.storage.deleteAlarm();
  }
  async counts(day, label) {
    return (await this.ctx.storage.get(`cap:${day}:${label}`)) || { success: 0, spent: 0 };
  }
  async finish(job, outcome, now) {
    job.status = outcome.type === "done" ? "done" : "failed";
    job.finishedAt = now;
    job.attemptStartedAt = null; job.nextAttemptAt = null; job.waitingForCapacity = false;
    if (outcome.type === "done") job.result = outcome.result; else job.error = outcome.error;
    job.question = ""; job.town = ""; // text is not kept past the pass
    if (outcome.type === "done" || outcome.spent) {
      const c = await this.counts(job.day, job.label);
      if (outcome.type === "done") c.success++;
      c.spent++;
      await this.ctx.storage.put(`cap:${job.day}:${job.label}`, c);
    }
    await this.save(job);
    return { label: job.label, kind: "live-ask", ok: outcome.type === "done",
             busy_retries: job.busyRetries,
             ...(outcome.reason ? { reason: outcome.reason } : {}), ...(outcome.log || {}) };
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    const body = await req.json().catch(() => null);
    if (!body) return json({ error: PLAIN.unreadable }, 400);
    if (path === "/auth") return this.lock(() => this.authCount(body));
    return path === "/submit" ? this.lock(() => this.submit(body))
                              : this.lock(() => this.status(body));
  }
  // Exact incorrect-code count: check and increment under the same lock.
  async authCount({ who, valid }) {
    if (!/^[0-9a-f]{32}$/.test(str(who))) return json({ capped: true });
    const k = `fail:${dayOf()}:${who}`;
    const n = (await this.ctx.storage.get(k)) || 0;
    if (n >= FAIL_CAP) return json({ capped: true });
    if (!valid) await this.ctx.storage.put(k, n + 1);
    return json({ capped: false });
  }
  async submit({ label, question, town, qhash, origin, cap }) {
    const now = Date.now();
    const jobs = await this.cleanup(await this.jobs(), now);
    const same = jobs.filter(j => j.qhash === qhash);
    const inFlight = same.find(j => j.status === "queued" || j.status === "running");
    if (inFlight) return json({ ...jobView(inFlight, jobs, now), already_asked: true }, 202);
    // Recently finished here, which also covers the gap before a KV
    // saved answer is visible everywhere.
    const done = same.find(j => j.status === "done");
    if (done) return json({ ...jobView(done, jobs, now), cached: true, mode: `live-${label}` });
    const day = dayOf(now), c = await this.counts(day, label);
    const pending = jobs.filter(j => j.label === label
      && (j.status === "queued" || j.status === "running")).length;
    if (c.success + pending >= cap || c.spent + pending >= cap * SPENT_MULTIPLE) {
      await logUsage(this.env, { label, kind: "live-ask", ok: false, reason: "daily_cap" });
      return json({ error: PLAIN.cap(cap) }, 429);
    }
    const seq = ((await this.ctx.storage.get("seq")) || 0) + 1;
    await this.ctx.storage.put("seq", seq);
    const job = { id: crypto.randomUUID(), seq, status: "queued", stage: "queued", label, day, cap,
      question, town, qhash, origin, createdAt: now, busyRetries: 0, busySince: null,
      nextAttemptAt: null, attemptStartedAt: null, waitingForCapacity: false,
      interrupted: 0, finishedAt: null };
    await this.save(job);
    jobs.push(job);
    await this.reschedule(jobs, now);
    return json(jobView(job, jobs, now), 202);
  }
  async status({ job_id }) {
    const now = Date.now();
    const jobs = await this.cleanup(await this.jobs(), now);
    const job = jobs.find(j => j.id === job_id);
    if (!job) return json({ error: PLAIN.jobGone }, 404);
    // Self-healing: pending work with no alarm set gets one. While a pass
    // is running the alarm reads as unset, so this may set one for now; it
    // cannot run alongside the current alarm, and the finishing pass
    // reschedules over it.
    if (jobs.some(j => j.status === "queued" || j.status === "running")
        && (await this.ctx.storage.getAlarm()) == null)
      await this.reschedule(jobs, now);
    return json(jobView(job, jobs, now));
  }

  // One attempt per alarm, then re-alarm. A pass is bounded inside the
  // alarm (model call, loading and indexing the law, the quote gate and
  // the Snap call), and a
  // busy wait is a later alarm, never a sleep inside this one -- so no
  // combination of queue and backoff can overrun it.
  async alarm() {
    const picked = await this.lock(async () => {
      const now = Date.now();
      const jobs = await this.cleanup(await this.jobs(), now);
      let job = jobs.find(j => j.status === "running");
      if (job && job.nextAttemptAt && job.nextAttemptAt > now) {
        await this.ctx.storage.setAlarm(job.nextAttemptAt); return {};
      }
      if (job && job.attemptStartedAt) {
        // A previous alarm died mid-pass (only one alarm runs at a time, so
        // this cannot be a live attempt). Retry a little -- if the old pass
        // is somehow still running at the service, busy backoff absorbs it.
        if (++job.interrupted > 2) {
          const log = await this.finish(job, { type: "failed", reason: "interrupted",
            spent: true, error: PLAIN.failed + PLAIN.notCharged }, now);
          await this.reschedule(jobs, now);
          return { log };
        }
      }
      job ||= jobs.find(j => j.status === "queued");
      if (!job) { await this.reschedule(jobs, now); return {}; }
      job.status = "running"; job.stage = "savant"; job.attemptStartedAt = now;
      job.nextAttemptAt = null; job.waitingForCapacity = false;
      job.startedAt ||= now;
      await this.save(job);
      return { job: { ...job } };
    });
    if (picked.log) await logUsage(this.env, picked.log);
    if (!picked.job) return;
    const job = picked.job;
    // Stage writes go through the same lock as polling and submitting,
    // held only for the read and write, and only this attempt may make
    // them: a job picked up again after an interrupted alarm carries a
    // new attemptStartedAt, so a stale attempt cannot move its stage.
    const onStage = stage => this.lock(async () => {
      const current = await this.ctx.storage.get(`job:${job.id}`);
      if (current && current.status === "running"
          && current.attemptStartedAt === job.attemptStartedAt) {
        current.stage = stage;
        await this.save(current);
      }
    }).catch(() => {}); // progress is a courtesy, never the pass itself
    let outcome;
    try { outcome = await runLivePass(this.env, job, onStage); }
    catch { outcome = { type: "failed", reason: "unexpected", spent: true,
                        error: PLAIN.failed + PLAIN.notCharged }; }
    if (outcome.type === "done") await saveAnswer(this.env, job.qhash, outcome.result);
    const log = await this.lock(async () => {
      const now = Date.now();
      const jobs = await this.jobs();
      const current = jobs.find(j => j.id === job.id);
      if (!current || current.status !== "running") return null;
      let entry = null;
      if (outcome.type === "busy") {
        const cfg = busyConfig(this.env);
        current.busySince ||= outcome.at || now;
        const delay = busyDelayMs({ attempt: current.busyRetries,
                                    retryAfterMs: outcome.retryAfterMs, ...cfg });
        if (current.busyRetries >= cfg.maxRetries
            || now + delay > current.busySince + cfg.maxWaitMs) {
          entry = await this.finish(current, { type: "failed", reason: "busy_exhausted",
            spent: false, error: PLAIN.busy + PLAIN.notCharged }, now);
        } else {
          current.busyRetries++;
          current.nextAttemptAt = now + delay;
          current.waitingForCapacity = true;
          current.stage = "queued";
          current.attemptStartedAt = null;
          await this.save(current);
        }
      } else entry = await this.finish(current, outcome, now);
      await this.reschedule(jobs, now);
      return entry;
    });
    if (log) await logUsage(this.env, log);
  }
}

function jobsObject(env) {
  return env.LIVE_ASK_JOBS
    ? env.LIVE_ASK_JOBS.get(env.LIVE_ASK_JOBS.idFromName(appOf(env))) : null;
}
const toJobs = (stub, path, body) => stub.fetch(new Request(`https://live-ask${path}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body) }));

export default { async fetch(req, env) {
  const url = new URL(req.url);
  if (!["/api/live-ask", "/api/live-ask-status", "/api/live-stats"].includes(url.pathname)) {
    return env.ASSETS ? env.ASSETS.fetch(req) : json({ error: "That page was not found." }, 404);
  }
  if (req.method !== "POST") return json({ error: "Please use the form on the page." }, 405);

  if (url.pathname === "/api/live-stats") {
    if (!env.TOOL_CODE) return json({ error: "Usage is not available right now." }, 503);
    const body = await readBody(req);
    if (!body) return json({ error: PLAIN.unreadable }, 400);
    const a = await auth(env, req, body.code);
    if (a.error) return json({ error: a.status === 401 ? "That code cannot see usage." : a.error }, a.status);
    if (a.label !== "tool") return json({ error: "That code cannot see usage." }, 401);
    return json(await stats(env));
  }

  if (url.pathname === "/api/live-ask-status") {
    const stub = jobsObject(env);
    if (!stub) return json({ error: PLAIN.off }, 503);
    const body = await readBody(req);
    const id = str(body && body.job_id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      return json({ error: PLAIN.jobGone }, 404);
    return toJobs(stub, "/status", { job_id: id });
  }

  if (!env.SUBQ_API_KEY || (!env.JUDGE_CODE && !env.TOOL_CODE) || !jobsObject(env))
    return json({ error: PLAIN.off }, 503);
  const body = await readBody(req);
  if (!body) return json({ error: PLAIN.unreadable }, 400);
  // Open to every reader (owner decision, 2026-12-19): with no code the
  // question runs under the "public" label, still bounded by DAILY_CAP.
  // A supplied code keeps the judge/tool labels and the brute-force guard.
  let label = "public";
  if (str(body.code).trim()) {
    const a = await auth(env, req, body.code);
    if (a.error) {
      await logUsage(env, { label: "unknown", kind: "live-ask", ok: false,
                            reason: a.status === 429 ? "fail_cap" : a.status === 401 ? "invalid_code" : "queue_off" });
      return json({ error: a.error }, a.status);
    }
    label = a.label;
  }
  const question = str(body.question).trim().slice(0, 500);
  const town = str(body.town).trim().slice(0, 80);
  if (!question) { await logUsage(env, { label, kind: "live-ask", ok: false, reason: "no_question" });
    return json({ error: PLAIN.noQuestion }, 400); }
  const qhash = await questionHash(env, question, town);
  const saved = await readSavedAnswer(env, qhash);
  if (saved) {
    await logUsage(env, { label, kind: "live-ask-cache", ok: true,
                          quotes_verified: saved.quotes.length });
    return json({ status: "done", cached: true, ...cleanResult(saved), mode: `live-${label}` });
  }
  return toJobs(jobsObject(env), "/submit",
    { label, question, town, qhash, origin: url.origin, cap: dailyCap(env) });
}};
