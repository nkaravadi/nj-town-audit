#!/usr/bin/env python3
"""Butler flagship prompt builder — DRY RUN ONLY.

This file contains no API client, no network code, and never writes the
assembled prompt to disk (the town code must not be duplicated into this
repo). The CLI prints / writes a hash manifest only. An approved runner
may import build_prompt() and hold the string in memory; see RUNBOOK.md.

Variants: primary = same titles as Andover primary (Title 33 excluded); core = primary minus 55/20/35/21, the only pre-registered retry.
"""
import argparse, hashlib, json, os
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Collected corpus, not redistributed in this repo; point LAW_CORPUS at it
# (default: corpus/law beside the repo). Manifest paths are recorded
# relative to $LAW_CORPUS, never as machine-local absolute paths.
CORPUS = Path(os.environ.get("LAW_CORPUS", HERE.parents[1] / "corpus" / "law"))
TOWN_PATH = CORPUS / "towns/butler-borough/code.txt"

VARIANTS = {
    "primary": ["40", "40A", "2C", "39", "24", "47", "10",
                "constitution", "55", "20", "35", "21"],
    "core": ["40", "40A", "2C", "39", "24", "47", "10", "constitution"],
}

# Measured on prior large law passes (town-audit-full-state-data-2026-12-15):
# 4.20-5.34 chars/token, median 4.69; planning ratios below.
RATIOS = {"likely_4.67": 4.67, "worst_4.20": 4.20, "chars_div_4": 4.0}

INSTRUCTIONS = """You are auditing one New Jersey municipality's code against the municipal-law core of New Jersey state law. Below, in full and unchunked, are whole NJ statute titles (official NJ Legislature bulk text, through P.L.2026 c.90) and the whole collected municipal code of Butler Borough (deduplicated lines, not truncated). No county code, no NJAC regulations, no case law, and no bills or guidance are included; do not rely on any law not in the texts below.

Scope, in priority order:
1. Permits, licences and approvals: local conditions, timelines or denials that state law expressly preempts, caps, or makes void.
2. Fees, taxes and charges: local amounts or levies above an express state cap, or levies state law does not authorize a municipality to impose.
3. Parking, traffic and roads: local rules beyond the authority state motor-vehicle and municipal law grants, or contradicting an express state rule.
4. Zoning, land use and development: local provisions contradicting express state procedure, notice, approval, or protected-use lines.
5. Public records, open government and civil rights: local access, fee, or procedure rules narrower than an express state floor.
6. Property maintenance, housing and code enforcement: penalties, liens, inspections or remedies beyond express state authority.
7. Criminal / quasi-criminal ordinance penalties: fines or imprisonment above express state maxima for municipal ordinances.
8. State-preempted local licensing and delivery restrictions in any chapter of the included titles, including any provision state law expressly declares void or unenforceable.

Classification discipline (binding):
- "conflict" ONLY where the state passage itself contains an express prohibition, cap, maximum, preemption, voidness/nullity clause, or exclusive state authority, and the town passage on its face crosses it. Enabling state law plus a stricter town rule is NOT a conflict.
- "tension" where the two passages are arguably incompatible or ambiguous but an authorized reading may exist.
- Municipal law is mostly enabling. Expect few conflicts. An empty or short list is an acceptable, publishable result; do not invent, stretch, or pad.
- At most 12 findings total, strongest first. One finding per town provision.
- Do not report alcohol-licensing findings: Title 33 is not in this context in the primary bundle, so you have no state text to judge them against. If Title 33 IS present below, report such a finding only if it meets the conflict bar above, and rank it last.
- Quotes: EXACT verbatim, copied character-for-character from the texts below, 25-60 words each, no ellipsis, no paraphrase, no stitched fragments. A finding whose quotes are not exact substrings will be discarded deterministically.
- enactment_date: only if the town text itself states it, else null. Do not guess dates, supplement currency, or facts about the town.

Return ONLY JSON:
{"town":"Butler Borough","findings":[{"kind":"conflict|tension","topic":"permits|fees_taxes|parking_traffic|zoning|records_rights|property|penalties|preempted_licensing","title":"short","town_citation":"section as cited in code","town_quote":"EXACT verbatim quote, 25-60 words","state_citation":"N.J.S.A. cite","state_quote":"EXACT verbatim quote, 25-60 words","state_line_type":"prohibition|cap|maximum|preemption|voidness|exclusive_authority|floor|other","explanation":"2-3 sentences, plain English","strongest_counterargument":"one sentence: the best authorized reading","enactment_date":"string or null"}],
"checked_no_conflict":[{"topic":"...","note":"one sentence on what you checked and found authorized"}]}
Information only, not legal advice. If nothing meets the bar, findings=[] and say what you checked.
"""


def dedupe(text: str) -> str:
    """Same global line-dedupe as scripts/audit.py (disclosed limitation)."""
    seen, out = set(), []
    for ln in text.splitlines():
        s = ln.strip()
        if len(s) < 3 or s in seen:
            continue
        seen.add(s); out.append(ln)
    return "\n".join(out)


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def state_path(name: str) -> Path:
    return CORPUS / "state" / ("constitution.txt" if name == "constitution"
                               else f"title-{name}.txt")


def load(variant: str):
    parts, entries = [], []
    for name in VARIANTS[variant]:
        p = state_path(name)
        raw = p.read_bytes()
        text = raw.decode(errors="replace")
        label = "NJ CONSTITUTION" if name == "constitution" else f"N.J.S.A. TITLE {name}"
        block = f"\n\n===== {label} (whole title, official bulk text) =====\n{text}"
        parts.append(block)
        entries.append({"name": name, "path": f"$LAW_CORPUS/{p.relative_to(CORPUS)}", "bytes": len(raw),
                        "chars": len(text), "sha256": sha(raw),
                        "block_chars_with_header": len(block)})
    town_raw = TOWN_PATH.read_bytes()
    town_text = town_raw.decode(errors="replace")
    town = dedupe(town_text)
    town_block = ("\n\n===== MUNICIPAL CODE: Butler Borough "
                  "(whole collected code, deduplicated, not truncated) =====\n" + town)
    prompt = INSTRUCTIONS + "".join(parts) + town_block
    manifest = {
        "variant": variant,
        "state_titles": entries,
        "state_chars": sum(e["chars"] for e in entries),
        "town": {"path": f"$LAW_CORPUS/{TOWN_PATH.relative_to(CORPUS)}", "raw_bytes": len(town_raw),
                 "raw_chars": len(town_text), "deduped_chars": len(town),
                 "truncated": False, "raw_sha256": sha(town_raw),
                 "deduped_sha256": sha(town.encode())},
        "instructions_chars": len(INSTRUCTIONS),
        "corpus_chars_state_plus_town": sum(e["chars"] for e in entries) + len(town),
        "prompt_chars_total": len(prompt),
        "prompt_sha256": sha(prompt.encode()),
        "token_estimates_prompt_total": {k: round(len(prompt) / r)
                                         for k, r in RATIOS.items()},
        "note": "Estimates only. The only publishable token number is usage "
                "returned by an approved run. Prompt never written to disk.",
    }
    return prompt, manifest


def build_prompt(variant: str = "primary"):
    """In-memory only. Caller must already hold explicit run approval."""
    return load(variant)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--variant", default="primary",
                    choices=[*VARIANTS, "all"])
    ap.add_argument("--write-manifest", action="store_true",
                    help="write manifest-<variant>.json beside this script")
    a = ap.parse_args()
    for v in (list(VARIANTS) if a.variant == "all" else [a.variant]):
        _, m = load(v)  # prompt string discarded; dry run
        e = m["token_estimates_prompt_total"]
        print(f"{v:10s} titles={len(m['state_titles'])} "
              f"state={m['state_chars']:,} town_deduped={m['town']['deduped_chars']:,} "
              f"corpus={m['corpus_chars_state_plus_town']:,} "
              f"prompt={m['prompt_chars_total']:,} chars | "
              f"likely={e['likely_4.67']:,} worst={e['worst_4.20']:,} "
              f"/4={e['chars_div_4']:,} tokens (est) | "
              f"prompt_sha256={m['prompt_sha256'][:16]}")
        if a.write_manifest:
            out = HERE / f"manifest-{v}.json"
            out.write_text(json.dumps(m, indent=1))
            print("  wrote", out.name)
    print("DRY RUN: no API call, no prompt written to disk.")
