// The two sources a live Town Audit question is answered from, the
// prompt that puts them in front of the model, and the exact-quote gate.
//
// Source 1 is site/state-law.txt, built by worker/build-state-corpus.py:
// eleven whole New Jersey statute titles plus the whole state
// constitution, official NJ Legislature bulk text, each file whole
// between BEGIN and END markers. Source 2 is site/corpus.json, the
// published checked evidence for the 63 towns audited so far. Every
// question gets both, whole, in the same order -- no routing, no
// truncation, no picking passages first -- with the question last, so
// instructions plus sources are a stable prefix on every pass, which is
// what any prompt cache needs. Whether a cache actually hits is not
// known until a live pass reports it; nothing here assumes it does.
//
// A quote is shown only if code finds it word for word in a state title
// or constitution body (never a marker, the asset header or these
// instructions) or in a verified quote field of the town evidence
// (never our summaries or explanations). The source label always comes
// from the sources -- a section citation worked out from where the
// words sit, or the evidence file -- never from the model. The model's
// optional "where" hint only chooses which verified place to prefer
// when the same words sit in more than one; it cannot create a label.

export const STATE_TITLES = ["40", "40A", "2C", "39", "24", "47", "10",
                             "55", "20", "35", "21"];
// Shorter than this and a match proves nothing: "shall be subject to a"
// sits in half the statute book. The prompt asks for at least this much.
export const MIN_QUOTE_CHARS = 30;
const MAX_QUOTE_CHARS = 2000; // asked for under 600; this bounds storage
const str = v => (typeof v === "string" ? v : "");

// ---- The state asset, parsed once per pass ---------------------------------
// The index is offsets and labels only, never copies of section text:
// 8,843 section starts and a handful of constitution articles against
// one 13.8 MB string, so the whole pass stays comfortably inside a
// Worker's 128 MB even while the request body is being built from it.
function segments(body, starts, beforeLabel) {
  const out = starts.slice();
  if (!out.length || out[0].start > 0)
    out.unshift({ start: 0, label: beforeLabel, citation: null });
  out.forEach((s, i) => { s.end = i + 1 < out.length ? out[i + 1].start : body.length; });
  return out;
}
function titleSegments(title, body) {
  // A section starts where its citation begins a line: "47:1-1." with a
  // full stop, "40A:1-1" without, one source "24:4A-9," with a comma.
  // Lettered chapters (40:10A, 47:1A) and lettered sections (39:3-10f1)
  // are real law and are kept, which is why this parses more sections
  // than the counts recorded when the corpus was collected.
  const starts = [];
  const re = new RegExp(`^${title}:([^\\s]+)(?:\\s|$)`, "gm");
  for (const m of body.matchAll(re)) {
    let cite = m[1];
    if (cite.endsWith(".") || cite.endsWith(",")) cite = cite.slice(0, -1);
    if (!/^[0-9]+[A-Z]*-[0-9][0-9A-Za-z.()]*$/.test(cite)) continue;
    const citation = `${title}:${cite}`;
    starts.push({ start: m.index, label: `N.J.S.A. ${citation}`, citation });
  }
  return segments(body, starts, `N.J.S.A. Title ${title}`);
}
function constitutionSegments(body) {
  const starts = [];
  let article = null;
  for (const m of body.matchAll(/^[ \t]*(?:ARTICLE ([IVX]+)|SECTION ([IVX]+))[ \t]*$/gm)) {
    if (m[1]) {
      article = m[1];
      starts.push({ start: m.index, label: `N.J. Constitution, Article ${article}`,
                    citation: null });
    } else if (article) {
      starts.push({ start: m.index,
                    label: `N.J. Constitution, Article ${article}, Section ${m[2]}`,
                    citation: null });
    }
  }
  return segments(body, starts, "N.J. Constitution");
}
// Throws on anything but the eleven titles and the constitution, whole
// and in order: a truncated or swapped asset must fail the question
// plainly rather than answer from part of the law.
export function parseStateLaw(text) {
  const blocks = [];
  for (const m of String(text).matchAll(
      /^===== BEGIN NJ (?:TITLE ([0-9]+[A-Z]*)|CONSTITUTION)\b[^\n]*=====$/gm)) {
    const key = m[1] || "constitution";
    const from = m.index + m[0].length + 1; // past the marker line
    const end = text.indexOf(
      `\n===== END NJ ${key === "constitution" ? "CONSTITUTION" : `TITLE ${key}`} =====`, from);
    if (end < 0) throw new Error("state_missing");
    const body = text.slice(from, end);
    blocks.push({ key, body,
                  segments: key === "constitution" ? constitutionSegments(body)
                                                   : titleSegments(key, body) });
  }
  const want = [...STATE_TITLES, "constitution"];
  if (blocks.length !== want.length || blocks.some((b, i) => b.key !== want[i] || !b.body))
    throw new Error("state_missing");
  const byCitation = new Map();
  let sectionStarts = 0;
  for (const block of blocks) {
    if (block.key !== "constitution"
        && !block.segments.some(s => s.citation)) throw new Error("state_missing");
    for (const segment of block.segments) {
      if (!segment.citation) continue;
      sectionStarts++;
      // A few citations begin two neighbouring lines in the official
      // text (a heading repeated as the section opens); keep both, they
      // carry the same label.
      if (!byCitation.has(segment.citation)) byCitation.set(segment.citation, []);
      byCitation.get(segment.citation).push({ block, segment });
    }
  }
  return { text, blocks, byCitation, sectionStarts,
           uniqueCitations: byCitation.size };
}

// The only town-evidence text a quote may come from: decoded verified
// quote fields, each with its source label taken from the file itself.
// Checking against the raw JSON instead would let field names and our
// own explanations pass as "quotes", and would drop real quotes that
// JSON escaping had altered.
export function evidenceFields(data) {
  const fields = [];
  for (const t of Object.values(data || {})) {
    if (!t || typeof t !== "object") continue;
    const town = str(t.town) || "Audited town";
    for (const f of Array.isArray(t.findings) ? t.findings : []) {
      if (f.town_quote_verified && str(f.town_quote))
        fields.push({ text: f.town_quote,
                      source: [town, str(f.town_citation)].filter(Boolean).join(" \u00b7 ") });
      if (f.state_quote_verified && str(f.state_quote))
        fields.push({ text: f.state_quote,
                      source: ["New Jersey", str(f.state_citation)].filter(Boolean).join(" \u00b7 ") });
    }
    const w = t.weirdest;
    if (w && w.quote_verified && str(w.quote))
      fields.push({ text: w.quote,
                    source: [town, str(w.citation)].filter(Boolean).join(" \u00b7 ") });
  }
  return fields;
}

// ---- The prompt -------------------------------------------------------------
const INSTRUCTIONS = `You answer ONLY from the two sources below, in this order: (1) New Jersey state law, then (2) the checked town evidence from NJ Town Audit. The question is at the very end, after both sources.

SOURCE 1, STATE LAW: official New Jersey Legislature bulk text fetched 2026-12-12, statutes updated through P.L.2026, c.90 and J.R.2, constitution updated through the amendments adopted in November 2021. Eleven whole statute titles -- 40 and 40A (Municipalities and Counties), 2C (Code of Criminal Justice), 39 (Motor Vehicles and Traffic Regulation), 24 (Food and Drugs), 47 (Public Records), 10 (Civil Rights), 55 (Tenement Houses and Public Housing), 20 (Eminent Domain), 35 (Legal Advertisements) and 21 (Explosives and Fireworks) -- plus the whole New Jersey constitution, each whole between BEGIN and END markers. It is NOT all of New Jersey law: any title not listed, Title 33 for example, is not in front of you, and neither are state regulations (the New Jersey Administrative Code), case law or county law. The header and markers are ours, not law.

SOURCE 2, CHECKED TOWN EVIDENCE: the published, quote-verified evidence for the 63 towns audited so far -- 60 findings, town summaries and 52 odd ordinances, as JSON. It is NOT the full town books and NOT all 564 NJ towns. Summaries, explanations and titles in it are our words, never law and never quoteable; only its verified quote fields are law text, and only those passages.

Rules:
- Answer only from these two sources. If the question needs law outside the eleven titles, the constitution and the checked evidence, say so plainly, name what is not covered, and answer only the part these sources do cover, if any.
- Never claim a town or a rule is absent from New Jersey, and never present not finding something as proof it is not there; at most, these sources do not cover it.
- "The texts conflict" is the strongest claim these sources support. Do not declare a law or ordinance illegal, invalid or unconstitutional.
- Information only, not legal advice. Do not invent citations, dates or facts the sources do not give. A town named at the end is context, not a promise that the evidence covers it.

Return ONLY JSON {"answer":"plain english","quotes":[{"quote":"exact quote","where":"N.J.S.A. 47:1A-5, or N.J. Constitution, or town evidence"}]}. The answer is plain English, at most about 3,000 characters. At most 8 quotes, each short (under 600 characters) and at least ${MIN_QUOTE_CHARS} characters, copied character for character either from the state law between its BEGIN and END markers or from a town_quote, state_quote or odd-ordinance quote field in the evidence, with JSON escaping undone -- never from a marker, a header, these instructions, a summary or an explanation. Keep the internal spelling, spacing and punctuation exactly as written, and prefer a passage that sits within one line. Quotes code cannot find in those places are dropped. "where" is only a hint about which place you copied from; the source label shown is taken from the sources themselves.
===== SOURCE 1: NEW JERSEY STATE LAW =====
`;
const BETWEEN = `
===== END OF SOURCE 1 =====

===== SOURCE 2: CHECKED TOWN EVIDENCE (JSON; summaries are our words, only verified quote fields are law text) =====
`;
// Parts, not one joined string, so the Worker can build the request body
// without holding a second whole copy of the state text. Everything but
// the last part is byte-identical on every question.
export function promptParts({ stateText, evidenceText, question, town }) {
  return [INSTRUCTIONS, stateText, BETWEEN, evidenceText,
          `\n===== END OF SOURCE 2 =====\nQuestion: ${question}${town ? `\nTown: ${town}` : ""}\n`];
}

// ---- The exact-quote gate ---------------------------------------------------
function segmentAt(block, at) {
  let lo = 0, hi = block.segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (block.segments[mid].start <= at) lo = mid; else hi = mid - 1;
  }
  return block.segments[lo];
}
// First place the words sit in the state text, in asset order, and
// whether they also sit under a different label. Native indexOf over
// each body: at most a dozen quotes against 13.8 MB, no copies made.
function findInState(state, quote) {
  let first = null;
  for (const block of state.blocks) {
    let at = block.body.indexOf(quote);
    while (at >= 0) {
      const label = segmentAt(block, at).label;
      if (!first) first = label;
      else if (label !== first) return { label: first, elsewhere: true };
      at = block.body.indexOf(quote, at + 1);
    }
  }
  return first ? { label: first, elsewhere: false } : null;
}
// The hinted section, but only if the words really sit in it. A wrong
// or invented citation simply falls through to the ordinary search.
function findHinted(state, quote, hint) {
  const m = /\b([0-9]+[A-Z]*:[0-9]+[A-Z]*-[0-9][0-9A-Za-z.()]*)/.exec(str(hint));
  if (!m) return null;
  let citation = m[1];
  while (citation.endsWith(".") || citation.endsWith(",")) citation = citation.slice(0, -1);
  for (const { block, segment } of state.byCitation.get(citation) || []) {
    const at = block.body.indexOf(quote, segment.start);
    if (at >= 0 && at + quote.length <= segment.end) return segment.label;
  }
  return null;
}
// Proposed quotes in, checked quotes out. Order of preference, when the
// same words sit in more than one verified place: the hinted state
// section if the words are really there, then a verified town-evidence
// field (a short curated passage is likelier to be what was copied than
// an incidental match in 13.8 MB of statutes, and a town ordinance that
// repeats state words stays labelled as the town's), then the first
// place in the state text, saying so when the words also appear
// elsewhere. Duplicates and trivially short quotes are dropped.
export function verifyQuotes(proposed, state, fields) {
  const seen = new Set(), verified = [];
  for (const x of proposed) {
    const quote = str(x && x.quote).trim();
    if (quote.length < MIN_QUOTE_CHARS || quote.length > MAX_QUOTE_CHARS
        || seen.has(quote)) continue;
    let source = findHinted(state, quote, x && x.where);
    if (!source) {
      const field = fields.find(f => f.text.includes(quote));
      if (field) source = field.source.slice(0, 160);
    }
    if (!source) {
      const found = findInState(state, quote);
      if (found) source = found.label + (found.elsewhere
        ? " (the same words also appear elsewhere in the state text)" : "");
    }
    if (!source) continue;
    seen.add(quote);
    verified.push({ source, quote, verified: true, support: null });
  }
  // Show at most the eight asked for, which also keeps a finished job
  // comfortably inside Durable Object storage; dropped counts only the
  // quotes that failed the check, not verified ones past the eighth.
  return { quotes: verified.slice(0, 8), dropped: proposed.length - verified.length };
}
