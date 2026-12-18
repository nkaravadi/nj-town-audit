#!/usr/bin/env python3
"""Build site/state-law.txt, the state-law half of Town Audit's live Ask.

Exactly eleven whole New Jersey statute titles plus the state
constitution, taken byte for byte from the official NJ Legislature bulk
text collected on 2026-12-12 (statutes updated through P.L.2026, c.90
and J.R.2; constitution through the amendments adopted in November
2021). Nothing is edited, summarised or truncated: each source file is
placed whole between a BEGIN and an END marker, which is also how the
Worker tells law it may quote from markers and instructions it may not.

This is deliberately not all 69 statute titles collected locally, and
not the New Jersey Administrative Code, case law, county law or any
full town book. Title 33 is not included.

Every source file is checked against the SHA-256 recorded in the Butler
flagship manifest before anything is written, so a changed or damaged
input fails the build instead of quietly changing the law the site
answers from. The inputs live outside this app (the collected corpus);
pass --state-dir / --manifest if they move.

The result is a public static asset: anyone can download it. It holds
only official public law text and its provenance, no codes or secrets.

Run:  python3 worker/build-state-corpus.py     (from the app root)
It prints the asset size and hash, the parsed section counts, and the
combined CORPUS_VERSION for wrangler.toml. site/corpus.json is read
only for that combined hash and is never written.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

# Order is part of the asset (and of the stable prompt prefix): the
# municipal titles first, then the rest of the municipal-law core, then
# the constitution. The Worker requires exactly these blocks, in this
# order, and fails plainly on anything else.
TITLES = ["40", "40A", "2C", "39", "24", "47", "10", "55", "20", "35", "21"]
APP = Path(__file__).resolve().parent.parent
# Mirror of the section parser in worker/live-corpus.js: a section starts
# where its citation begins a line, as in "47:1-1." or "40A:1-1".
CITATION = r"[0-9]+[A-Z]*-[0-9][0-9A-Za-z.()]*"


def section_starts(title: str, text: str) -> list[str]:
    out = []
    for m in re.finditer(rf"^{re.escape(title)}:([^\s]+)(?:\s|$)", text, re.M):
        cite = m.group(1)
        if cite and cite[-1] in ".,":  # "47:1-1." and one source "24:4A-9,"
            cite = cite[:-1]
        if re.fullmatch(CITATION, cite):
            out.append(f"{title}:{cite}")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--state-dir", type=Path,
                    default=APP.parent / "corpus" / "law" / "state")
    ap.add_argument("--manifest", type=Path,
                    default=APP.parent / "apps" / "law-audit"
                    / "butler-flagship" / "manifest-primary.json")
    ap.add_argument("--output", type=Path, default=APP / "site" / "state-law.txt")
    ap.add_argument("--evidence", type=Path, default=APP / "site" / "corpus.json")
    a = ap.parse_args()

    metadata = json.loads((a.state_dir / "metadata.json").read_text(encoding="utf-8"))
    names = {t["title"]: t["name"] for t in metadata["titles"]}
    counted = {t["title"]: t["sections"] for t in metadata["titles"]}
    manifest = json.loads(a.manifest.read_text(encoding="utf-8"))
    pinned = {s["name"]: s for s in manifest["state_titles"]}
    if set(pinned) != set(TITLES) | {"constitution"}:
        sys.exit(f"manifest pins {sorted(pinned)}, not the eleven titles + constitution")

    sources = []  # (key, filename, bytes, text)
    for key in TITLES + ["constitution"]:
        name = "constitution.txt" if key == "constitution" else f"title-{key}.txt"
        raw = (a.state_dir / name).read_bytes()
        want = pinned[key]
        got = hashlib.sha256(raw).hexdigest()
        if got != want["sha256"] or len(raw) != want["bytes"]:
            sys.exit(f"{name}: {len(raw)} bytes sha256 {got}, "
                     f"manifest pins {want['bytes']} bytes sha256 {want['sha256']}")
        text = raw.decode("utf-8")  # the collected text is plain ASCII
        if "===== BEGIN NJ" in text or "===== END NJ" in text:
            sys.exit(f"{name} already contains a block marker; choose another marker")
        sources.append((key, name, raw, text))

    header = [
        "NEW JERSEY STATE LAW -- THE MUNICIPAL-LAW CORE, FOR TOWN AUDIT",
        "",
        "Official New Jersey Legislature bulk text, fetched 2026-12-12:",
        "  https://pub.njleg.state.nj.us/statutes/STATUTES-TEXT.zip",
        "  https://pub.njleg.state.nj.us/statutes/NJCONST-TEXT.zip",
        "Statutes updated through P.L.2026, c.90 and J.R.2. Constitution",
        "updated through the amendments adopted in November 2021.",
        "",
        "Eleven whole statute titles and the whole constitution, each file",
        "exactly as collected, between BEGIN and END markers. The markers",
        "and this header are ours; everything between them is the official",
        "text. No other statute title is here, and no regulation, case law,",
        "county law or town book.",
        "",
        "Sources, as pinned by SHA-256 in the collection manifest:",
    ]
    for key, name, raw, _ in sources:
        header.append(f"  {name}  {len(raw)} bytes  sha256 {hashlib.sha256(raw).hexdigest()}")
    header.append("")

    parts = ["\n".join(header)]
    for key, _name, _raw, text in sources:
        if key == "constitution":
            begin = "===== BEGIN NJ CONSTITUTION -- NEW JERSEY STATE CONSTITUTION 1947 ====="
            end = "===== END NJ CONSTITUTION ====="
        else:
            begin = f"===== BEGIN NJ TITLE {key} -- {names[key]} ====="
            end = f"===== END NJ TITLE {key} ====="
        # One newline is added only where a source file lacks a final one,
        # so the END marker always starts its own line; the source text
        # itself is untouched.
        parts.append(f"{begin}\n{text if text.endswith(chr(10)) else text + chr(10)}{end}\n")
    asset = "".join(parts).encode("utf-8")
    a.output.write_bytes(asset)

    evidence = a.evidence.read_bytes()
    # CORPUS_VERSION covers both assets the answer is read from, in the
    # order the prompt reads them, with a NUL between so no pair of files
    # can collide by moving the boundary. A worker test recomputes it.
    combined = hashlib.sha256(asset + b"\0" + evidence).hexdigest()

    total_source = sum(len(raw) for _, _, raw, _ in sources)
    print(f"wrote {a.output}")
    print(f"  source: {total_source} bytes/chars in {len(TITLES)} titles + constitution")
    print(f"  asset:  {len(asset)} bytes, sha256 {hashlib.sha256(asset).hexdigest()}")
    print(f"  Cloudflare static-asset limit 25 MiB = {25 * 1024 * 1024} bytes; "
          f"headroom {25 * 1024 * 1024 - len(asset)} bytes")
    print(f"  evidence (unchanged): {len(evidence)} bytes, "
          f"sha256 {hashlib.sha256(evidence).hexdigest()}")
    print(f"  CORPUS_VERSION (state + NUL + evidence): {combined}")
    print("  sections: line-initial citations in the whole files, against the")
    print("  counts metadata.json recorded when the corpus was collected")
    parsed_total = unique_total = meta_total = 0
    for key, _name, _raw, text in sources:
        if key == "constitution":
            arts = re.findall(r"^\s*ARTICLE ([IVX]+)\s*$", text, re.M)
            print(f"    constitution: {len(arts)} articles ({', '.join(arts)})")
            continue
        starts = section_starts(key, text)
        parsed_total += len(starts)
        unique_total += len(set(starts))
        meta_total += counted[key]
        print(f"    title {key:>3}: {len(starts)} starts, {len(set(starts))} unique "
              f"citations, metadata {counted[key]}")
    print(f"    total: {parsed_total} starts, {unique_total} unique citations, "
          f"metadata {meta_total}")
    print("  The metadata counts are lower: every citation they counted is a")
    print("  line-initial citation here, and the whole files hold more of them")
    print("  (lettered chapters such as 40:10A and 47:1A among them). Quote")
    print("  the parsed numbers, not the metadata ones, for what is in the asset.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
