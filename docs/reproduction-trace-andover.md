# One-town reproduction trace — Andover Township

End-to-end trace of a single audited town, from inputs to published finding.
Every number and quote below is copied from the committed run record
`data/results/andover-township.json` (not re-typed from memory).
Information only — not legal advice.

## 1. Inputs

- **State bundle** (`scripts/audit.py:state_bundle`): NJ Title 24 ch. 6I
  (medical + C.R.E.A.M. Act, title-24.txt lines 1655–4505) plus
  N.J.S.A. 2C:35-10a/b — 546,333 characters, ~136,583 tokens, extracted from
  the full collected NJ code (69 whole titles; 54,306 section citations counted in the files, not an official total).
- **Town code**: entire collected Andover Township municipal code,
  5,043,191 characters raw; exact-duplicate lines removed before the
  pass (1,152,703 characters deduplicated). Quote verification
  is against the **raw** text, not the deduplicated pass input.
- No retrieval, no keyword pre-filter: state law + whole town code go into
  one Savant pass, because the offending section may sit in a licensing,
  zoning, or fee chapter that never names the topic in a heading.

## 2. Savant audit pass (SubQ Savant 1.4)

- Prompt: `scripts/audit.py:PROMPT` — NJ framework (24:6I-45 powers and
  limits), conservative conflict definition ("a lawful ban on retail is NOT
  a conflict"), JSON-only output, verbatim-quote requirement, "if no
  conflicts, findings=[] — do not invent."
- Recorded usage: **359,049 prompt tokens**,
  25,102 completion tokens
  (24,068 reasoning).
- Output kept after quote verification: 2 findings
  (1 conflict, 1 tension), town stance, and a weirdest-ordinance pick.

## 3. Deterministic quote verification (no model)

`scripts/audit.py:verify`: each town quote must be a whitespace/case-
normalized substring of the raw town code, each state quote a normalized
substring of the state bundle (ellipsis-joined fragments must each match;
quotes under 25 normalized characters fail). Unverified findings are dropped
before scoring. Andover: both findings' town and state quotes verified
(`town_quote_verified` / `state_quote_verified` = true in the run record);
the weirdest-ordinance quote verified too. Wording is "normalized", not
byte-exact, deliberately.

## 4. Snap decision (SubQ Snap 1.3)

Top finding — §41-11, "Delivery into town conditioned on property-owner permission":
genuine-conflict noul **0.998**,
severity score 2.49 on trivial/minor/material/serious.
Second finding (tension, §41-5): noul 0.895.
Snap scores are triage, not proof — publication does not depend on them.

## 5. Independent verifier (second Savant pass, quotes only)

The verifier sees only the two passages — no explanation, no Snap score —
and must return confirmed/rejected/unclear. Only "confirmed" publishes.

> Town (§41-11): "Class 6 cannabis delivery services shall only be permitted to deliver cannabis and cannabis items to private property, and only with the express permission and authorization of the owner of the property."

> State (N.J.S.A. 24:6I-44(k)): "In no case may a municipality restrict the transportation or deliveries of cannabis items to consumers within that municipality by adoption of a municipal ordinance or any other measure, and any restriction to the contrary shall be deemed void and unenforceable."

Verdict: **confirmed** — "The state provision bars municipalities from restricting cannabis deliveries to consumers, yet §41-11 imposes delivery-location and property-owner-permission restrictions, so it conflicts with and exceeds the authority granted."

## 6. Published finding

**Delivery into town conditioned on property-owner permission** (§41-11 vs N.J.S.A. 24:6I-44(k)). The ordinance conditions deliveries by a Class 6 service on the property owner's express permission and limits them to private property, which restricts delivery into Andover. State law leaves delivery regulation to the Cannabis Regulatory Commission and expressly declares municipal delivery restrictions void. A township may bar a delivery service from locating its premises in town, but it cannot condition delivery to consumers there.
It appears in the site ledger and `demo_cache.json` with both quotes, the
Snap score, and the verifier reason, so a human can check it against the
cited sections. Human review can still demote or exclude a
verifier-confirmed finding (expired authorizations, definition-only
provisions); such records stay in `data/results/` with an editorial note
and are not counted.

## 7. Reproduce it

```bash
export SUBQ_API_KEY=...          # your own key; never committed
# collected corpus is not redistributed; point LAW_CORPUS at a local copy
# (state/ + towns/ or towns-aether/<slug>/code.txt); see README coverage
export LAW_CORPUS=../corpus/law
mv data/results/andover-township.json /tmp/   # pipeline is resumable: existing results are skipped
python3 scripts/audit.py --only andover-township
python3 scripts/build_site.py
```

Honest expectations: token counts should match closely (same inputs);
model wording, finding order, and Snap probabilities may vary run to run,
and a finding that fails quote verification or the quotes-only verifier on
a rerun will not publish. The deterministic parts — inputs, deduplication,
normalized-substring verification, publication gates — are exact.
