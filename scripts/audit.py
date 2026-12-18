#!/usr/bin/env python3
"""NJ town-vs-state cannabis audit pipeline.

Per town: deduped full town code + NJ cannabis state law bundle in ONE
Savant pass -> structured findings -> quote substring verification ->
Snap scoring -> independent second-pass verifier (quotes only).
Serialized passes (concurrency limit). Resumable: skips towns with results.
"""
import json, os, re, sys, time
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP))
from subq_client import savant_chat, snap_decide

# Collected corpus, not redistributed in this repo; point LAW_CORPUS at it
# (default: corpus/law beside the repo).
CORPUS = Path(os.environ.get("LAW_CORPUS", APP.parent / "corpus" / "law"))
OUT = APP / "data" / "results"
OUT.mkdir(parents=True, exist_ok=True)

def state_bundle() -> str:
    lines = (CORPUS / "state/title-24.txt").read_text(errors="replace").splitlines()
    # Chapter 6I: lines 1655..~4505 (1-indexed) = medical + C.R.E.A.M. Act
    bundle = "\n".join(lines[1654:4505])
    t2c = (CORPUS / "state/title-2C.txt").read_text(errors="replace")
    for sec in ("2C:35-10a", "2C:35-10b"):
        i = t2c.find("\n" + sec)
        if i > 0:
            bundle += "\n\n" + t2c[i:i+6000]
    return bundle

STATE = state_bundle()
print(f"state bundle {len(STATE)} chars ~{len(STATE)//4} tokens", flush=True)

def dedupe(text: str) -> str:
    seen, out = set(), []
    for ln in text.splitlines():
        s = ln.strip()
        if len(s) < 3:
            continue
        if s in seen:
            continue
        seen.add(s); out.append(ln)
    return "\n".join(out)

def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.lower()).strip(" .\"'")

def verify(quote: str, source_norm: str) -> bool:
    q = norm(quote)
    if len(q) < 25:
        return False
    if q in source_norm:
        return True
    # ellipsis-joined fragments
    parts = [norm(p) for p in re.split(r"\.\.\.|…", quote) if len(norm(p)) > 20]
    return bool(parts) and all(p in source_norm for p in parts)

PROMPT = """You are auditing one New Jersey municipality's code against New Jersey state cannabis law. You have BOTH texts in full below: the state law bundle (Title 24 ch. 6I + 2C:35-10a/b) and the ENTIRE municipal code of {town} (deduplicated).

NJ framework you must apply precisely: N.J.S.A. 24:6I-45 lets a municipality (a) regulate number/location/manner/times of cannabis establishments and distributors (delivery-service times are state-only), and (b) prohibit classes of establishment/distributor/delivery service — but NOT the delivery of cannabis items into town. Pre-2021 prohibitions are null and void. Personal possession/use by adults 21+ is lawful under 2C:35-10a. Municipal transfer tax is capped (see state text). Medical cannabis has separate protections.

Find, with evidence:
1. CONFLICTS: town provisions that appear to exceed or contradict state authority (e.g. banning delivery into town, penalizing lawful personal possession/use, regulating delivery times, tax above cap, pre-2021 ban never re-enacted, blocking medical dispensaries state law protects). Be conservative: a lawful ban on retail is NOT a conflict.
2. TENSIONS: provisions arguably in tension / ambiguous vs state law.
3. WEIRDEST: the single most unusual enforceable ordinance in the whole code (any topic), with quote.
4. STANCE: does the town ban/allow/limit cannabis businesses, tax rate if stated.

Return ONLY JSON:
{{"town":"{town}","stance":{{"summary":"one sentence","bans_retail":true/false/null,"tax_rate":"string or null"}},
"findings":[{{"kind":"conflict|tension","title":"short","town_citation":"section as cited in code","town_quote":"EXACT verbatim quote from town code, 25-60 words","state_citation":"N.J.S.A. cite","state_quote":"EXACT verbatim quote from state bundle, 25-60 words","explanation":"2-3 sentences, plain English"}}],
"weirdest":{{"title":"short","citation":"section","quote":"EXACT verbatim quote 25-60 words","why":"one sentence"}}}}
Quotes must be copied character-for-character from the texts below. If no conflicts, findings=[] — do not invent.

===== NJ STATE CANNABIS LAW =====
{state}

===== MUNICIPAL CODE: {town} =====
{code}
"""

def audit(slug: str, code_path: Path) -> dict:
    raw = code_path.read_text(errors="replace")
    code = dedupe(raw)[:1_400_000]
    town = slug.replace("-", " ").title()
    prompt = PROMPT.format(town=town, state=STATE, code=code)
    content, usage = savant_chat(prompt)
    m = re.search(r"\{.*\}", content, re.S)
    data = json.loads(m.group(0)) if m else {"findings": []}
    town_norm, state_norm = norm(raw), norm(STATE)
    kept = []
    for f in data.get("findings", []):
        f["town_quote_verified"] = verify(f.get("town_quote", ""), town_norm)
        f["state_quote_verified"] = verify(f.get("state_quote", ""), state_norm)
        if f["town_quote_verified"] and f["state_quote_verified"]:
            kept.append(f)
    data["findings"] = kept
    w = data.get("weirdest") or {}
    if w:
        w["quote_verified"] = verify(w.get("quote", ""), town_norm)
    data.update(slug=slug, town_chars=len(raw), town_chars_deduped=len(code),
                usage=usage)
    return data

def snap_and_verify(data: dict) -> dict:
    for f in data["findings"]:
        state = (f"Town ordinance ({data['town']}, {f.get('town_citation')}): \"{f['town_quote']}\"\n"
                 f"State law ({f.get('state_citation')}): \"{f['state_quote']}\"\nClaim: {f['explanation']}")
        try:
            r = snap_decide(state, {
                "genuine_conflict": {"type": "noul", "instructions": "Does the town provision genuinely conflict with or exceed the state law quoted?",
                                     "criteria": {"true": "genuine conflict/excess of authority", "false": "compatible or authorized"}},
                "severity": {"type": "score", "instructions": "How significant is this for a resident or business?",
                             "criteria": ["trivial", "minor", "material", "serious"]},
            })
            f["snap"] = r
        except Exception as e:
            f["snap_error"] = str(e)[:200]
        # independent second-pass verifier: quotes only, no explanation
        try:
            content, usage = savant_chat(
                "You are an independent verifier. Two legal passages follow. Does the municipal "
                "provision conflict with or exceed the authority granted by the state provision? "
                "Answer JSON only: {\"verdict\":\"confirmed|rejected|unclear\",\"reason\":\"one sentence\"}\n\n"
                f"MUNICIPAL ({f.get('town_citation')}): \"{f['town_quote']}\"\n\n"
                f"STATE ({f.get('state_citation')}): \"{f['state_quote']}\"")
            m = re.search(r"\{.*\}", content, re.S)
            f["verifier"] = json.loads(m.group(0)) if m else {"verdict": "unclear"}
        except Exception as e:
            f["verifier"] = {"verdict": "unclear", "error": str(e)[:200]}
    return data

def main():
    towns = {}
    for base in ("towns", "towns-aether"):
        for d in sorted((CORPUS / base).iterdir()):
            p = d / "code.txt"
            if p.exists() and p.stat().st_size > 20000:
                towns.setdefault(d.name, p)
    # cannabis-mentioning towns first, then the rest
    def mentions(p):
        return p.read_text(errors="replace").lower().count("cannabis")
    ordered = sorted(towns.items(), key=lambda kv: -mentions(kv[1]))
    print(f"{len(ordered)} towns available", flush=True)
    if len(sys.argv) > 2 and sys.argv[1] == "--only":
        ordered = [(k, v) for k, v in ordered if k == sys.argv[2]]
        if not ordered:
            print("no collected town code for", sys.argv[2]); return
        limit = 1
    else:
        limit = int(sys.argv[1]) if len(sys.argv) > 1 else len(ordered)
    for slug, path in ordered[:limit]:
        out = OUT / f"{slug}.json"
        if out.exists():
            print("skip", slug, flush=True); continue
        print("audit", slug, flush=True)
        try:
            data = snap_and_verify(audit(slug, path))
            out.write_text(json.dumps(data, indent=1))
            print(f"  -> {len(data['findings'])} verified findings, "
                  f"{data['usage'].get('prompt_tokens')} prompt tokens", flush=True)
        except Exception as e:
            print("  ERROR", slug, str(e)[:300], flush=True)

if __name__ == "__main__":
    main()
