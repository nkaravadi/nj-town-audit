#!/usr/bin/env python3
"""Build site/law-atlas.json: an index of WHOLE New Jersey law books.

Local and deterministic. No network, no model calls.

Input (already collected, official NJ Legislature bulk text; the
collected corpus is not in this repo and is expected beside it):
  ../corpus/law/state/metadata.json
  ../corpus/law/state/sections.jsonl
  ../corpus/law/state/title-*.txt
  ../corpus/law/state/constitution.txt

Output: one lazy-loadable JSON holding, per whole book, its name, section
count, character count, estimated tokens, the parsed section headings
(section id + heading text), and its strongest outbound cross-reference
edges (how often its text cites each other title, e.g. "40A:9-140.8").

No statute body text and no town book text of any kind goes into the atlas.
Headings are the index; the books themselves are read whole or not at all.

Counts are exact and checked here, not copied from a summary:
  * 69 titles are listed in metadata.json; Title 8A (Cemeteries) is a
    21-character header with no sections in the official bulk text, so
    68 titles carry law. The constitution is its own book: 70 books,
    69 with law to read.
  * Sections are counted the way the live Worker counts them
    (worker/live-corpus.js): a citation that starts a line in the whole
    title file. That is 54,343 section starts and 54,306 different
    section citations across the 69 titles -- a count of what is in
    these files, not an official section total. The heading index is
    smaller: sections.jsonl parsed only 30,955 headings (it missed
    lettered chapters among others; every heading it has is a
    line-start citation here), so headings are a search index, never
    a section total. Title 47 has 78 line-start citations against 44
    parsed headings; Title 52 has 4,373 against 885.
  * Sizes are the whole files themselves: 80,618,585 characters of
    title files (the 21-character 8A header included) and 176,442 of
    constitution. metadata.json carries smaller per-title counts
    (80,554,138, the parsed sections) and a total_chars of 83,832,397
    that reconciles with neither, so this script measures the files
    it is indexing and ignores both.
"""
import collections
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = HERE.parents[1] / "corpus" / "law" / "state"
OUT = HERE.parent / "site" / "law-atlas.json"

# One documented estimate ratio, from the one measured run we have:
# Butler's context was 15,607,249 chars = 3,427,440 tokens as billed,
# i.e. 4.5537 chars/token. We use 4.55 and label every token number an
# estimate. Real tokenization varies with the text.
CHARS_PER_TOKEN = 4.55

# A New Jersey statute citation: title, colon, chapter, hyphen, section,
# e.g. 40A:9-140.8, 47:1A-5, 52:27D-489k, 40:48-2.56. The hyphen is
# required, which keeps times of day and ratios out.
CITATION = re.compile(r"\b(\d{1,2}[A-Z]?):(\d+[A-Z]?-\d+[A-Za-z0-9.]*)")

TOP_EDGES = 8  # strongest outbound cross-reference edges kept per book

# Mirror of the section parser in worker/live-corpus.js (and
# worker/build-state-corpus.py): a section starts where its citation
# begins a line, as in "47:1-1." or "40A:1-1". Lettered chapters
# (40:10A, 47:1A) and lettered sections (39:3-10f1) are real law.
LINE_CITATION = r"[0-9]+[A-Z]*-[0-9][0-9A-Za-z.()]*"


def section_starts(title, text):
    out = []
    for m in re.finditer(rf"^{re.escape(title)}:([^\s]+)(?:\s|$)", text, re.M):
        cite = m.group(1)
        if cite and cite[-1] in ".,":  # "47:1-1." and one source "24:4A-9,"
            cite = cite[:-1]
        if re.fullmatch(LINE_CITATION, cite):
            out.append(f"{title}:{cite}")
    return out


def est_tokens(chars):
    return round(chars / CHARS_PER_TOKEN)


def pretty(name):
    """'LABOR AND WORKMEN'S COMPENSATION' -> \"Labor and Workmen's Compensation\"."""
    words = name.title().replace("'S", "'s").split(" ")
    return " ".join(w if i == 0 or w not in ("And", "Of", "The", "For", "To")
                    else w.lower() for i, w in enumerate(words))


def cross_refs(text, own_title, known_titles):
    """Citation mentions of OTHER known titles, strongest first.

    Counts mentions in the book's full text (a citation repeated in five
    sections counts five times: repetition is a real signal of how much
    this book leans on that one). Self-citations are excluded, and so are
    citation-shaped strings whose title is not a real NJ title.
    """
    counts = collections.Counter()
    for title, _section in CITATION.findall(text):
        if title != own_title and title in known_titles:
            counts[title] += 1
    # Deterministic order: count desc, then title, so rebuilds are stable.
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [[title, n] for title, n in ranked[:TOP_EDGES]]


def constitution_headings(text):
    """Real article headings: 'ARTICLE I' followed by 'RIGHTS AND PRIVILEGES'."""
    lines = text.splitlines()
    headings = []
    for i, line in enumerate(lines):
        m = re.match(r"\s*(ARTICLE [IVX]+)\s*$", line)
        if m and i + 1 < len(lines):
            headings.append([m.group(1).title(), lines[i + 1].strip().title()])
    return headings


def main():
    meta = json.loads((STATE / "metadata.json").read_text())
    titles = meta["titles"]
    known = {t["title"] for t in titles}

    headings = collections.defaultdict(list)
    heading_count = 0
    for line in (STATE / "sections.jsonl").read_text().splitlines():
        if not line.strip():
            continue
        s = json.loads(line)
        headings[s["title"]].append([s["section_id"], s["heading"].strip()])
        heading_count += 1

    books = []
    for t in titles:
        text = (STATE / t["file"]).read_text()
        starts = section_starts(t["title"], text)
        books.append({
            "title": t["title"],
            "name": pretty(t["name"]) if t["name"].isupper() else t["name"],
            "kind": "title",
            # Different section citations that start a line in the whole
            # file, and the starts behind that number (a few citations
            # begin two neighbouring lines). Not the parsed-heading
            # count, and not an official total.
            "sections": len(set(starts)),
            "section_starts": len(starts),
            "chars": len(text),
            "est_tokens": est_tokens(len(text)),
            "headings": headings.get(t["title"], []),
            "refs": cross_refs(text, t["title"], known),
        })

    const_text = (STATE / "constitution.txt").read_text()
    books.append({
        "title": "Constitution",
        "name": "New Jersey State Constitution (1947)",
        "kind": "constitution",
        # The bulk text has articles and paragraphs, not numbered statute
        # sections, and sections.jsonl does not cover it. 0 is the exact
        # statute-section count; the article headings below are its index.
        "sections": 0,
        "section_starts": 0,
        "chars": len(const_text),
        "est_tokens": est_tokens(len(const_text)),
        "headings": constitution_headings(const_text),
        "refs": cross_refs(const_text, "Constitution", known),
    })

    title_chars = sum(b["chars"] for b in books if b["kind"] == "title")
    section_count = sum(b["sections"] for b in books)
    start_count = sum(b["section_starts"] for b in books)
    atlas = {
        "what": ("Index of whole New Jersey law books: names, whole-file "
                 "sizes, section citations counted where a citation starts "
                 "a line (54,306 different citations, 54,343 starts; a count "
                 "of these files, not an official total), parsed section "
                 "headings, and cross-reference edges. No statute body text "
                 "and no town text. Books are read whole or not at all; this "
                 "index only decides which ones. The heading index is the "
                 "30,955 headings sections.jsonl parsed, which does not "
                 "carry every section in the bulk text (47:1A-5, for one, is "
                 "in Title 47 but not in the parsed headings); exact "
                 "citations still force their whole book."),
        "source": ("Official NJ Legislature bulk text (pub.njleg.state.nj.us), "
                   "fetched " + meta["fetch_date"] + "; statutes updated "
                   "through P.L.2026, c.90, and J.R.2; constitution through "
                   "amendments adopted November 2021."),
        "counts": {
            "titles": len(titles),
            "titles_with_sections": sum(1 for b in books if b["sections"]),
            "books": len(books),
            # 68 titles with sections + the constitution. Title 8A is a
            # 21-character header, so size alone must never decide this.
            "non_empty_books": sum(1 for b in books
                                   if b["sections"] or b["kind"] == "constitution"),
            "sections": section_count,
            "section_starts": start_count,
            "parsed_headings": heading_count,
            "title_chars": title_chars,
            "constitution_chars": len(const_text),
        },
        "chars_per_token": CHARS_PER_TOKEN,
        "estimate_note": ("Token counts are estimates, worked out from "
                          "Butler's measured read: 15,607,249 characters "
                          "were 3,427,440 tokens."),
        "books": books,
    }

    # Exactness gates: fail loudly rather than ship a quietly wrong atlas.
    assert len(titles) == 69, len(titles)
    assert (section_count, start_count) == (54306, 54343), (section_count, start_count)
    assert heading_count == 30955, heading_count
    assert sum(len(b["headings"]) for b in books if b["kind"] == "title") == 30955
    by_title = {b["title"]: b for b in books}
    # The undercount this replaced, pinned so it cannot creep back.
    assert (by_title["47"]["sections"], len(by_title["47"]["headings"])) == (78, 44)
    assert (by_title["52"]["sections"], len(by_title["52"]["headings"])) == (4373, 885)
    live = ["40", "40A", "2C", "39", "24", "47", "10", "55", "20", "35", "21"]
    assert sum(by_title[t]["section_starts"] for t in live) == 8843
    assert sum(by_title[t]["sections"] for t in live) == 8837
    # Every parsed heading is a line-start citation; the files hold more.
    for b in books:
        if b["kind"] == "title":
            assert b["sections"] >= len({h[0] for h in b["headings"]}), b["title"]
    assert title_chars == 80618585, title_chars
    assert len(const_text) == meta["constitution_chars"] == 176442
    empty = [b["title"] for b in books
             if not (b["sections"] or b["kind"] == "constitution")]
    assert empty == ["8A"] and by_title["8A"]["chars"] == 21, empty

    OUT.write_text(json.dumps(atlas, ensure_ascii=False, separators=(",", ":")))
    largest = max(books, key=lambda b: b["chars"])
    print(f"wrote {OUT}  {OUT.stat().st_size:,} bytes")
    print(f"books {len(books)} (69 titles, 8A header only, + constitution), "
          f"section citations {section_count:,} ({start_count:,} starts, "
          f"{heading_count:,} parsed headings), title chars {title_chars:,}")
    print("whole state est. tokens (books with law) "
          f"{sum(b['est_tokens'] for b in books if b['sections'] or b['kind'] == 'constitution'):,}")
    print(f"largest book: Title {largest['title']} {largest['name']} "
          f"{largest['chars']:,} chars, ~{largest['est_tokens']:,} est. tokens, "
          f"{largest['sections']:,} sections")
    edges = sum(len(b["refs"]) for b in books)
    print(f"cross-reference edges kept (top {TOP_EDGES}/book): {edges}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
