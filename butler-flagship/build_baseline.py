#!/usr/bin/env python3
"""<=96K-token BM25 retrieval baseline builder — DRY RUN ONLY, no API.

Same Butler task, same topics, same output schema as build_prompt.py;
the only change is context: BM25-retrieved excerpts instead of whole
titles + whole town code. Generous to the baseline by design:
  - retrieval is run separately over town and state for every topic, so
    state mass cannot crowd out the town code (or vice versa);
  - equal character budget per topic, half town / half state;
  - queries are the pre-registered topic terms below, written before any
    flagship run and containing no section number or known quote.
Cap: total prompt <= 384,000 chars = 96,000 tokens at the conservative
chars/4; at measured law ratios (4.20-4.67) that is ~82K-91K actual.
The publishable number is usage from an approved run, never this estimate.
Prompt is never written to disk (it contains town-code excerpts).
"""
import argparse, hashlib, json, math, re, sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_prompt import INSTRUCTIONS, TOWN_PATH, VARIANTS, dedupe, state_path

CAP_CHARS = 384_000
CHUNK = 1_800
QUERIES = {
    "permits": "permit license approval application conditions municipality shall not preempt void",
    "fees_taxes": "fee tax charge maximum shall not exceed cap gross receipts municipality",
    "parking_traffic": "parking traffic speed limit street vehicle ordinance authority shall not",
    "zoning": "zoning land use development approval notice protected use municipality shall",
    "records_rights": "public records access fee copies open public meetings civil rights shall",
    "property": "property maintenance housing inspection lien enforcement remedy municipality penalty",
    "penalties": "fine imprisonment penalty maximum municipal ordinance violation shall not exceed",
    "preempted_licensing": "delivery licensing restrict municipality void unenforceable exclusive authority preempt",
}
HEAD = ("You are auditing one New Jersey municipality's code against New Jersey "
        "state law. Below are BM25-retrieved EXCERPTS (not whole titles, not the "
        "whole code) from the NJ statute titles and the Butler Borough code, "
        "capped at 96,000 tokens. Judge only from the excerpts below; if the "
        "governing passage is not present, say so rather than guessing.\n\n")
BASE_INSTRUCTIONS = HEAD + INSTRUCTIONS[INSTRUCTIONS.index("Scope, in priority order:"):]


def chunks(text, label):
    out, buf = [], ""
    for ln in text.splitlines():
        if len(buf) + len(ln) + 1 > CHUNK and buf:
            out.append((label, buf)); buf = ""
        buf += ln + "\n"
    if buf.strip():
        out.append((label, buf))
    return out


def bm25_rank(docs, query):
    toks = [re.findall(r"[a-z0-9]+", d[1].lower()) for d in docs]
    df = Counter(t for ts in toks for t in set(ts))
    n, avg = len(docs), sum(len(t) for t in toks) / max(len(docs), 1)
    q = re.findall(r"[a-z0-9]+", query.lower())
    scores = []
    for i, ts in enumerate(toks):
        c, s = Counter(ts), 0.0
        for t in q:
            if t in c:
                idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
                s += idf * c[t] * 2.2 / (c[t] + 1.2 * (0.25 + 0.75 * len(ts) / avg))
        scores.append((s, i))
    return [i for s, i in sorted(scores, reverse=True) if s > 0]


def build(variant="primary"):
    town_docs = chunks(dedupe(TOWN_PATH.read_text(errors="replace")), "butler-borough")
    state_docs = []
    for name in VARIANTS[variant]:
        state_docs += chunks(state_path(name).read_text(errors="replace"),
                             state_path(name).name)
    budget = CAP_CHARS - len(BASE_INSTRUCTIONS) - 12_000  # excerpt headers
    per_topic = budget // len(QUERIES)
    seen, blocks, report = set(), [], {}
    for topic, q in QUERIES.items():
        got = {"town_chars": 0, "state_chars": 0, "town_chunks": 0, "state_chunks": 0}
        for side, docs in (("town", town_docs), ("state", state_docs)):
            used = 0
            for i in bm25_rank(docs, q):
                label, text = docs[i]
                key = (label, hashlib.sha256(text.encode()).hexdigest())
                if key in seen or used + len(text) > per_topic // 2:
                    continue
                seen.add(key); used += len(text)
                blocks.append(f"\n\n--- excerpt [{topic}/{side}] {label} ---\n{text}")
                got[f"{side}_chunks"] += 1
            got[f"{side}_chars"] = used
        report[topic] = got
    prompt = BASE_INSTRUCTIONS + "".join(blocks)
    assert len(prompt) <= CAP_CHARS, len(prompt)
    return prompt, {"variant": variant, "cap_chars": CAP_CHARS,
                    "prompt_chars": len(prompt),
                    "tokens_est_chars_div_4": len(prompt) // 4,
                    "tokens_est_4.20": round(len(prompt) / 4.20),
                    "tokens_est_4.67": round(len(prompt) / 4.67),
                    "town_chunks_total": len(town_docs),
                    "state_chunks_total": len(state_docs),
                    "excerpt_chunks_used": len(blocks),
                    "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest(),
                    "per_topic": report, "queries": QUERIES}

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--variant", default="primary", choices=list(VARIANTS))
    ap.add_argument("--write-manifest", action="store_true")
    a = ap.parse_args()
    _, m = build(a.variant)
    print(json.dumps(m, indent=1))
    if a.write_manifest:
        p = Path(__file__).resolve().parent / f"baseline-manifest-{a.variant}.json"
        p.write_text(json.dumps(m, indent=1)); print("wrote", p.name)
    print("DRY RUN: no API call, no prompt written to disk.")
