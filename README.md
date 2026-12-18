# The Town Audit §

![A town hall book saying one year faces the New Jersey capitol book saying four years, with Stamper the section-sign referee](site/og.png)

**Your town says one thing. New Jersey says another. We read both books in [SubQ Savant](https://subq.ai).**

| Butler, whole book | Wider audit — towns covered | Wider audit — findings |
|---|---|---|
| **3,427,440** tokens, one read | **63 / 564** towns | **11 + 49** conflicts + tensions |

**[See the fight](https://amibreakingthelaw.com/#fight) · [Ask the law](https://amibreakingthelaw.com/#ask) · [Check your town](https://amibreakingthelaw.com/#town) · [Weird laws](https://amibreakingthelaw.com/#weird) · [How it works](https://amibreakingthelaw.com/#how)**

## One CFO. Two terms.

```mermaid
flowchart LR
    A["Butler § 20-4<br/>CFO regular term: 1 year"] --> C{"The texts conflict"}
    B["N.J.S.A. 40A:9-140.10<br/>CFO term: 4 years"] --> C
```

- Butler's whole collected book + 11 whole state titles + the constitution, in **one 3,427,440-token [SubQ Savant](https://subq.ai) context**. That is the read; nothing was picked, cut or ranked first.
- **10 proposals became 3:** 2 text conflicts + 1 low-speed-vehicle tension, after deterministic exact-substring quote verification, a passages-only re-check, an adversarial critic pass and [SubQ Snap](https://subq.ai) support scoring.
- A keyword-search retrieval baseline (82,576 tokens) found the road ban; it recalled **1 of 3** findings and **0 of 4** CFO passages. It never saw the CFO.
- "Conflict" means **the texts conflict** — the two passages cannot both be followed as written. It is not a court ruling, and this project gives information, not legal advice.
- The temporary vacancy appointment is a separate provision, capped at two years. Butler read 11 of the 69 collected titles, and its findings are never folded into the wider-audit numbers below.

## 63 towns. 60 findings.

- 63 of 564 towns, each read against its governing state law: **11 conflicts + 49 tensions; 120/120 quotes re-verified.**
- On the site: search all 564, open every audited town's quote pairs, play real-law-or-made-up, replay the Butler run in five steps.
- A step-by-step reproduction trace of one town's audit: [docs/reproduction-trace-andover.md](docs/reproduction-trace-andover.md).

## Ask the law, live

```mermaid
flowchart LR
    Q["Your question"] --> W["Queued job: Cloudflare Worker<br/>code-gated<br/>saved, survives a reload"]
    W --> S["SubQ Savant reads, one context<br/>11 whole titles + constitution<br/>+ checked 63-town evidence<br/>question goes in last"]
    S --> V{"Deterministic verification<br/>exact-substring, by code"}
    V -- "verified" --> P["SubQ Snap scores<br/>the verified quotes only"]
    V -- "not in the text" --> X["Dropped and counted"]
    P --> R["Answer + receipt<br/>actual tokens, quotes<br/>verified and dropped"]
```

- The 11 titles: 40 and 40A Municipalities & Counties, 39 Traffic, 2C Criminal Justice, 24 Food & Drugs, 47 Public Records, 10 Civil Rights, 55 Public Housing, 20 Eminent Domain, 35 Legal Advertisements, 21 Explosives & Fireworks.
- Nothing in those 11 titles is picked, cut or ranked first; the town side is the checked evidence only.
- Live-question receipt: **3,097,204 actual prompt tokens** (count varies slightly with the question); **8 quotes verified, 0 dropped** (N.J.S.A. 39:4-8, 40:48-2.49, 40:48-2.50, 40:48C-6, 40:49-5, 47:1A-1, 47:1A-6, 47:1A-11); answer survived a reload mid-wait.
- The titles hold 8,837 section citations (counted at line-starts) plus the constitution's 11 articles; official text through P.L.2026 c.90. Town evidence in the read: 60 findings, summaries, 52 odd ordinances.
- Snap's score judges how well a quote supports the answer: not a truth score, never the gate. If Snap is unavailable, the answer appears without a score. One question at a time.

## How the audit works

```mermaid
flowchart LR
    A["The shelf: whole official books<br/>69 NJ titles + constitution<br/>63 of 564 town codes"] --> B["Audit read: SubQ Savant<br/>state titles + one town's whole book<br/>together in one context"]
    B --> C{"Deterministic verification<br/>exact-substring, by code against the source"}
    C -- "match" --> D["Adversarial critic + Snap<br/>conflict vs tension<br/>+ counterargument"]
    C -- "no match" --> E["Dropped and counted<br/>never evidence"]
    D --> F["Findings — human-in-the-loop gate<br/>11 conflicts + 49 tensions<br/>120/120 quotes re-verified"]
```

- Deterministic code collects and verifies; **[Savant](https://subq.ai)** proposes; **[Snap](https://subq.ai)** scores support. The quotes are the evidence; Snap's score is judgment, not the gate, and publication passes a human-in-the-loop gate.

## Method and what the audit covers

- Wider-audit topic: state-regulated cannabis, chosen because New Jersey law contains express preemption language that makes municipal limits measurable. All 60 wider-audit findings are from that topic; Butler was audited separately across several topics.
- Two pre-registered control provisions were not surfaced by the proposer pass; the coverage receipt records the miss, and the findings are exactly those that passed every gate.
- One set-aside Butler quote matched only when capitalization and spacing were ignored.
- 13 large town codes capped in the wider audit; Edison partial; two codes land-use only.
- No case law, NJAC, uncodified ordinances or attorney review.
- Live questions read the 11-title core, not all 69 titles, not full town books.

Full receipts, definitions and counterarguments: [How it works](https://amibreakingthelaw.com/#how)

## Scaling beyond one read — design only

- Fits? Read it whole. That is live today.
- The site's **"Plan a whole-state question"** preview drafts a reading list for all 69 titles and the constitution (about 17.8M tokens, estimated), with a reason for every book. **The preview only drafts the list; live questions still read the 11-title core.**
- The full design — how whole books would be chosen, cross-references followed, and left-out books checked and named — is in [planner/DESIGN.md](planner/DESIGN.md). It is a design and a preview, not a shipped audit path.

Built with [Subquadratic's SubQ Savant and Snap](https://subq.ai) for [Contextmaxxing](https://subq.ai/contextmax). Information, not legal advice.

**The Town Audit § — your town says one thing. New Jersey says another.**

## On the shelf today

| What | Count |
|---|---|
| NJ statute titles collected, whole | 69 + constitution, through P.L.2026 c.90 |
| Different section citations in those files | 54,306 (54,343 line-starts; a count of these files, not an official total) |
| Titles carrying law | 68 (Title 8A is a header with no sections) |
| Town codes | 63 of 564 (13 read in part, Edison partial, 2 land-use only) |
| Butler's one read | 11 titles + constitution + Butler's whole book: 3,427,440 tokens, measured |
| Live questions | Same 11 titles + constitution + checked 63-town evidence: 3,097,204 actual prompt tokens per live question (count varies slightly with the question) |

- A live question's shelf ends at that core; the other 58 titles, NJAC regulations, court cases, county codes and full town books sit outside it.
- The town side of a live question is the checked evidence only.
- Backup if the domain is down: https://am-i-breaking-the-law.naga-srinivas.workers.dev/
- The site is a built artifact; the pipeline and receipts are in this repo, but the collected town corpus is not redistributed, so a fresh clone cannot rerun the audits end to end.

- MIT ([LICENSE](LICENSE)) · [SUPPORT](SUPPORT.md) · Questions and bugs: [GitHub issues](https://github.com/nkaravadi/nj-town-audit/issues). An independent [Contextmaxxing](https://subq.ai/contextmax) project built around [Subquadratic](https://subq.ai); references to SubQ do not imply endorsement.
