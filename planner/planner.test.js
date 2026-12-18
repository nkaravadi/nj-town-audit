/* Planner tests. No network, no model calls.
 *   node planner/planner.test.js
 * Reads the built site/law-atlas.json, so run planner/build_atlas.py first
 * if the corpus ever changes.
 */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const atlas = JSON.parse(fs.readFileSync(
  path.join(__dirname, "..", "site", "law-atlas.json"), "utf8"));
const TownPlanner = require("./planner.js");

let count = 0;
function test(name, fn) {
  fn();
  count++;
  console.log("ok " + count + " - " + name);
}
const titles = (list) => list.map((x) => x.title);
const readTitles = (p) => titles(p.selected.concat(p.closure));

test("atlas counts are exact: 69 titles, 54,306 section citations, 30,955 headings, 8A header only", () => {
  assert.strictEqual(atlas.counts.titles, 69);
  // Line-start citations in the whole files (the Worker's parser), not
  // the parsed headings and not an official total.
  assert.strictEqual(atlas.counts.sections, 54306);
  assert.strictEqual(atlas.counts.section_starts, 54343);
  assert.strictEqual(atlas.counts.parsed_headings, 30955);
  assert.strictEqual(atlas.counts.titles_with_sections, 68);
  assert.strictEqual(atlas.counts.books, 70);
  assert.strictEqual(atlas.counts.non_empty_books, 69);
  assert.strictEqual(atlas.books.length, 70);
  const empty = atlas.books.filter((b) => !b.sections && b.kind !== "constitution");
  assert.deepStrictEqual(titles(empty), ["8A"]);
  assert.strictEqual(empty[0].chars, 21); // a header, so size is not the test
  const byTitle = Object.fromEntries(atlas.books.map((b) => [b.title, b]));
  assert.strictEqual(byTitle["47"].sections, 78);   // 44 parsed headings
  assert.strictEqual(byTitle["47"].headings.length, 44);
  assert.strictEqual(byTitle["52"].sections, 4373); // 885 parsed headings
  assert.strictEqual(byTitle["52"].headings.length, 885);
  const live = ["40", "40A", "2C", "39", "24", "47", "10", "55", "20", "35", "21"];
  assert.strictEqual(live.reduce((n, t) => n + byTitle[t].sections, 0), 8837);
  assert.strictEqual(live.reduce((n, t) => n + byTitle[t].section_starts, 0), 8843);
  assert.strictEqual(
    atlas.books.filter((b) => b.kind === "title")
      .reduce((s, b) => s + b.headings.length, 0), 30955);
  assert.strictEqual(atlas.counts.title_chars, 80618585); // whole files
  assert.strictEqual(atlas.counts.constitution_chars, 176442);
  const constitution = atlas.books.find((b) => b.title === "Constitution");
  assert.strictEqual(constitution.headings.length, 11); // Articles I-XI
});

test("atlas carries no body text and real cross-reference edges", () => {
  const t40a = atlas.books.find((b) => b.title === "40A");
  assert.deepStrictEqual(t40a.refs[0], ["40", 1107]); // 40A cites 40 constantly
  atlas.books.forEach((b) => {
    assert.ok(!("text" in b) && !("body" in b), b.title);
    b.headings.forEach((h) => assert.ok(h[1].length < 600, b.title + " heading"));
    assert.ok(b.refs.length <= 8);
    b.refs.forEach((r) => assert.notStrictEqual(r[0], b.title));
  });
});

test("largest book is Title 52 and fits a default shard alone", () => {
  const largest = atlas.books.reduce((a, b) => (b.chars > a.chars ? b : a));
  assert.strictEqual(largest.title, "52");
  assert.strictEqual(largest.chars, 6763364);
  assert.strictEqual(largest.est_tokens, 1486454);
  assert.ok(largest.est_tokens < TownPlanner.DEFAULT_BUDGET_TOKENS);
});

test("contract shape is exact", () => {
  const p = TownPlanner.plan(atlas, "Can my town charge parking fees?");
  assert.deepStrictEqual(Object.keys(p).sort(), [
    "closure", "coverage", "estimate_note", "question_terms", "selected",
    "shards", "skipped_count", "tier", "total_est_tokens", "tripwires"]);
  assert.deepStrictEqual(Object.keys(p.selected[0]).sort(),
    ["est_tokens", "name", "sections", "title", "why"]);
  assert.deepStrictEqual(Object.keys(p.tripwires[0]).sort(), ["hits", "name", "title"]);
  assert.deepStrictEqual(Object.keys(p.shards[0]).sort(), ["est_tokens", "titles"]);
  assert.deepStrictEqual(Object.keys(p.coverage).sort(),
    ["read_titles", "scanned_titles", "skipped_titles"]);
  assert.ok(/estimate/i.test(p.estimate_note));
});

test("parking fees pulls motor vehicles and both municipal books", () => {
  const p = TownPlanner.plan(atlas,
    "Can my town charge parking fees and put in parking meters?");
  assert.strictEqual(p.tier, "selected");
  ["39", "40", "40A"].forEach((t) =>
    assert.ok(titles(p.selected).includes(t), t + " selected: " + titles(p.selected)));
  assert.ok(!readTitles(p).includes("13") || titles(p.closure).includes("13"),
    "parks is not a primary pick for parking");
  assert.ok(p.total_est_tokens <= 3200000);
});

test("public records pulls Title 47", () => {
  const p = TownPlanner.plan(atlas,
    "How do I get public records from my town, and what can they charge?");
  assert.ok(titles(p.selected).includes("47"), titles(p.selected).join(","));
  const t47 = p.selected.find((s) => s.title === "47");
  assert.ok(t47.why.join(" ").includes("Its name mentions"));
});

test("an exact citation forces its whole book, even a section the headings miss", () => {
  // 47:1A-5 is in Title 47's text but not in the parsed headings. The
  // citation rule does not care: the whole book is read.
  const p = TownPlanner.plan(atlas, "What does 47:1A-5 say about fees?");
  assert.strictEqual(p.selected[0].title, "47");
  assert.ok(p.selected[0].why[0].startsWith("You named 47:1A-5"));
  const q = TownPlanner.plan(atlas, "40A:9-140.10 and the chief financial officer");
  assert.strictEqual(q.selected[0].title, "40A");
  assert.ok(q.selected[0].why[0].includes("40A:9-140.10"));
});

test("a named title forces its book and nothing irrelevant rides along", () => {
  const p = TownPlanner.plan(atlas, "What is in Title 39?");
  assert.deepStrictEqual(titles(p.selected), ["39"]);
  assert.deepStrictEqual(p.question_terms, []);
});

test("no-hit and empty questions fall back to the municipal core, labelled", () => {
  [TownPlanner.plan(atlas, "zzzz qqqq"), TownPlanner.plan(atlas, ""),
   TownPlanner.plan(atlas, null)].forEach((p) => {
    assert.deepStrictEqual(titles(p.selected),
      ["40", "40A", "39", "47", "Constitution"]);
    assert.deepStrictEqual(p.closure, []);
    p.selected.forEach((s) => {
      assert.ok(s.why[0].includes("starting set of town-law books"));
      assert.ok(s.why[0].includes("not a finding that they answer"));
    });
  });
});

test("a big relevance set is sharded by whole books, not dropped", () => {
  const p = TownPlanner.plan(atlas, "chief financial officer term of office");
  assert.strictEqual(p.tier, "sharded");
  assert.strictEqual(p.selected[0].title, "40A");
  assert.ok(p.shards.length >= 2);
  p.shards.forEach((s) => assert.ok(s.est_tokens <= 3200000, JSON.stringify(s)));
  assert.deepStrictEqual(p.shards.flatMap((s) => s.titles).sort(),
    readTitles(p).slice().sort());
});

test("a small budget packs more shards and never cuts a book", () => {
  const p = TownPlanner.plan(atlas, "Can my town charge parking fees?", 500000);
  assert.strictEqual(p.tier, "sharded");
  assert.ok(p.shards.length >= 3);
  // Title 40 alone is ~995,386 est. tokens: over budget, alone, uncut,
  // and the receipt shows the real number.
  const t40 = p.shards.find((s) => s.titles.includes("40"));
  assert.deepStrictEqual(t40.titles, ["40"]);
  assert.strictEqual(t40.est_tokens, 995386);
  assert.deepStrictEqual(p.shards.flatMap((s) => s.titles).sort(),
    readTitles(p).slice().sort());
});

test("closure fills spare shard room only, with citation counts as the why", () => {
  const p = TownPlanner.plan(atlas, "zoning variance hearing");
  assert.ok(titles(p.selected).includes("40"));
  assert.ok(titles(p.closure).includes("40A"), titles(p.closure).join(","));
  assert.ok(p.closure.find((c) => c.title === "40A").why[0]
    .includes("Title 40 cites it 183 times"));
  assert.strictEqual(p.shards.length, 1); // closure created no new read
});

test("tripwires name the unselected books that were knocking", () => {
  const p = TownPlanner.plan(atlas, "property tax assessment appeal");
  assert.ok(p.tripwires.length > 0 && p.tripwires.length <= 8);
  p.tripwires.forEach((t) => {
    assert.ok(!readTitles(p).includes(t.title));
    assert.ok(t.hits > 0 && t.name);
  });
  assert.ok(p.coverage.scanned_titles >= p.tripwires.length);
});

test("coverage partitions all 70 books, every time", () => {
  ["parking fees", "public records", "dog license fees", "zoning variance hearing",
   "chief financial officer term of office", "zzzz", "", "47:1A-5",
   "school bus driver", "snow sidewalk removal"].forEach((q) => {
    const p = TownPlanner.plan(atlas, q);
    assert.strictEqual(p.coverage.read_titles + p.coverage.scanned_titles +
      p.coverage.skipped_titles, 70, q);
    assert.strictEqual(p.coverage.read_titles, readTitles(p).length, q);
    assert.strictEqual(p.skipped_count, p.coverage.skipped_titles, q);
    assert.strictEqual(p.total_est_tokens,
      p.shards.reduce((s, x) => s + x.est_tokens, 0), q);
    assert.ok(!readTitles(p).includes("8A"), "empty 8A is never read: " + q);
  });
});

test("whole tier: when the corpus fits, nothing is selected", () => {
  const p = TownPlanner.plan(atlas, "parking fees", 20000000);
  assert.strictEqual(p.tier, "whole");
  assert.strictEqual(p.selected.length, 69); // 68 titles with text + constitution
  assert.strictEqual(p.total_est_tokens, 17757141);
  assert.deepStrictEqual(p.coverage,
    { read_titles: 69, scanned_titles: 0, skipped_titles: 1 });
  assert.strictEqual(p.shards.length, 1);
});

test("deterministic: same question, same plan", () => {
  const q = "Can my town charge parking fees and put in parking meters?";
  assert.deepStrictEqual(TownPlanner.plan(atlas, q), TownPlanner.plan(atlas, q));
});

test("bad budgets fall back to the default shard", () => {
  [0, -1, NaN, "big", undefined].forEach((b) => {
    assert.deepStrictEqual(TownPlanner.plan(atlas, "parking fees", b),
      TownPlanner.plan(atlas, "parking fees"));
  });
});

test("one safe budget, and reader-facing strings stay plain", () => {
  // 3.2M estimated is about 3.64M at a pessimistic 4 characters per
  // token, leaving room in a 4M context; the page passes no budget.
  assert.strictEqual(TownPlanner.DEFAULT_BUDGET_TOKENS, 3200000);
  ["parking fees", "chief financial officer term of office", "47:1A-5",
   "zoning variance hearing", "zzzz", ""].forEach((q) => {
    const p = TownPlanner.plan(atlas, q);
    const shown = [p.estimate_note].concat(
      p.selected.concat(p.closure).flatMap((x) => x.why)).join(" ");
    assert.ok(!/atlas|shard|closure|tripwire|corpus|fallback|chars \//i.test(shown),
      q + ": " + shown);
    p.shards.forEach((x) => assert.ok(
      x.est_tokens <= 3200000 || x.titles.length === 1, JSON.stringify(x)));
  });
  const c = TownPlanner.plan(atlas, "zzzz").selected
    .find((x) => x.title === "Constitution");
  assert.strictEqual(c.sections, 0); // the page must not render "0 sections"
});

console.log("\n" + count + " tests passed");
