#!/usr/bin/env python3
"""Deterministic quote verifier for the Butler flagship. No API, no network.

Adapted from scripts/audit.py verify()/norm(), tightened in three ways,
disclosed in PREREGISTRATION.md:
  1. Ellipsis-joined fragments are REJECTED (audit.py accepted them).
  2. The state quote must match one named included title file, and the
     matching file is recorded (audit.py checked one merged bundle).
  3. Both a case-sensitive whitespace-collapsed check and the original
     lowercase normalized check are reported; publication requires the
     normalized check, and any case-sensitive failure is shown, not hidden.

Usage: verify_quotes.py findings.json [--variant primary] [--out verified.json]
Input: {"findings":[{town_quote,state_quote,...}]} or a bare list.
Self-test: verify_quotes.py --self-test   (known control + deliberate fakes)
"""
import argparse, json, re, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_prompt import CORPUS, TOWN_PATH, VARIANTS, state_path


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.lower()).strip(" .\"'")


def ws(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def check(quote: str, sources: dict) -> dict:
    if not quote or len(norm(quote)) < 25:
        return {"verified": False, "reason": "missing or <25 normalized chars"}
    if "..." in quote or "…" in quote:
        return {"verified": False, "reason": "ellipsis rejected (flagship rule)"}
    for name, text in sources.items():
        if norm(quote) in norm(text):
            return {"verified": True, "source": name,
                    "case_sensitive_ws_match": ws(quote) in ws(text)}
    return {"verified": False, "reason": "not a normalized substring of any source"}


def verify(findings, variant="primary"):
    town = {"butler-borough/code.txt (raw)": TOWN_PATH.read_text(errors="replace")}
    state = {state_path(n).name: state_path(n).read_text(errors="replace")
             for n in VARIANTS[variant]}
    out = []
    for f in findings:
        f = dict(f)
        f["town_quote_check"] = check(f.get("town_quote", ""), town)
        f["state_quote_check"] = check(f.get("state_quote", ""), state)
        f["both_quotes_verified"] = (f["town_quote_check"]["verified"]
                                     and f["state_quote_check"]["verified"])
        out.append(f)
    return out


CONTROL = {  # known tension pair, site/corpus.json butler-borough
    "title": "self-test known tension",
    "town_quote": "The class of cannabis license permitted in the Borough shall be for a Cannabis Retail Establishments and Medical Cannabis Dispensaries. No license for any other class of Cannabis establishment, including cannabis cultivators, manufactures, distributors, wholesalers, testing facilities, or delivery services, shall be available.",
    "state_quote": "In no case may a municipality restrict transfers or deliveries of medical cannabis within that municipality by adoption of municipal ordinance or any other measure, and any restriction to the contrary shall be deemed void and unenforceable.",
}
FAKES = [
    {"title": "fabricated", "town_quote": "No resident shall park a vehicle on any street in the Borough at any time whatsoever under any circumstances.",
     "state_quote": "No municipality may ever regulate parking on any public street within its borders for any reason."},
    {"title": "ellipsis-stitched", "town_quote": CONTROL["town_quote"][:60] + " ... " + CONTROL["town_quote"][-60:],
     "state_quote": CONTROL["state_quote"]},
]

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("findings", nargs="?")
    ap.add_argument("--variant", default="primary", choices=list(VARIANTS))
    ap.add_argument("--out")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        r = verify([CONTROL, *FAKES], a.variant)
        for f in r:
            print(f["title"], "both=", f["both_quotes_verified"],
                  f["town_quote_check"], f["state_quote_check"])
        ok = r[0]["both_quotes_verified"] and not any(f["both_quotes_verified"] for f in r[1:])
        print("SELF-TEST", "PASS" if ok else "FAIL")
        raise SystemExit(0 if ok else 1)
    data = json.loads(Path(a.findings).read_text())
    findings = data["findings"] if isinstance(data, dict) else data
    r = verify(findings, a.variant)
    print(f"{sum(f['both_quotes_verified'] for f in r)}/{len(r)} findings both-quotes verified")
    for f in r:
        print(" ", f["both_quotes_verified"], f.get("title"),
              f["state_quote_check"].get("source", f["state_quote_check"].get("reason")))
    if a.out:
        Path(a.out).write_text(json.dumps(r, indent=1))
