# Reading a corpus too big to read

Town Audit works because [SubQ Savant](https://subq.ai) reads whole law
books in one context: no chunks, no snippets, no search results standing
in for the law. That has an obvious next question. What happens when the
corpus stops fitting?

New Jersey is already there. The live corpus fits. The whole state does
not: 69 whole titles plus the constitution, 54,306 section citations
counted where a citation starts a line in the whole official files
(54,343 starts; a count of these files, not an official section total),
80,618,585 characters of title files and 176,442 of constitution, about
**17,757,141 estimated tokens** for the books with law. A country is worse. Sending all of it
anyway is not a plan, and cutting it into chunks would throw away the one
thing this product is for.

So the rule that scales is: **choose whole books, then read them whole.**
Selection happens at the level of a title, a town code, a constitution.
Never at the level of a passage. Search decides which books come off the
shelf; it never decides what the law says.

## The tiers

**A. It fits — read everything.** No selection at all, because selection
is only ever a concession to size. This is Town Audit's live shape: 11
whole state titles, the constitution and the evidence, about 3.1M
estimated tokens in one read. The Butler run was the same shape and was
measured: 3,427,440 billed tokens, one context. If a corpus fits, any
index, score or model judgment in front of it can only lose things.

**B. Too big — pick whole books from an atlas.** Build an index of the
whole corpus first: every book's name, size, section headings, citations
and cross-references to other books. Score the question against that
atlas, take the books that belong together, pull in the books they keep
citing, and report the books that had hits but were not read. Then read
the chosen books whole, in one context.

**C. The chosen books are still too big — shard by whole books.** Pack
whole titles into reads of up to 3.2M estimated tokens. Nothing relevant
is dropped to make one read fit, and no book is cut to fill a gap. The
town code being audited is the anchor book and goes in every shard, so
every read can still compare the town against the state; the caller
subtracts its size from the shard budget. Findings merge afterwards, and
only exact-verified quotes survive the merge.

**D. One book is too big on its own.** Not a New Jersey problem: the
largest title, Title 52 (State Government, Departments and Officers), is
6,763,364 chars, about 1,486,454 estimated tokens, well inside a shard.
Where it does happen, the split follows the book's own seams — whole
chapters, never fixed-size windows — with the book's definitions chapter
and table of contents repeated in every shard, because a definition on
page one governs a penalty on page nine hundred. This tier is design
only. The preview below never cuts a book: an over-budget book sits alone
in a shard that exceeds the budget, and the receipt shows the real number.

**E. A country — an atlas of atlases.** One atlas per state, and a thin
atlas above them: state, book names, sizes, subject terms, and which
state's law a question is even about. The rules do not change on the way
down. A question about one town resolves to one state, then to whole
titles, then to shards. A question comparing states runs tier B or C
inside each state and merges verified quotes, never prose. This is design
only, and the hard part is not the indexing: it is data rights. New Jersey
publishes its statutes as official bulk text. Town codes mostly do not
come with the right to compute over them at scale, so a country version
is a licensing problem before it is an engineering one.

## What is live, what is preview, what is design

| | |
|---|---|
| **Live questions** | Tier A. 11 whole titles + constitution + evidence, one Savant read, quotes checked by code against the source text, then Snap scores the checked quotes. Built and mocked-tested; as of Dec 16, 2026 no live pass has been run from this code, so its tokens stay an estimate until the first receipt. |
| **Preview, built and tested** | Tiers B and C for the whole state, deterministic only: `site/law-atlas.json` plus `site/planner.js`. It plans a read. It does not perform one, and it makes no model calls. |
| **Design only** | The Snap judgment step, shard execution and merge, tier D, tier E, town books in the atlas. |

Say it plainly, because the preview is easy to oversell: **no
[SubQ Snap](https://subq.ai) call happens in the preview, and no
whole-state Savant read has been run.** The numbers below are real counts
from the real corpus and real plans from the real planner. They are not
answers.

## The atlas

`planner/build_atlas.py` builds `site/law-atlas.json` from the official NJ
Legislature bulk text already collected here (statutes updated through
P.L.2026, c.90, and J.R.2; constitution through amendments adopted
November 2021). Per book: title, name, section count, character count,
estimated tokens, the parsed section headings as `[section id, heading]`,
and its eight strongest outbound cross-reference edges.

- **70 books**: 69 titles plus the constitution. Title 8A (Cemeteries) is
  a 21-character header with no sections in the official text, so 68 titles
  carry law and 69 books have law to read; size alone never decides that.
  The constitution's index is its 11 article headings; it has no numbered
  statute sections, and its section count says 0 rather than inventing one
  (the page renders it as the whole constitution, 11 articles, never
  "0 sections").
- **54,306 section citations** (54,343 line starts), counted with the live
  Worker's parser, and **30,955 parsed section headings** as the search
  index, kept whole rather than compressed into term lists, because they
  fit: **2,012,631 bytes**, 548,510 gzipped, lazy-loaded only when someone
  opens the planner.
- **424 cross-reference edges**, counted by scanning each book's full text
  for citation mentions of other real titles (`40A:9-140.8`, `47:1A-5`;
  the hyphen is required, which keeps times of day out). Mentions, not
  distinct sections: Title 40A cites Title 40 **1,107 times**, and that
  repetition is the signal.
- **No statute body text and no town text.** The atlas is an index. Town
  books belong in the design (name, size, headings, the state citations a
  town code itself makes — a strong, free selection signal) and not in
  this file.

Exactness notes, found while building and integrating it. The collection's
own counts understate the files in three different ways, so the atlas
measures the files themselves. `metadata.json` per-title section counts
total 30,955 — the headings `sections.jsonl` parsed, missing lettered
chapters among others: Title 47 has 78 line-start citations against 44
parsed headings, Title 52 has 4,373 against 885, and the 11 live titles
hold 8,837 citations (8,843 starts), not 6,172. Every parsed heading is a
line-start citation; the files hold 54,306. So 30,955 and 6,172 are never
section totals anywhere on the site. Sizes likewise: the per-title
`char_count` values sum to 80,554,138 (the parsed sections) and
`total_chars` says 83,832,397, which reconciles with neither that nor the
whole files (80,618,585 + 176,442), so both are ignored. And the parsed
headings do not carry every section header in the bulk text: 47:1A-5 is in
Title 47 but not in the parsed headings. That is a real limit of the
heading index, below, and one reason exact citations bypass it entirely.

Token counts are estimates everywhere: chars / 4.55, the ratio measured
on the Butler run (15,607,249 chars = 3,427,440 billed tokens). Real
tokenization varies with the text.

## Choosing books: deterministic signals first

`planner.js` scores every book against the question. No network, no model,
same question same plan.

1. **Exact citations and named books force their book in.** `47:1A-5` is
   not a hint, and it works even when that section id is missing from the
   parsed headings. "Title 39" and "the constitution" do the same.
2. **Heading hits**, weighted by how rare the term is across books and
   damped by log, so "sidewalk" outweighs "fee" and 93 fee headings do not
   drown everything else.
3. **Book-name hits**, worth a lot. Public Records is called that.
4. **Headings matching two or more question terms at once**, the strongest
   sign a book is about the question and not just near it.
5. **How many different terms the book covers.**

A book joins the primary selection when its score is at least 65% of the
best book's, up to eight books. That constant was checked by hand on real
questions — parking fees, public records, dog licences, property tax,
zoning, snow removal, school buses — and it is a tuning constant, not a
measured optimum. The set is decided by relevance and never truncated to
one shard: if the books that belong together are bigger than a shard, they
are sharded.

Small choices that mattered. Stemming is plural-only, on purpose:
stripping `-ing` folds "parking" into "park" and hands a parking-fees
question the parks title, and stops "zoning" matching "zoning". A short,
documented vocabulary bridge covers the gap between how people ask and
how statutes talk (town, borough and township also search "municipal";
OPRA searches public records; CFO spells itself out), and the why strings
show the term that actually matched. There is no general municipal prior
in the scoring — Town Audit questions are usually municipal, but a prior
would quietly bend every plan toward Titles 40 and 40A and then claim the
headings said so. The municipal core appears in exactly one place: the
fallback.

**Fallback.** A question with no terms, or no heading or citation hits
anywhere, reads the municipal core — 40, 40A, 39, 47 and the constitution,
2,184,854 estimated tokens — with every why string saying, in plain
English, that this is a starting set of town-law books and not a finding
that they answer the question. No closure is piled on top of a fallback.
Reader-facing strings never say atlas, shard, closure, tripwire or
fallback; those words live in this document and the code.

## Cross-reference closure

Books lean on other books, and they say so in citations. After the primary
selection, the planner pulls in up to three books the selected books keep
citing, each with its counts as the reason: for a zoning question, Title
40A comes in because "Title 40 cites it 183 times".

Two guards. Closure is ranked by mentions damped for hubs — divided by the
square root of how much the whole state cites that book — because Title 52
is cited 3,692 times across the atlas and raw counts would drag its 1.49M
estimated tokens into almost every plan. And closure may only fill spare
room in the shards already needed. It never creates another read. A
strongly cited book that does not fit stays visible as a tripwire.

## Tripwires

Every unselected book the scan found hits in is counted, and the eight
strongest are listed with their hit counts. This is the part that keeps
selection honest: what was not read, and how loudly it was knocking.

In the designed system tripwires are also a trigger, not just a report. If
a read comes back thin, or a verified quote cites a book that was not read,
or a tripwire was nearly as strong as a selected book, the next read is
already specified: those whole books, plus the anchor. Selection mistakes
should cost one more read, not a wrong answer presented as complete.

## Where Snap belongs, and where it does not

Deterministic signals know words. They do not know that a question about a
town charging for parking is also a question about municipal authority, or
that a book scoring well on "office" and "term" is about state officers
and not the town's. That is judgment, and it is the one step worth a model.

Designed, not built: [SubQ Snap](https://subq.ai) reads atlas cards — per
book, its name, size, deterministic score and why strings, strongest
heading terms, citation edges, plus the tripwire list — and argues about
the shelf. It may propose adding a book the headings missed and dropping a
book that only matched vocabulary, each with a reason that goes in the
receipt. It sees the index, never the law itself, so it cannot answer the
question by accident.

The fences around it:

- Snap proposes books. It is **never the truth gate**: quotes are verified
  by code against source text, and a finding with no exact quote does not
  exist, whoever proposed the book it came from.
- It cannot remove a book forced by an exact citation, and it cannot
  select part of a book.
- Its additions and removals are recorded as its own, next to the
  deterministic plan, so a reader can see what judgment changed.
- If Snap is unavailable or disagrees with itself, the deterministic plan
  stands. The preview is that plan, which is why building it first was the
  right order.

## Shards, merge, and the exact gate

Whole books, first fit in the order they were chosen, so the most relevant
books share a read. Default shard budget **3,200,000 estimated tokens**,
set in `planner.js` alone — the page passes no budget of its own. Why not
more: estimates use Butler's measured 4.55 characters per token, and the
live core is about 3.07M at that ratio but 3.49M at a pessimistic 4. A
3.2M estimated shard is about 3.64M at that pessimistic ratio, still
leaving room in a 4M-token context for instructions, the question and the
answer; 3.4M estimated would be about 3.87M before any of those. Safe
beats full. Each shard is read with the same question and the same anchor
book.

Merging is where sharded systems usually start inventing, so the merge
handles only things that have already been checked:

1. Every proposed quote is matched exactly against the source text of the
   book it claims to come from. Unmatched quotes are dropped, and a
   finding left with no quote is dropped with them.
2. Verified findings dedupe on citation plus quote, so the anchor book
   appearing in every shard does not produce the same finding three times.
3. Cross-shard questions — does the book in shard two override the book in
   shard one? — get one reconciliation read containing the verified
   passages and the definitions that govern them, not the shards again.
   Its output passes the same exact gate.
4. Absence claims are forbidden unless coverage supports them. "No title
   we read says X" may be true. "New Jersey law does not say X" needs
   tier A, or a receipt showing every book with hits was read.

## The coverage receipt

Every plan, and in the designed system every answer, carries a partition
of all 70 books:

- **read** — selected plus closure, read whole;
- **scanned** — not read, but the heading and citation scan found hits in
  it (the tripwires show the strongest);
- **skipped** — no hits at all. Header-only Title 8A is always here.

Real plans from the preview, default budget:

| Question | Tier | Read whole | Est. tokens | Receipt |
|---|---|---|---|---|
| Can my town charge parking fees and put in parking meters? | selected | 40, 40A, 39 + closure 58, 48, 47 | 3,028,809 | 6 read / 53 scanned / 11 skipped |
| How do I get public records from my town, and what can they charge? | selected | 40, 40A, 48, 54, 47 + closure 54A, 13 | 3,123,472 | 7 / 56 / 7 |
| What does 47:1A-5 say about fees? | selected | 47, 22A | 57,523 | 2 / 50 / 18 |
| Zoning variance hearing | selected | 40, 4 + closure 40A, 13, 48 | 2,565,574 | 5 / 39 / 26 |
| Chief financial officer term of office | sharded | 40A, 52, 40, 18A, 30, 26 + closure 2C, 59, 47, in two shards of 3,156,070 and 3,157,545 | 6,313,615 | 9 / 50 / 11 |

Read the second row critically: a public-records question pulling in
Taxation is the deterministic preview being literal about "charge", and it
is exactly the kind of book the Snap step exists to argue with. The receipt
makes that visible instead of hiding it inside an answer.

## What the planner covers

- **Selection reads headings.** A concept that lives only in body text, or
  under a heading that uses different words, scores nothing in the heading
  pass. The parsed
  headings also miss some section headers outright (47:1A-5). Tripwires,
  closure, exact citations and the designed Snap step mitigate this. None
  of them eliminate it, and tier A exists because of it.
- **Vocabulary is hand-bridged.** The expansion list is short and
  documented, which also means it is incomplete. A question asked in words
  the statutes never use can fall back to the municipal core, labelled as
  a fallback.
- **The 65% cutoff is tuned by hand** on a handful of real questions, not
  measured against a labelled set of correct shelves. There is no such set
  yet; building one from the audits already run is the obvious next step,
  and until then no recall number should be claimed for selection.
- **Cross-references are the top eight edges per book**, outbound only, and
  a citation count is a signal of dependence, not of relevance to this
  question. Closure will sometimes bring in a book that turns out to be
  beside the point. It costs tokens, not correctness, because the exact
  gate is downstream.
- **Token numbers are estimates** from one measured ratio. A shard planned
  at 3.16M estimated tokens could bill differently, which is why the budget
  is 3.2M and not the context limit; a real runner must still re-plan on
  the measured count, not the estimate.
- **Sharding loses the single-context property.** Two books in different
  shards are never seen together by one read; the reconciliation pass sees
  their verified passages, which is less. Conflicts that only appear when
  both books are open at once are exactly what tier A catches and tier C
  can miss.
- **Cost and time are real.** A two-shard plan is two multi-million-token
  reads. The planner's job is to make that choice visible before anyone
  pays for it, which is why the preview plans and does not run.
- **Data rights bound the whole thing.** Official state bulk text is one
  thing; town codes at scale are another. No tier above changes that.

## Files

- `planner/build_atlas.py` — builds the atlas, with exactness gates that
  fail loudly rather than ship a quietly wrong index.
- `planner/planner.js` — the planner source. `site/planner.js` is a copy.
  `TownPlanner.plan(atlas, question, budgetTokens)` in the browser, and a
  Node export for tests.
- `planner/planner.test.js` — 18 tests, no network: exact atlas counts,
  contract shape, parking, records, citation forcing, fallback, sharding,
  an over-budget book left uncut, closure, tripwires, coverage partitioning
  all 70 books, the whole tier, determinism.
- `site/law-atlas.json` — 2,012,631 bytes, lazy-loadable.

Built on [SubQ](https://subq.ai) — Savant for reading whole books, Snap for
the judgment step this design reserves for it.
