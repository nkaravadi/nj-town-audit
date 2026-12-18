// Mocked tests for the Town Audit worker.js -- no network, no real codes/keys, no live
// model call. The Durable Object, its storage and alarm, KV and the model
// service are all in-memory mocks; an "alarm" is fired by hand, clearing
// the stored alarm first the way Cloudflare does when a handler starts.
// Run: node --test worker/worker.test.mjs   (from the app root)
import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import worker, { LiveAskJobs } from "./worker.js";
import { busyDelayMs, retryAfterMs, BUSY_CAP_MS, BUSY_MAX_WAIT_MS,
         BUSY_MAX_RETRIES } from "./busy-backoff.js";
import { STATE_TITLES, parseStateLaw, evidenceFields, promptParts,
         verifyQuotes } from "./live-corpus.js";

// Evidence-shaped fixture: only verified quote fields may be quoted back.
const CORPUS = JSON.stringify({
  "alpha-borough": { town: "Alpha Borough", stance: { summary: "SUMMARY ONLY TEXT THAT MUST NEVER BE QUOTED" },
    findings: [{ town_citation: "\u00a7 1-2", town_quote: 'No hens "at large" shall roam.',
      town_quote_verified: true, state_citation: "N.J.S.A. 40:48-1",
      state_quote: "A municipality may make ordinances.", state_quote_verified: true,
      explanation: "EXPLANATION ONLY TEXT THAT MUST NEVER BE QUOTED" }],
    weirdest: { citation: "\u00a7 9-9", quote: "Beach chairs shall face the ocean.",
                quote_verified: true } },
  "beta-town": { town: "Beta Town", stance: { summary: "s" },
    findings: [{ town_citation: "x", town_quote: "UNVERIFIED QUOTE TEXT THAT MUST NEVER BE QUOTED",
      town_quote_verified: false, state_quote: "", state_quote_verified: false }],
    weirdest: null } });
// State-asset-shaped fixture: all eleven titles and the constitution,
// whole between markers, because the Worker refuses anything else. The
// words are fixtures, not law; one real-asset test below uses the real
// files and slices its quote out of them rather than retyping law.
const SHARED = "Shared fixture words appear in more than one section here.";
const STATE = "FIXTURE HEADER TEXT THAT MUST NEVER BE QUOTED\n" + STATE_TITLES.map(t => {
  const extra = t === "47"
    ? "\n47:1A-5.  Fixture records\n    The fixture records custodian shall open the fixture ledger on request.\n"
    : (t === "40" || t === "39") ? `\n${t}:1-2.  Shared fixture section\n    ${SHARED}\n` : "";
  return `===== BEGIN NJ TITLE ${t} -- FIXTURE TITLE ${t} =====\n`
    + `TITLE ${t} FIXTURE\n\n${t}:1-1.  First fixture section\n`
    + `    The fixture clerk of title ${t} shall keep the fixture gate open on Tuesdays.\n`
    + `${extra}===== END NJ TITLE ${t} =====\n`;
}).join("") + "===== BEGIN NJ CONSTITUTION -- FIXTURE CONSTITUTION =====\n"
  + "Fixture constitution opening words that sit before any article.\n\n"
  + "\t\t\t\tARTICLE I\n\n    Fixture rights shall not be denied by the fixture clerk.\n\n"
  + "\t\t\t\tARTICLE IV\n\n\t\t\t\tSECTION II\n\n"
  + "    The fixture legislature shall meet in the fixture hall each year.\n"
  + "===== END NJ CONSTITUTION =====\n";
const logs = [];
console.log = (...a) => { logs.push(a.join(" ")); };
let subq, snap, bodies = [], snapBodies = [];
globalThis.fetch = async (url, opts) => {
  assert.match(String(url), /api\.subq\.ai/);
  if (String(url).includes("/systemone")) { snapBodies.push(opts.body); return snap(opts); }
  bodies.push(opts.body);
  return subq(opts);
};
// Snap as the service answers it: one noul per question asked.
const snapOk = score => opts => {
  const answers = {};
  Object.keys(JSON.parse(opts.body).questions).forEach((k, i) => {
    answers[k] = { type: "noul", noul: typeof score === "function" ? score(i) : score };
  });
  return new Response(JSON.stringify({ answers }), { status: 200 });
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sse = chunks => new Response(chunks.join(""), { status: 200 });
const answerSSE = obj => sse([
  `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(obj) } }] })}\n`,
  `data: ${JSON.stringify({ usage: { prompt_tokens: 123, completion_tokens: 45 }, choices: [] })}\n`,
  "data: [DONE]\n",
]);
const ok = (answer = "Yes.") => answerSSE({ answer, quotes: [
  { source: "MODEL INVENTED SOURCE", quote: 'No hens "at large" shall roam.' },
  { quote: "not in the evidence at all" }] });
const busy = (retryAfter) => new Response("busy", { status: 429,
  headers: retryAfter ? { "Retry-After": String(retryAfter) } : {} });

class Storage {
  constructor() { this.m = new Map(); this.alarmAt = null; }
  async get(k) { return this.m.has(k) ? structuredClone(this.m.get(k)) : undefined; }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
  async delete(k) { return this.m.delete(k); }
  async list({ prefix = "" } = {}) {
    return new Map([...this.m].filter(([k]) => k.startsWith(prefix))
      .sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, structuredClone(v)]));
  }
  async getAlarm() { return this.alarmAt; }
  async setAlarm(t) { this.alarmAt = t; }
  async deleteAlarm() { this.alarmAt = null; }
}
function makeApp(over = {}) {
  bodies = []; snapBodies = []; snap = snapOk(0.9);
  const storage = new Storage(), kvMap = new Map();
  const kv = { m: kvMap,
    async get(k) { return kvMap.get(k) ?? null; },
    async put(k, v) { kvMap.set(k, v); },
    async list({ prefix = "" } = {}) {
      return { keys: [...kvMap.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })),
               list_complete: true }; } };
  const env = { APP_KIND: "law", STATE_ASSET: "/state-law.txt", CORPUS_ASSET: "/corpus.json", CORPUS_VERSION: "test-v1", DAILY_CAP: "10",
    SUBQ_API_KEY: "test-key", JUDGE_CODE: "judge-test", TOOL_CODE: "tool-test",
    RATE_KV: kv,
    ASSETS: { fetch: async r => String(r.url || r).includes("/state-law.txt")
      ? new Response(STATE) : String(r.url || r).includes("/corpus.json")
      ? new Response(CORPUS) : new Response("no", { status: 404 }) }, ...over };
  let obj;
  env.LIVE_ASK_JOBS = { idFromName: n => n, get: () => obj };
  obj = new LiveAskJobs({ storage }, env);
  return { env, storage, kv, obj,
           async alarm() { storage.alarmAt = null; await obj.alarm(); } };
}
const req = (body, path = "/api/live-ask", ip = "203.0.113.7") => new Request("https://x.test" + path, {
  method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
  body: JSON.stringify(body) });
const submit = (app, question, over = {}) =>
  worker.fetch(req({ code: "judge-test", question, ...over }), app.env);
const poll = (app, id) => worker.fetch(req({ job_id: id }, "/api/live-ask-status"), app.env);
const tweak = (app, id, fn) => { const j = app.storage.m.get(`job:${id}`); fn(j); };
const sentContent = i => JSON.parse(bodies[i]).messages[0].content;
// Nothing a reader sees may carry service codes or plumbing words.
const PLUMBING = /subq_|HTTP|\b(429|500|502|503|504)\b|endpoint|secret|JSON|corpus asset|Durable|KV\b/i;
const plain = s => assert.doesNotMatch(String(s), PLUMBING);

test("backoff: capped, jittered within bounds, Retry-After honoured, budget sane", () => {
  assert.equal(busyDelayMs({ attempt: 0, random: () => 0 }), 16000);       // 20s x 0.8
  assert.ok(busyDelayMs({ attempt: 0, random: () => 0.999999 }) <= 24000); // 20s x 1.2
  for (let n = 0; n < 12; n++) {
    const lo = busyDelayMs({ attempt: n, random: () => 0 });
    const hi = busyDelayMs({ attempt: n, random: () => 0.999999 });
    assert.ok(lo <= hi && hi <= BUSY_CAP_MS, `attempt ${n}: ${lo}..${hi} within cap`);
    assert.ok(lo >= Math.min(BUSY_CAP_MS, 20000 * 2 ** n) * 0.8 - 1);
  }
  assert.equal(busyDelayMs({ attempt: 9, random: () => 0.999999 }), BUSY_CAP_MS);
  // Retry-After is a floor, even past the per-wait cap, plus <5s spread.
  assert.equal(busyDelayMs({ attempt: 0, retryAfterMs: 120000, random: () => 0 }), 120000);
  assert.equal(busyDelayMs({ attempt: 0, retryAfterMs: 600000, random: () => 0 }), 600000);
  const spread = busyDelayMs({ attempt: 0, retryAfterMs: 120000, random: () => 0.999999 });
  assert.ok(spread >= 120000 && spread < 125000, `spread ${spread}`);
  assert.equal(retryAfterMs("120"), 120000);
  const now = Date.now();
  assert.ok(Math.abs(retryAfterMs(new Date(now + 90000).toUTCString(), now) - 90000) < 1000);
  assert.equal(retryAfterMs("soon"), null); assert.equal(retryAfterMs(null), null);
  // Worst-case jittered waits for every retry fit inside the total budget.
  let total = 0;
  for (let n = 0; n < BUSY_MAX_RETRIES; n++)
    total += busyDelayMs({ attempt: n, random: () => 0.999999 });
  assert.ok(total <= BUSY_MAX_WAIT_MS, `${total}ms of waits <= ${BUSY_MAX_WAIT_MS}ms budget`);
  assert.equal(BUSY_MAX_WAIT_MS, 30 * 60 * 1000); assert.equal(BUSY_MAX_RETRIES, 8);
});

test("submit, disconnect, poll later: answer saved, quotes checked, text cleared", async () => {
  const app = makeApp();
  subq = () => ok();
  const r = await submit(app, "SENTINELQ hens at large?");
  assert.equal(r.status, 202);
  const j = await r.json();
  assert.equal(j.status, "queued"); assert.equal(j.stage, "queued");
  assert.equal(j.position, 1); assert.equal(j.ahead, 0);
  assert.match(j.job_id, /^[0-9a-f-]{36}$/);
  assert.equal(bodies.length, 0, "submitting runs no pass on the connection");
  assert.equal((await (await poll(app, j.job_id)).json()).status, "queued");
  await app.alarm(); // the browser is long gone by now; the job is not
  const d = await (await poll(app, j.job_id)).json();
  assert.equal(d.status, "done"); assert.equal(d.answer, "Yes.");
  assert.equal(d.quotes.length, 1); assert.equal(d.dropped, 1); // exact-quote gate intact
  assert.match(d.quotes[0].source, /^Alpha Borough/);
  assert.equal(d.usage.prompt_tokens, 123); assert.equal(d.cached, false);
  assert.equal(d.quotes[0].support, 0.9, "checked quote scored");
  assert.equal(d.snap.status, "scored"); assert.ok(!("seconds" in d.snap));
  assert.ok(!("stage" in d), "stage is a pending-job field");
  assert.ok(!("elapsed_seconds" in d) && !("pass_seconds" in d) && !("created_at_ms" in d), "no timing in the receipt");
  const stored = app.storage.m.get(`job:${j.job_id}`);
  assert.equal(stored.question, "", "question text cleared once finished");
  assert.ok(!("code" in stored), "no code stored on a job");
  assert.ok(!logs.join("\n").includes("SENTINELQ"), "question never logged");
  assert.ok(!logs.join("\n").includes("judge-test"), "code never logged");
});

test("state law, then evidence, question last; the long prefix never changes", async () => {
  const app = makeApp();
  subq = () => ok();
  for (const q of ["first question?", "second, different question?"]) {
    await submit(app, q); await app.alarm();
  }
  const [a, b] = [sentContent(0), sentContent(1)];
  for (const [c, q] of [[a, "first question?"], [b, "second, different question?"]]) {
    // Both assets whole, in order, nothing routed or truncated away.
    assert.ok(c.includes(STATE) && c.includes(CORPUS), "both sources whole");
    assert.ok(c.indexOf(STATE) < c.indexOf(CORPUS), "state law before evidence");
    assert.ok(c.indexOf(CORPUS) < c.indexOf(q), "evidence before question");
    assert.ok(c.endsWith(`Question: ${q}\n`));
    assert.equal(c.indexOf(q), c.lastIndexOf(q), "question only in the tail");
    for (const t of STATE_TITLES) assert.ok(c.includes(`BEGIN NJ TITLE ${t} `), t);
    assert.ok(c.includes("BEGIN NJ CONSTITUTION"));
  }
  const cut = c => c.slice(0, c.indexOf("===== END OF SOURCE 2 ====="));
  assert.equal(cut(a), cut(b), "instructions + state + evidence byte-identical");
  assert.match(a, /Eleven whole statute titles/);
  assert.match(a, /Title 33 for example, is not in front of you/);
  assert.match(a, /63 towns audited so far -- 60 findings, town summaries and 52 odd ordinances/);
  assert.match(a, /NOT the full town books and NOT all 564 NJ towns/);
  assert.match(a, /never quoteable/);
  assert.match(a, /Never claim a town or a rule is absent from New Jersey/);
  assert.match(a, /"The texts conflict" is the strongest claim/);
  assert.match(a, /not legal advice/);
  assert.equal(JSON.parse(bodies[0]).stream, true);
  assert.equal(JSON.parse(bodies[0]).max_tokens, 16000,
               "small JSON answer, not a Butler-sized write");
});

test("queue first: two jobs, one pass at a time, plain position while waiting", async () => {
  const app = makeApp();
  let active = 0, most = 0;
  subq = async (opts) => {
    active++; most = Math.max(most, active);
    await sleep(90); active--;
    return ok(opts.body.includes("question one") ? "One." : "Two.");
  };
  const j1 = await (await submit(app, "question one?")).json();
  const j2 = await (await submit(app, "question two?")).json();
  let d2 = await (await poll(app, j2.job_id)).json();
  assert.deepEqual([d2.status, d2.ahead, d2.position], ["queued", 1, 2]);
  app.storage.alarmAt = null;
  const running = app.obj.alarm();
  while (!active) await sleep(5);
  // Polling and submitting stay live mid-pass, and no second pass starts.
  const d1 = await (await poll(app, j1.job_id)).json();
  assert.deepEqual([d1.status, d1.stage], ["running", "savant"]);
  d2 = await (await poll(app, j2.job_id)).json();
  assert.deepEqual([d2.status, d2.ahead, d2.position], ["queued", 1, 2]);
  assert.equal(bodies.length, 1);
  await running;
  assert.equal((await (await poll(app, j1.job_id)).json()).answer, "One.");
  assert.equal((await (await poll(app, j2.job_id)).json()).status, "queued");
  assert.ok(app.storage.alarmAt <= Date.now(), "next job re-alarmed, not run in the same alarm");
  await app.alarm();
  assert.equal((await (await poll(app, j2.job_id)).json()).answer, "Two.");
  assert.equal(most, 1, "never two state-law passes at once");
});

test("busy anyway: job stays saved, Retry-After honoured, then succeeds", async () => {
  const app = makeApp();
  let n = 0;
  subq = () => (++n === 1 ? busy(120) : ok("After the wait."));
  const j = await (await submit(app, "busy question?")).json();
  const t0 = Date.now();
  await app.alarm();
  const d = await (await poll(app, j.job_id)).json();
  assert.equal(d.status, "running"); assert.equal(d.waiting_for_capacity, true);
  assert.equal(d.stage, "queued", "waiting out a busy service is queued again");
  assert.ok(!("next_try_at_ms" in d), "no retry clock sent to the page");
  const retryAt = app.storage.m.get(`job:${j.job_id}`).nextAttemptAt;
  assert.ok(retryAt >= t0 + 120000 && retryAt < t0 + 126000,
            "retry no earlier than Retry-After");
  assert.equal(app.storage.alarmAt, retryAt, "wait is a later alarm, not a sleep");
  await app.alarm(); // an early alarm must not retry early
  assert.equal(bodies.length, 1);
  assert.equal(app.storage.alarmAt, retryAt);
  tweak(app, j.job_id, x => { x.nextAttemptAt = Date.now() - 1; }); // time passes
  await app.alarm();
  assert.equal((await (await poll(app, j.job_id)).json()).answer, "After the wait.");
  assert.equal(bodies.length, 2);
});

test("busy past the total wait: plain try-later, daily cap not burned", async () => {
  const app = makeApp({ DAILY_CAP: "1", BUSY_RETRY_BASE_MS: "60000", BUSY_MAX_WAIT_MS: "1000" });
  subq = () => busy();
  const j = await (await submit(app, "never gets in?")).json();
  await app.alarm();
  const d = await (await poll(app, j.job_id)).json();
  assert.equal(d.status, "failed"); plain(d.error);
  assert.match(d.error, /try again later/i); assert.match(d.error, /not used one of today's/);
  subq = () => ok("Now it works.");
  const j2 = await submit(app, "a later question?");
  assert.equal(j2.status, 202, "the busy job released the only daily place");
  await app.alarm();
  assert.equal((await (await poll(app, (await j2.clone().json()).job_id)).json()).status, "done");
  const capped = await submit(app, "one too many?");
  assert.equal(capped.status, 429); plain((await capped.json()).error);
});

test("busy retries are bounded in count too", async () => {
  const app = makeApp({ BUSY_RETRY_BASE_MS: "10", BUSY_RETRY_CAP_MS: "10",
                        BUSY_MAX_WAIT_MS: "3600000" });
  subq = () => busy();
  const j = await (await submit(app, "always busy?")).json();
  for (let i = 0; i < BUSY_MAX_RETRIES + 1; i++) {
    tweak(app, j.job_id, x => { if (x.nextAttemptAt) x.nextAttemptAt = Date.now() - 1; });
    await app.alarm();
  }
  assert.equal(bodies.length, BUSY_MAX_RETRIES + 1, "first try plus bounded retries");
  const d = await (await poll(app, j.job_id)).json();
  assert.equal(d.status, "failed"); plain(d.error);
});

test("a failed pass releases the cap, but repeated passes still hit a ceiling", async () => {
  const app = makeApp({ DAILY_CAP: "1" });
  subq = () => new Response("no", { status: 503 });
  for (let i = 0; i < 2; i++) {
    const r = await submit(app, "same unlucky question?");
    assert.equal(r.status, 202, `attempt ${i + 1} accepted`);
    const j = await r.json(); await app.alarm();
    const d = await (await poll(app, j.job_id)).json();
    assert.equal(d.status, "failed"); plain(d.error);
  }
  assert.equal((await submit(app, "same unlucky question?")).status, 429,
               "two passes that reached the model is the ceiling for a cap of one");
});

test("waiting and running questions count toward the cap", async () => {
  const app = makeApp({ DAILY_CAP: "2" });
  subq = () => ok();
  assert.equal((await submit(app, "one?")).status, 202);
  assert.equal((await submit(app, "two?")).status, 202);
  assert.equal((await submit(app, "three?")).status, 429);
  assert.equal((await submit(app, "other code?", { code: "tool-test" })).status, 202,
               "caps are per code label");
});

test("saved answer: exact question again costs no pass and no cap", async () => {
  const app = makeApp({ DAILY_CAP: "1" });
  subq = () => ok("Saved.");
  const j = await (await submit(app, "Hens at large?")).json();
  await app.alarm();
  assert.equal((await (await poll(app, j.job_id)).json()).answer, "Saved.");
  const keys = [...app.kv.m.keys()].filter(k => k.startsWith("answer:"));
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^answer:law:[0-9a-f]{64}$/, "hash key, no question text");
  subq = () => { throw new Error("must not be called"); };
  const again = await (await submit(app, "  hens   AT large ")).json();
  assert.deepEqual([again.status, again.cached, again.answer], ["done", true, "Saved."]);
  assert.equal(bodies.length, 1, "no second pass, even with the daily cap used");
  app.kv.m.delete(keys[0]); // saved answer not yet visible in KV
  const lag = await (await submit(app, "Hens at large?")).json();
  assert.deepEqual([lag.status, lag.cached], ["done", true], "recent job covers KV lag");
});

test("same question already in line is joined, not duplicated", async () => {
  const app = makeApp();
  subq = () => ok();
  const a = await (await submit(app, "joined question?")).json();
  const b = await (await submit(app, "Joined   question", { code: "tool-test" })).json();
  assert.equal(b.job_id, a.job_id); assert.equal(b.already_asked, true);
  await app.alarm(); await app.alarm();
  assert.equal(bodies.length, 1);
});

test("auth, missing pieces, dead job ids: plain, and no pass runs", async () => {
  const app = makeApp();
  subq = () => { throw new Error("must not be called"); };
  const bad = await submit(app, "q?", { code: "wrong-code" });
  assert.equal(bad.status, 401); plain((await bad.json()).error);
  assert.equal([...app.storage.m.keys()].filter(k => k.startsWith("job:")).length, 0, "no job saved for a bad code");
  assert.equal((await submit(app, "   ")).status, 400);
  const gone = await poll(app, "123e4567-e89b-42d3-a456-426614174000");
  assert.equal(gone.status, 404); plain((await gone.json()).error);
  assert.equal((await poll(app, "not-an-id")).status, 404);
  assert.equal((await worker.fetch(new Request("https://x.test/api/live-ask",
    { method: "POST", body: "{" }), app.env)).status, 400);
  const off = makeApp(); off.env.LIVE_ASK_JOBS = null;
  const r = await submit(off, "q?");
  assert.equal(r.status, 503); plain((await r.json()).error);
  assert.equal((await submit(makeApp({ SUBQ_API_KEY: "" }), "q?")).status, 503);
});

test("law or evidence missing, timeout, unusable answer: plain job failures", async () => {
  let assets = async () => new Response("x", { status: 404 });
  const app = makeApp({ DAILY_CAP: "1", ASSETS: { fetch: (...a) => assets(...a) } });
  subq = () => ok();
  let j = await (await submit(app, "no evidence?")).json();
  await app.alarm();
  let d = await (await poll(app, j.job_id)).json();
  assert.equal(d.status, "failed"); plain(d.error);
  assert.match(d.error, /state law and town evidence/);
  assert.equal(bodies.length, 0, "no pass on missing law");
  // A truncated state asset is missing law too, never a partial answer.
  assets = async r => new Response(String(r.url || r).includes("state-law")
    ? STATE.slice(0, STATE.indexOf("BEGIN NJ TITLE 21")) : CORPUS);
  j = await (await submit(app, "no evidence?")).json();
  await app.alarm();
  assert.equal((await (await poll(app, j.job_id)).json()).status, "failed");
  assert.equal(bodies.length, 0);
  assets = async r => new Response(String(r.url || r).includes("state-law") ? STATE : CORPUS);
  assert.equal((await submit(app, "no evidence?")).status, 202, "cap was not burned");

  for (const [name, handler] of [
    ["timeout", () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; }],
    ["unusable", () => sse([`data: ${JSON.stringify({ choices: [{ delta: { content: "prose, no structure" } }] })}\n`, "data: [DONE]\n"])],
    ["empty", () => sse(["data: [DONE]\n"])],
    ["network", () => { throw new TypeError("fetch failed"); }],
  ]) {
    const a2 = makeApp(); subq = handler;
    j = await (await submit(a2, `${name} question?`)).json();
    await a2.alarm();
    d = await (await poll(a2, j.job_id)).json();
    assert.equal(d.status, "failed", name); plain(d.error);
  }
});

test("an alarm that died mid-pass is retried; finished jobs expire", async () => {
  const app = makeApp();
  subq = () => ok("Recovered.");
  const j = await (await submit(app, "interrupted?")).json();
  tweak(app, j.job_id, x => { x.status = "running"; x.attemptStartedAt = Date.now(); });
  await app.alarm();
  assert.equal((await (await poll(app, j.job_id)).json()).answer, "Recovered.");
  tweak(app, j.job_id, x => { x.finishedAt = Date.now() - 49 * 60 * 60 * 1000; });
  assert.equal((await poll(app, j.job_id)).status, 404);
  assert.ok(!app.storage.m.has(`job:${j.job_id}`), "expired job cleaned up");
});

test("quote gate: state sections, constitution and evidence; our words never", async () => {
  const app = makeApp();
  subq = () => answerSSE({ answer: "Checked.", quotes: [
    { source: "MODEL INVENTED SOURCE",
      quote: "The fixture records custodian shall open the fixture ledger on request." },
    { quote: "The fixture legislature shall meet in the fixture hall each year." },
    { quote: 'No hens "at large" shall roam.' },
    { quote: "Beach chairs shall face the ocean." },
    { quote: "SUMMARY ONLY TEXT THAT MUST NEVER BE QUOTED" },
    { quote: "EXPLANATION ONLY TEXT THAT MUST NEVER BE QUOTED" },
    { quote: "UNVERIFIED QUOTE TEXT THAT MUST NEVER BE QUOTED" },
    { quote: "FIXTURE HEADER TEXT THAT MUST NEVER BE QUOTED" },
    { quote: "===== BEGIN NJ TITLE 47 -- FIXTURE TITLE 47 =====" },
    { quote: "town_quote" }] });
  const j = await (await submit(app, "hens?", { code: "tool-test", town: "Edison" })).json();
  await app.alarm();
  const d = await (await poll(app, j.job_id)).json();
  assert.deepEqual(d.quotes.map(q => q.source), [
    "N.J.S.A. 47:1A-5",
    "N.J. Constitution, Article IV, Section II",
    "Alpha Borough \u00b7 \u00a7 1-2",
    "Alpha Borough \u00b7 \u00a7 9-9",
  ], "labels worked out from the sources, section and article included");
  assert.equal(d.dropped, 6,
    "summary, explanation, unverified, header, marker and field name dropped");
  assert.ok(d.quotes.every(q => q.verified && q.support === 0.9));
  assert.ok(!JSON.stringify(d).includes("MODEL INVENTED SOURCE"), "model source ignored");
  assert.ok(sentContent(0).endsWith("Question: hens?\nTown: Edison\n"));
});

test("gate edges: instructions, short and duplicate quotes, shared words, hints", () => {
  const state = parseStateLaw(STATE);
  const fields = evidenceFields(JSON.parse(CORPUS));
  const instructions = promptParts({ stateText: STATE, evidenceText: CORPUS,
                                     question: "q?", town: "" })[0];
  const fromInstructions = instructions.slice(0, 90);
  assert.ok(fromInstructions.length >= 30);
  let r = verifyQuotes([
    { quote: fromInstructions },
    { quote: "The fixture clerk" },              // real words, trivially short
    { quote: "Words that sit in no source at all, however plausible." },
    { quote: SHARED }, { quote: SHARED },         // duplicate
  ], state, fields);
  assert.equal(r.quotes.length, 1);
  assert.equal(r.dropped, 4);
  assert.equal(r.quotes[0].source,
    "N.J.S.A. 40:1-2 (the same words also appear elsewhere in the state text)",
    "first place in asset order, and it says the words are not only there");
  // A true hint picks the other verified place; a false one changes nothing.
  r = verifyQuotes([{ quote: SHARED, where: "N.J.S.A. 39:1-2" }], state, fields);
  assert.equal(r.quotes[0].source, "N.J.S.A. 39:1-2");
  r = verifyQuotes([{ quote: SHARED, where: "N.J.S.A. 47:1A-5" }], state, fields);
  assert.match(r.quotes[0].source, /^N\.J\.S\.A\. 40:1-2 /);
  r = verifyQuotes([{ quote: SHARED, where: "N.J.S.A. 99:9-9" }], state, fields);
  assert.match(r.quotes[0].source, /^N\.J\.S\.A\. 40:1-2 /);
  // Constitution before Article I, and a whole title missing is refused.
  r = verifyQuotes([{ quote: "Fixture constitution opening words that sit before any article." }],
                   state, fields);
  assert.equal(r.quotes[0].source, "N.J. Constitution");
  assert.throws(() => parseStateLaw(STATE.replace("BEGIN NJ TITLE 21", "BEGIN NJ TITLE 33")));
  assert.throws(() => parseStateLaw(STATE.slice(0, STATE.indexOf("BEGIN NJ CONSTITUTION"))));
});

test("Snap scores only checked quotes, in one small capped call", async () => {
  const app = makeApp();
  subq = () => answerSSE({ answer: "The ledger opens. " + "x".repeat(4000), quotes: [
    { quote: "The fixture records custodian shall open the fixture ledger on request." },
    { quote: 'No hens "at large" shall roam.' },
    { quote: "Invented words that the gate must drop before any scoring." }] });
  snap = snapOk(i => [0.93, 0.12][i]);
  const j = await (await submit(app, "SENTINELSNAP ledger?", { town: "Edison" })).json();
  await app.alarm();
  const d = await (await poll(app, j.job_id)).json();
  assert.deepEqual(d.quotes.map(q => q.support), [0.93, 0.12]);
  assert.equal(d.snap.status, "scored"); assert.ok(!("seconds" in d.snap));
  assert.equal(snapBodies.length, 1, "one Snap call, not one per quote");
  const sent = JSON.parse(snapBodies[0]);
  assert.equal(sent.model, "subq-snap-1.3");
  assert.deepEqual(Object.keys(sent.questions), ["quote_1", "quote_2"],
                   "the dropped quote is never scored");
  assert.ok(Object.values(sent.questions).every(q => q.type === "noul" && q.criteria.true));
  assert.match(sent.state, /SENTINELSNAP ledger\?/);
  assert.match(sent.state, /1\. \[N\.J\.S\.A\. 47:1A-5\]/);
  assert.ok(!sent.state.includes("Invented words"));
  assert.ok(sent.state.length < 6000, `small context, capped: ${sent.state.length}`);
  assert.equal(d.usage.prompt_tokens, 123, "usage stays the Savant usage");
  assert.ok(!logs.join("\n").includes("SENTINELSNAP"), "question never logged");
});

test("Snap busy, down or unreadable: the checked answer stands, unscored", async () => {
  for (const [name, handler] of [
    ["busy", () => new Response("busy", { status: 429 })],
    ["down", () => new Response("no", { status: 503 })],
    ["timeout", () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; }],
    ["network", () => { throw new TypeError("fetch failed"); }],
    ["unreadable", () => new Response("not json", { status: 200 })],
    ["no scores", () => new Response(JSON.stringify({ answers: {} }), { status: 200 })],
    ["wild score", () => new Response(JSON.stringify(
      { answers: { quote_1: { type: "noul", noul: 7 } } }), { status: 200 })],
  ]) {
    const app = makeApp();
    subq = () => ok(`Checked anyway (${name}).`);
    snap = handler;
    const j = await (await submit(app, `${name} scoring?`)).json();
    await app.alarm();
    const d = await (await poll(app, j.job_id)).json();
    assert.equal(d.status, "done", name);
    assert.equal(d.answer, `Checked anyway (${name}).`, name);
    assert.deepEqual(d.quotes.map(q => q.support), [null], name);
    assert.deepEqual(d.snap, { status: "unavailable" }, name);
    assert.equal(snapBodies.length, 1, `${name}: tried once, never retried into a stall`);
  }
  // No checked quotes: no Snap call at all.
  const app = makeApp();
  subq = () => answerSSE({ answer: "Not covered.", quotes: [
    { quote: "Invented words that the gate must drop before any scoring." }] });
  snap = () => { throw new Error("must not be called"); };
  const j = await (await submit(app, "outside the sources?")).json();
  await app.alarm();
  const d = await (await poll(app, j.job_id)).json();
  assert.deepEqual([d.quotes.length, d.dropped], [0, 1]);
  assert.deepEqual(d.snap, { status: "no_quotes" });
  assert.equal(snapBodies.length, 0);
});

test("stages are real: queued, savant, checking, snap, polling live throughout", async () => {
  const app = makeApp();
  const seen = [];
  const put = app.storage.put.bind(app.storage);
  app.storage.put = async (k, v) => {
    if (k.startsWith("job:") && seen[seen.length - 1] !== v.stage) seen.push(v.stage);
    return put(k, v);
  };
  subq = () => ok("Staged.");
  const j = await (await submit(app, "staged question?")).json();
  let duringSnap = null;
  snap = async opts => {
    duringSnap = await (await poll(app, j.job_id)).json(); // polling stays live
    return snapOk(0.5)(opts);
  };
  await app.alarm();
  assert.deepEqual(seen, ["queued", "savant", "checking", "snap"]);
  assert.deepEqual([duringSnap.status, duringSnap.stage], ["running", "snap"]);
  assert.equal((await (await poll(app, j.job_id)).json()).answer, "Staged.");
});

test("incorrect codes: exact cap under parallel guessing, no address stored", async () => {
  const app = makeApp();
  subq = () => { throw new Error("must not be called"); };
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) =>
    worker.fetch(req({ code: "wrong-" + i, question: "q?" }), app.env)));
  assert.equal(rs.filter(r => r.status === 401).length, 30, "exactly 30 counted");
  assert.equal(rs.filter(r => r.status === 429).length, 10);
  plain((await rs.find(r => r.status === 429).json()).error);
  assert.equal((await submit(app, "right code, capped address?")).status, 429);
  assert.equal((await worker.fetch(req({ code: "judge-test", question: "other address?" },
    "/api/live-ask", "198.51.100.9"), app.env)).status, 202);
  const keys = [...app.storage.m.keys()].join(" ") + [...app.kv.m.keys()].join(" ");
  assert.ok(!keys.includes("203.0.113.7") && !logs.join("\n").includes("203.0.113.7"),
            "address itself never stored or logged");
  assert.match(keys, /fail:\d{4}-\d{2}-\d{2}:[0-9a-f]{32}/);
});

test("no policy endpoints; stats are owner-only", async () => {
  const app = makeApp();
  subq = () => { throw new Error("must not be called"); };
  for (const p of ["/api/policy-draft", "/api/policy-score"])
    assert.equal((await worker.fetch(req({ code: "tool-test" }, p), app.env)).status, 404, p);
  assert.equal((await worker.fetch(req({ code: "judge-test" }, "/api/live-stats"), app.env)).status, 401);
  const st = await (await worker.fetch(req({ code: "tool-test" }, "/api/live-stats"), app.env)).json();
  assert.equal(st.app, "law");
  const src = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /policy-draft|policy-score|heartbeatJson|TransformStream/);
  const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, /run_worker_first = \["\/api\/live-ask", "\/api\/live-ask-status", "\/api\/live-stats"\]/);
  assert.match(toml, /keep_vars = true/); assert.match(toml, /new_sqlite_classes = \["LiveAskJobs"\]/);
  assert.match(toml, /\[observability\]\nenabled = true/);
  assert.doesNotMatch(toml, /policy/);
});

test("real assets: prompt assembly, counts, estimate, and the gate, no network", async (t) => {
  const statePath = new URL("../site/state-law.txt", import.meta.url);
  const evidencePath = new URL("../site/corpus.json", import.meta.url);
  if (!fs.existsSync(statePath) || !fs.existsSync(evidencePath))
    return t.skip("real assets not present");
  const stateBytes = fs.readFileSync(statePath);
  const evidenceBytes = fs.readFileSync(evidencePath);
  const stateText = stateBytes.toString("utf8");
  const evidenceText = evidenceBytes.toString("utf8");
  const data = JSON.parse(evidenceText);
  assert.equal(evidenceBytes.length, 175545, "evidence preserved exactly");
  assert.equal(Object.keys(data).length, 63);
  assert.equal(Object.values(data).reduce((n, x) => n + x.findings.length, 0), 60);
  assert.equal(Object.values(data).filter(x => x.weirdest).length, 52);
  assert.ok(stateBytes.length < 25 * 1024 * 1024,
            "under the 25 MiB static-asset limit");

  const state = parseStateLaw(stateText);
  assert.deepEqual(state.blocks.map(b => b.key), [...STATE_TITLES, "constitution"]);
  // Line-initial section starts in the whole files. The counts recorded
  // in metadata.json when the corpus was collected (6,172 for these
  // titles) are lower; these are what the asset really holds.
  assert.deepEqual(state.blocks.slice(0, 11).map(b => b.segments.filter(x => x.citation).length),
                   [3561, 1716, 927, 1680, 490, 78, 121, 128, 80, 19, 43]);
  assert.equal(state.sectionStarts, 8843);
  assert.equal(state.uniqueCitations, 8837);
  assert.ok(!state.byCitation.has("33:1-1"), "Title 33 is not in the asset");

  const question = "What does state law say about public records?";
  const parts = promptParts({ stateText, evidenceText, question, town: "Edison" });
  assert.equal(parts[1], stateText, "state asset whole, not truncated");
  assert.equal(parts[3], evidenceText, "evidence whole, not truncated");
  assert.ok(parts[4].endsWith(`Question: ${question}\nTown: Edison\n`));
  assert.ok(!parts.slice(0, 4).join("").includes(question), "question only in the tail");
  const chars = parts.reduce((n, x) => n + x.length, 0);
  // Estimate only, until a live pass reports usage: the Butler pass read
  // 15,607,249 chars as 3,427,440 tokens (4.55 chars per token) on much
  // the same state text. Even at a pessimistic 4 chars per token, plus
  // the whole 16,000-token output cap, this sits inside the 4M-token
  // Savant context the connector doc records.
  const estimate = Math.round(chars / (15607249 / 3427440));
  assert.ok(chars / 4 + 16000 < 4000000, "safely under the context, pessimistically");
  t.diagnostic(`real prompt: ${chars} chars (prefix ${chars - parts[4].length}), `
    + `estimated ${estimate} tokens at the Butler ratio, `
    + `${Math.round(chars / 4.2)} at 4.2 chars/token, ${Math.round(chars / 4)} at 4`);

  // A known section's words, sliced out of the asset itself, never retyped.
  const { block, segment } = state.byCitation.get("47:1A-5")[0];
  const line = block.body.slice(segment.start, segment.end).split("\n")
    .find(l => l.trim().length > 120);
  const stateQuote = line.trim().slice(0, 90);
  const town = Object.values(data).find(x => x.findings.length);
  const app = makeApp({ ASSETS: { fetch: async r =>
    new Response(String(r.url || r).includes("state-law") ? stateText : evidenceText) } });
  subq = () => answerSSE({ answer: "ok", quotes: [
    { quote: stateQuote },
    { quote: town.findings[0].town_quote },
    { quote: town.stance.summary }] });
  const j = await (await submit(app, question, { town: "Edison" })).json();
  const t0 = Date.now();
  await app.alarm(); // mocked models; the loading, indexing and gate are real
  const d = await (await poll(app, j.job_id)).json();
  assert.equal(d.answer, "ok");
  assert.equal(d.quotes.length, 2, "real state and town quotes kept, summary dropped");
  assert.equal(d.quotes[0].source, "N.J.S.A. 47:1A-5",
               "section label worked out from where the words sit");
  assert.ok(d.quotes[1].source.startsWith(town.town));
  assert.equal(d.snap.status, "scored");
  assert.ok(bodies[0].length > stateBytes.length, "the whole state text was sent");
  for (const mark of ["BEGIN NJ TITLE 40 ", "BEGIN NJ TITLE 21 ",
                      "END NJ CONSTITUTION", "END OF SOURCE 2"])
    assert.ok(bodies[0].includes(mark), mark);
  assert.ok(bodies[0].indexOf("END OF SOURCE 2") < bodies[0].indexOf(question),
            "question tail after both sources");
  const crypto = await import("node:crypto");
  const combined = crypto.createHash("sha256").update(stateBytes)
    .update(Buffer.from([0])).update(evidenceBytes).digest("hex");
  const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.ok(toml.includes(combined),
            "CORPUS_VERSION is the combined hash of both assets");
  assert.match(toml, /STATE_ASSET = "\/state-law\.txt"/);
  t.diagnostic(`real assets: state=${stateBytes.length} bytes `
    + `sha256=${crypto.createHash("sha256").update(stateBytes).digest("hex")} `
    + `body=${bodies[0].length} chars mocked alarm=${Date.now() - t0}ms`);
});
