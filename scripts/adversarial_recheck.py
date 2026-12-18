#!/usr/bin/env python3
"""Adversarial second-lens re-check of published conflicts, one per run.

Usage: adversarial_recheck.py <index>   (0-based, in data/results order)
Quotes only: no original explanation, Snap score, or verifier verdict is
shown. The model is instructed to try to defeat the conflict first.
Resumable: results append to data/adversarial_recheck.json.
"""
import json, os, re, sys
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP))
from subq_client import savant_chat

published = []
for p in sorted((APP / "data/results").glob("*.json")):
    r = json.loads(p.read_text())
    for f in r.get("findings", []):
        if (f.get("kind") == "conflict" and not f.get("excluded")
                and f.get("town_quote_verified") and f.get("state_quote_verified")
                and (f.get("verifier") or {}).get("verdict") == "confirmed"):
            published.append((r, f))

out_path = APP / "data/adversarial_recheck.json"
done = json.loads(out_path.read_text()) if out_path.exists() else []
if len(sys.argv) < 2 or sys.argv[1] == "--list":
    print(len(published), "published conflicts;", len(done), "rechecked")
    for i, (r, f) in enumerate(published):
        print(i, r["slug"], f["title"])
    raise SystemExit

i = int(sys.argv[1]); r, f = published[i]
key = r["slug"] + "::" + f["title"]
if any(d["key"] == key for d in done):
    print("skip", key); raise SystemExit
prompt = (
    "You are an adversarial legal-text reviewer. A municipal passage and a New Jersey "
    "state passage follow. Your job is to try to DEFEAT any claim that the municipal "
    "provision conflicts with or exceeds the state provision: look first for an authorized "
    "reading, a narrower scope, a distinction between operating a business in town and "
    "delivery into town, a condition that may never occur, or missing context in the two "
    "passages alone. Only say it survives if the passages themselves still show a genuine "
    "conflict or excess of authority after that attempt. Do not assume facts not in the "
    "passages. Answer JSON only: {\"verdict\":\"survives|conditional|defeated|unclear\","
    "\"strongest_counterargument\":\"one sentence\",\"reason\":\"one sentence\"}\n\n"
    f"MUNICIPAL ({r['town']}, {f.get('town_citation')}): \"{f['town_quote']}\"\n\n"
    f"STATE ({f.get('state_citation')}): \"{f['state_quote']}\"")
content, usage = savant_chat(prompt)
m = re.search(r"\{.*\}", content, re.S)
v = json.loads(m.group(0)) if m else {"verdict": "unclear", "reason": "unparseable response"}
done.append({"key": key, "slug": r["slug"], "town": r["town"], "title": f["title"],
             "town_citation": f.get("town_citation"), "state_citation": f.get("state_citation"),
             "borderline_labelled": bool(f.get("caveat")), **v, "usage": usage})
out_path.write_text(json.dumps(done, indent=1))
print(i, key, v.get("verdict"), usage)
