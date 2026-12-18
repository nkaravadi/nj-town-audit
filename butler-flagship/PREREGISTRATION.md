# Butler flagship — pre-registration (written before any run, Dec 15, 2026)

Local only. No Savant pass run. Nothing public. Information only, not legal
advice. Adapted from andover-flagship/PREREGISTRATION.md; differences below
are deliberate. Source check: docs/town-audit-flagship-source-check-2026-12-15.md

## Question
Does one unchunked Savant context holding the municipal-law core of NJ state
law + Butler Borough's whole current code book find quote-verified,
adversarially surviving non-cannabis conflicts/tensions that a ≤96K-token
BM25 retrieval baseline on the same task misses?

## Provenance the approver must see
Butler's code is a single PDF hosted by the borough
(butlerborough.com/documents/code book/butler borough code book.pdf, fetched
2026-12-12, 2026 officials, amendments into 2026). No eCode360/CivicPlus
terms were assented to; collector record says robots.txt was fetched and
honored per host (no per-host log retained); public search Dec 15 found no
site terms page — absence of a found page is not proof none exists. The 2015
codification was by General Code Publishers Corp.; ordinances are public law,
compilation/website terms are a separate question. **Cleaner than Andover,
not proven terms-clean.** The capped first 1.4M deduped chars were already
sent to SubQ in the cannabis pass; this run sends the whole 1,809,658,
including 409,658 chars never sent before. Publication stays quote-only.

## Bundle (same titles as Andover primary; Title 33 out, Title 24 in)
| Variant | Prompt chars (measured) | Tokens est. likely 4.67 / worst 4.20 / ÷4 |
|---|---:|---:|
| **primary** 40+40A+2C+39+24+47+10+constitution+55+20+35+21 | 15,607,249 | 3,342,023 / 3,716,012 / 3,901,812 |
| core (only retry; drop 55/20/35/21) | 15,255,679 | 3,266,741 / 3,632,305 / 3,813,920 |

State 13,792,990 chars, official NJ Legislature bulk text through P.L.2026
c.90. Butler raw 1,897,642 chars, deduped 1,809,658, not truncated (global
line-dedupe, disclosed). Manifests: manifest-*.json. Scope wording:
"municipal-law core, Title 33 excluded by design," never "all municipal law."

## Control — weak, and treated as weak
No known conflict. Published tensions: §143-128C (adversarially defeated —
NOT a control), §68-5A (under-21 presence), §68-8 (delivery-license ban).
Prompt is section-blind (no section numbers/quotes; topic 8 only). Control
hit = a quote-verified finding on §68-5A or §68-8's provision. A miss kills
absence/thoroughness claims, not independently surviving findings.

## Topics, bars, gates
Identical to Andover packet: 8 topics (permits, fees/taxes, parking/traffic,
zoning, records/rights, property, penalties, state-preempted licensing),
conflict only on an express state prohibition/cap/maximum/preemption/
voidness/exclusive-authority line crossed on the face of the town text, max
12 findings, exact 25–60-word quotes, no ellipsis, strongest counterargument
and checked_no_conflict required. Cannabis only in Method, never hero/
headline/X/video opening. Gates in order: verify_quotes.py (self-test PASS
Dec 15) → passages-only verifier → adversarial defeat-first re-check → Snap
→ human editorial review. Missing layers stated wherever findings appear:
county 0, NJAC/case law/bills missing, dedupe limitation, 63/564, 13 capped
in the cannabis pass (Butler was one; this pass is uncapped), Edison partial.

## Falsification / kill criteria (binding)
- **Control missed:** no absence claim, no scale-as-thoroughness headline;
  report the miss in Method if anything ships. Survivors may still publish.
- **No non-cannabis survivor** after gates: no conflict headline; at most a
  measured negative/scale receipt in Method.
- **Baseline recalls every survivor:** long-context necessity claim killed;
  say so. Baseline ground truth = controls + survivors, disclosed post-hoc.
- **Fails/truncates/context-errors twice:** stop. One retry only, primary →
  core, never ad-hoc trimming.
- **Quote failure rate >50%:** publish the rate; survivors still need gates.
- Expected yield: 0–3 clean non-cannabis conflicts, several tensions.

## Never claimed
Estimated tokens as actual; "entire NJ law"; terms-clean data; "complete
current code" without "collected Dec 12, 2026, deduplicated"; 564 audited;
legal advice; live 3.3M town audits for judges/public.
