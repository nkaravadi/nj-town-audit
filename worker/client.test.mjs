// Mocked tests for the Ask client as built into
// site/app.js -- a fake page, fake storage, fake network, no real codes.
// Run: node --test worker/client.test.mjs
import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../site/app.js", import.meta.url), "utf8");
const marker = "// Ask the law, submit and poll";
assert.ok(app.includes(marker), "client lives in the built app.js");
assert.ok(!app.includes("stay on this page"), "page no longer tells readers to stay");
const script = app.slice(app.indexOf(marker));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// \bHTTP\b, not HTTP: the receipt now links https://subq.ai, which is
// the opposite of plumbing leaking.
const PLUMBING = /subq_|\bHTTP\b|\b(429|500|502|503|504)\b|endpoint|Failed to fetch|server-side|Durable/i;
const ID = "123e4567-e89b-42d3-a456-426614174000";

// replies: one entry per fetch, an object to return as JSON, an Error to
// throw, or null for a reply that is not JSON at all.
function page(replies, savedId = null) {
  const els = {};
  // A real element, as far as app.js touches one: the Ask client sets
  // onclick, and the whole-state preview below it in the same script
  // listens for the preview box opening. A stub without addEventListener
  // is what broke these tests when the preview landed -- fix the page,
  // do not guard the app against its own HTML.
  const el = s => els[s] ||= { value: "", innerHTML: "", textContent: "",
    disabled: false, open: false, listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } };
  const store = new Map(savedId ? [["town-audit-live-question-v1", savedId]] : []);
  const calls = [], timers = [];
  const ctx = {
    console, AbortController, Date, JSON, Math, Number, String,
    $: el,
    esc: s => String(s ?? "").replace(/[&<>"']/g,
      c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    document: { hidden: false, addEventListener: () => {},
                createElement: () => ({ listeners: {} }),
                head: { append: () => {} } },
    window: {},
    localStorage: { getItem: k => store.get(k) ?? null,
                    setItem: (k, v) => store.set(k, v),
                    removeItem: k => store.delete(k) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: async (path, opts) => {
      calls.push({ path, body: JSON.parse(opts.body) });
      const r = replies.shift();
      if (r instanceof Error) throw r;
      return { json: async () => { if (r === null) throw new Error("not json"); return r; } };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  return { ctx, els, el, store, calls, timers, out: () => el("#askout").innerHTML };
}

test("submit saves only the job id, shows the line, poll delivers the answer", async () => {
  const p = page([
    { status: "queued", job_id: ID, ahead: 2, position: 3 },
    { status: "running", stage: "savant", job_id: ID, ahead: 0,
      waiting_for_capacity: false },
    { status: "done", job_id: ID, cached: false, answer: "Alpha says no hens.",
      quotes: [{ source: "Alpha Borough · § 1-2", quote: "No hens shall roam." }],
      dropped: 1, usage: { prompt_tokens: 44000 } },
  ]);
  p.el("#liveq").value = "Hens at large?";
  p.el("#livecode").value = "dummy-code";
  await p.ctx.askSubmit();
  assert.match(p.out(), /2 questions are ahead of yours/);
  assert.match(p.out(), /number 3 in line/);
  assert.match(p.out(), /lock your phone/);
  assert.deepEqual([...p.store.values()], [ID],
                   "job id only on this device -- no code, no question");
  assert.equal(p.el("#livego").disabled, true);
  await p.ctx.askPoll();
  assert.match(p.out(), /Savant is reading the law books now/);
  assert.match(p.out(), /11 whole titles, the constitution and the checked 63-town evidence/);
  assert.match(p.out(), /Real stages, no made-up percentage/);
  assert.doesNotMatch(p.out(), /seconds|minutes|so far|real clock/i, "no clock or duration");
  assert.doesNotMatch(p.out(), /%/);
  await p.ctx.askPoll();
  assert.match(p.out(), /Alpha says no hens/);
  assert.match(p.out(), /1 quote verified word for word · 1 dropped/);
  assert.match(p.out(), /read 44,000 tokens \(actual\)/);
  assert.doesNotMatch(p.out(), /seconds|minutes|in all/i);
  assert.equal(p.el("#livego").disabled, false);
  assert.deepEqual([...p.store.values()], [ID], "id kept, so a reload shows the answer");
  assert.doesNotMatch(p.out(), PLUMBING);
});

test("reload resumes without the code; a finished job shows its answer again", async () => {
  let p = page(
    [{ status: "running", job_id: ID, ahead: 0, waiting_for_capacity: true,
       }], ID);
  await sleep(20); // the resume poll runs on load
  assert.equal(p.calls[0].path, "/api/live-ask-status");
  assert.deepEqual(Object.keys(p.calls[0].body), ["job_id"], "polling sends no code");
  assert.match(p.out(), /Another large request is finishing first/);
  assert.match(p.out(), /will start on its own/);
  assert.doesNotMatch(p.out(), /seconds|minutes|in about/i);
  assert.equal(p.el("#livego").disabled, true);
  assert.doesNotMatch(p.out(), PLUMBING);

  p = page([{ status: "done", job_id: ID, cached: false, answer: "Still here.",
              quotes: [], dropped: 0 }], ID);
  await sleep(20);
  assert.match(p.out(), /Still here/);
  assert.equal(p.el("#livego").disabled, false, "free to ask another question");
});

test("a lost connection keeps the job and keeps checking; failure is plain", async () => {
  const p = page([new Error("Failed to fetch"), null,
                  { status: "failed", job_id: ID,
                    error: "The service stayed busy with other large requests, so this question could not be answered this time. Please try again later. It has not used one of today's live questions." }], ID);
  await sleep(20);
  assert.match(p.out(), /Connection lost — your question is still saved/);
  assert.doesNotMatch(p.out(), PLUMBING);
  assert.equal(p.store.size, 1, "job kept through the outage");
  await p.ctx.askPoll(); // a reply that is not JSON: still not a failure
  assert.equal(p.store.size, 1);
  await p.ctx.askPoll();
  assert.match(p.out(), /stayed busy/);
  assert.match(p.out(), /not used one of today/);
  assert.equal(p.store.size, 0, "failed job forgotten");
  assert.equal(p.el("#livego").disabled, false);
});

test("saved answer, plain submit failures, and empty fields", async () => {
  let p = page([{ status: "done", cached: true, answer: "Already known.",
                  quotes: [], dropped: 0, usage: { prompt_tokens: 10 } }]);
  p.el("#liveq").value = "q?"; p.el("#livecode").value = "dummy";
  await p.ctx.askSubmit();
  assert.match(p.out(), /exact question was already answered/);
  assert.match(p.out(), /Already known/);
  assert.equal(p.store.size, 0);

  for (const reply of [{ error: "That access code was not accepted. Check it and try again." },
                       { error: "All 10 of today's live questions have been used or are already in line. Please try again tomorrow." },
                       null, new Error("Failed to fetch")]) {
    p = page([reply]);
    p.el("#liveq").value = "q?"; p.el("#livecode").value = "dummy";
    await p.ctx.askSubmit();
    assert.doesNotMatch(p.out(), PLUMBING);
    assert.equal(p.el("#livego").disabled, false);
    assert.equal(p.store.size, 0, "nothing saved for a question that never started");
  }
  p = page([]);
  await p.ctx.askSubmit();
  assert.match(p.out(), /Type a question first/);
  p.el("#liveq").value = "q?";
  await p.ctx.askSubmit();
  assert.match(p.out(), /Enter your access code/);
  assert.equal(p.calls.length, 0);
});

test("real stages, Snap support and the receipt, to the Worker contract", async () => {
  const p = page([
    { status: "queued", stage: "queued", job_id: ID, ahead: 0, position: 1 },
    { status: "running", stage: "savant", job_id: ID, ahead: 0 },
    { status: "running", stage: "checking", job_id: ID, ahead: 0 },
    { status: "running", stage: "snap", job_id: ID, ahead: 0 },
    { status: "done", job_id: ID, cached: false, answer: "The town works inside the state frame.",
      quotes: [{ source: "N.J.S.A. 39:4-33", quote: "No pedestrian shall enter upon or cross the highway at a point other than a crosswalk.",
                 verified: true, support: 0.92 },
               { source: "Alpha Borough · § 1-2", quote: "No hens shall roam at large in the borough.",
                 verified: true, support: null }],
      dropped: 1, snap: { status: "scored" },
      usage: { prompt_tokens: 3070000, completion_tokens: 900 },
      est_cost_usd: 0.30745, cap_per_day: 10 },
  ]);
  p.el("#liveq").value = "Parking and speed limits?";
  p.el("#livecode").value = "dummy-code";
  await p.ctx.askSubmit();
  assert.match(p.out(), /Your question is next/);
  for (const [head, step] of [
      [/Savant is reading the law books now/, /Savant reads the law books/],
      [/Checking every quote word for word/, /Every quote checked word for word/],
      [/Snap is scoring the verified quotes/, /Snap scores the verified quotes/]]) {
    await p.ctx.askPoll();
    assert.match(p.out(), head);
    assert.match(p.out(), new RegExp('askstage on" aria-current="step"><i>\\d</i>' +
      step.source));
    assert.doesNotMatch(p.out(), PLUMBING);
  }
  await p.ctx.askPoll();
  assert.match(p.out(), /N\.J\.S\.A\. 39:4-33 · exact quote/);
  assert.match(p.out(), /Snap support/);
  assert.match(p.out(), /92%/);
  assert.equal((p.out().match(/snapmeter/g) || []).length, 1,
               "only the scored quote gets a meter; null support shows none");
  assert.match(p.out(), /not a truth score/);
  assert.match(p.out(), /word-for-word check is what let the quote through/);
  assert.match(p.out(), /read 3,070,000 tokens \(actual\)/);
  assert.match(p.out(), /2 quotes verified word for word · 1 dropped/);
  assert.match(p.out(), /SubQ Snap<\/a> scored the verified quotes/);
  assert.doesNotMatch(p.out(), /seconds|minutes|in all/i);
  assert.doesNotMatch(p.out(), PLUMBING);
  assert.equal(p.el("#plannerbox").listeners.toggle.length, 1,
               "the preview in the same script wired its opening listener");
});

test("Snap unavailable or no quotes: the checked answer stands, plainly", async () => {
  let p = page([{ status: "done", cached: false, answer: "Checked anyway.",
    quotes: [{ source: "N.J.S.A. 47:1A-5", quote: "A checked quote of some length.",
               verified: true, support: null }],
    dropped: 0, snap: { status: "unavailable" },
    usage: { prompt_tokens: 3070000 } }]);
  p.el("#liveq").value = "q?"; p.el("#livecode").value = "dummy";
  await p.ctx.askSubmit();
  assert.match(p.out(), /Checked anyway/);
  assert.match(p.out(), /scoring was unavailable, so the quotes are shown without a support score/);
  assert.doesNotMatch(p.out(), /snapmeter/);

  p = page([{ status: "done", cached: false,
    answer: "The books read do not cover that.", quotes: [], dropped: 2,
    snap: { status: "no_quotes" },
    usage: { prompt_tokens: 3070000 } }]);
  p.el("#liveq").value = "q?"; p.el("#livecode").value = "dummy";
  await p.ctx.askSubmit();
  assert.match(p.out(), /do not cover that/);
  assert.match(p.out(), /0 quotes verified word for word · 2 dropped/);
  assert.doesNotMatch(p.out(), /snapmeter|scoring was unavailable/);
  assert.doesNotMatch(p.out(), PLUMBING);
});
