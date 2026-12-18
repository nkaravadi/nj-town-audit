/* Town Audit scaling planner — which WHOLE law books to read.
 *
 * Plain browser JS, no network, no model calls. This is the deterministic
 * preview of the design in planner/DESIGN.md: an atlas (index) of whole
 * books is scored against a question, whole books are selected, strong
 * cross-references are pulled in, unselected books with hits are reported
 * as tripwires, and the result is packed into whole-book shards.
 *
 * It never selects chunks, snippets or sections. A book is read whole or
 * not at all, and a book larger than the shard budget gets a shard of its
 * own rather than being cut.
 *
 * The designed system adds one judgment step this preview does NOT have:
 * SubQ Snap reading the atlas and arguing about which books belong. Snap
 * would only ever propose books; the deterministic signals here, the
 * citation rules and the exact-quote gate stay in charge of truth.
 *
 *   TownPlanner.plan(atlas, question, budgetTokens)
 *   atlas         site/law-atlas.json, parsed
 *   question      string
 *   budgetTokens  estimated tokens per shard (default 3,200,000)
 *
 * Returns exactly:
 *   { tier: "whole"|"selected"|"sharded", question_terms: [],
 *     selected: [{title,name,sections,est_tokens,why:[]}],
 *     closure:  [same shape],
 *     tripwires:[{title,name,hits}], skipped_count, total_est_tokens,
 *     shards:   [{titles:[],est_tokens}],
 *     coverage: {read_titles,scanned_titles,skipped_titles},
 *     estimate_note }
 *
 * Coverage is a partition of every book in the atlas:
 *   read     selected + closure, read whole
 *   scanned  not read, but the heading/citation scan found hits in it
 *            (the tripwires list shows the strongest of these)
 *   skipped  no hits at all (Title 8A, a header with no sections in
 *            the official text, is always here)
 *
 * The why strings and estimate_note are shown to readers as they are,
 * so they stay plain English: no atlas, shard, closure or tripwire
 * wording in anything this file returns.
 */
(function (root) {
  "use strict";

  // One budget, here only -- the page passes no number of its own.
  // Token counts are estimates at Butler's measured 4.55 characters
  // per token. The live 11-title core is about 3.07M at that ratio and
  // 3.49M even at a pessimistic 4 characters per token. A 3.2M
  // estimated shard is about 3.64M at that pessimistic ratio, which
  // still leaves room in a 4M-token context for instructions, the
  // question and the answer; 3.4M estimated would be about 3.87M
  // before any of those. Safe beats full.
  var DEFAULT_BUDGET = 3200000;
  // A book joins the primary selection when its score is at least this
  // fraction of the best book's score. Checked by hand on real questions
  // (parking fees, public records, dog licences, property tax, zoning,
  // snow removal, school buses): 0.65 keeps the books a lawyer would pull
  // and leaves the rest as tripwires. It is a tuning constant, not a
  // measured optimum, and DESIGN.md says so.
  var CUTOFF = 0.65;
  var MAX_SELECTED = 8;      // primary books, before citations and closure
  var MAX_CLOSURE = 3;       // cross-reference books pulled in
  var MIN_CLOSURE_MENTIONS = 15; // citation mentions from the selected books
  var MIN_CLOSURE_SCORE = 3;     // mentions damped for citation hubs, below
  var MAX_TRIPWIRES = 8;     // shown; coverage counts all of them

  // Fallback when nothing hits: the municipal core of this product, named
  // as a fallback in every why string, never dressed up as a relevance
  // finding. 40 + 40A (municipalities and counties), 39 (motor vehicles
  // and traffic, where town ordinances most often collide with the state),
  // 47 (public records) and the constitution.
  var MUNICIPAL_CORE = ["40", "40A", "39", "47", "Constitution"];

  var STOP = {};
  ("a an and are as at be but by can could do does for from had has have how " +
   "i if in into is it its just law laws legal like may me much must my new " +
   "jersey nj no not of on or our out over per say says section shall should " +
   "so state statute statutes than that the their them then there these they " +
   "this to under up us was we what when where which who whom why will with " +
   "within would you your about after all also any because been before being " +
   "get got if legal let make many more most need only other own really same " +
   "some still such tell thing things think title want way well put say " +
   "give keep goes going come comes").split(" ")
    .forEach(function (w) { STOP[w] = 1; });

  // Small, documented vocabulary bridges. Town Audit questions are about
  // towns, but the statutes say "municipal"; OPRA and CFO never appear in a
  // heading spelled out. Expansions are extra search terms, and the why
  // strings show the term that actually matched.
  var EXPANSIONS = {
    town: ["municipal"], township: ["municipal"], borough: ["municipal"],
    city: ["municipal"], village: ["municipal"], county: ["municipal"],
    opra: ["public", "record"], cfo: ["chief", "financial", "officer"],
    cop: ["police"], ticket: ["summons", "penalty"], trash: ["garbage", "solid"],
    kid: ["child"], car: ["motor", "vehicle"]
  };
  // Spelling variants folded to one form, both sides of the match.
  var CANONICAL = {
    municipality: "municipal", municipalities: "municipal",
    taxation: "tax", licence: "license", licences: "license"
  };

  /* Plural-only stemming, on purpose. Stripping -ing would fold "parking"
   * into "park" and hand a parking-fees question the parks title, and
   * "zoning" would stop matching "zoning". Fees->fee, records->record,
   * taxes->tax, municipalities->municipality is as far as this goes. */
  function stem(w) {
    w = w.toLowerCase();
    if (CANONICAL[w]) return CANONICAL[w];
    if (w.length > 4 && /ies$/.test(w)) w = w.slice(0, -3) + "y";
    else if (w.length > 4 && /(ses|xes|zes|ches|shes)$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) w = w.slice(0, -1);
    return CANONICAL[w] || w;
  }

  function words(text) {
    return (String(text || "").toLowerCase().match(/[a-z]+/g) || [])
      .filter(function (w) { return w.length >= 3; });
  }

  /* A book with law to read. Title 8A is a 21-character header, so
   * size alone must never decide this; the constitution has articles,
   * not numbered statute sections. */
  function hasLaw(b) { return b.sections > 0 || b.kind === "constitution"; }

  /* Per-atlas index, built once and cached: tokenised headings, per-book
   * heading counts per term, and document frequency across books so a rare
   * term ("sidewalk") outweighs a common one ("fee"). */
  var cache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function index(atlas) {
    if (cache && cache.has(atlas)) return cache.get(atlas);
    var df = {};
    var books = atlas.books.map(function (b) {
      var counts = {};
      var headings = (b.headings || []).map(function (h) {
        var set = {};
        words(h[1]).forEach(function (w) { set[stem(w)] = 1; });
        Object.keys(set).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
        return set;
      });
      Object.keys(counts).forEach(function (t) { df[t] = (df[t] || 0) + 1; });
      var name = {};
      words(b.name).forEach(function (w) { name[stem(w)] = 1; });
      return { book: b, headings: headings, counts: counts, name: name };
    });
    var inbound = {};
    books.forEach(function (b) {
      (b.book.refs || []).forEach(function (r) { inbound[r[0]] = (inbound[r[0]] || 0) + r[1]; });
    });
    var ix = { books: books, df: df, inbound: inbound,
               n: books.filter(function (b) { return hasLaw(b.book); }).length };
    if (cache) cache.set(atlas, ix);
    return ix;
  }

  function entry(b, why) {
    return { title: b.title, name: b.name, sections: b.sections,
             est_tokens: b.est_tokens, why: why };
  }

  /* Whole books into shards, first fit in the order they were chosen, so
   * the most relevant books share a read. A book bigger than the budget is
   * never cut: it sits alone in a shard that exceeds the budget, and the
   * receipt shows that number instead of hiding it. (No NJ book does this
   * at the default budget: the largest, Title 52, is ~1.49M est. tokens.) */
  function pack(chosen, budget) {
    var shards = [];
    chosen.forEach(function (c) {
      var shard = null;
      for (var i = 0; i < shards.length; i++) {
        if (shards[i].est_tokens + c.est_tokens <= budget) { shard = shards[i]; break; }
      }
      if (!shard) { shard = { titles: [], est_tokens: 0 }; shards.push(shard); }
      shard.titles.push(c.title);
      shard.est_tokens += c.est_tokens;
    });
    return shards;
  }

  function plan(atlas, question, budgetTokens) {
    var budget = (typeof budgetTokens === "number" && budgetTokens > 0)
      ? budgetTokens : DEFAULT_BUDGET;
    var ix = index(atlas);
    var q = String(question || "");
    var estimateNote = atlas.estimate_note ||
      "Token counts are estimates, worked out from Butler's measured read.";

    // Question terms: what the person typed, minus stopwords.
    var typed = [];
    words(q).forEach(function (w) {
      if (!STOP[w] && typed.indexOf(w) < 0) typed.push(w);
    });
    // Search terms: stemmed typed terms plus documented expansions, each
    // remembering the word to show in a why string.
    var terms = [], display = {};
    function addTerm(word, shown) {
      var t = stem(word);
      if (!display[t]) { display[t] = shown; terms.push(t); }
    }
    typed.forEach(function (w) {
      addTerm(w, w);
      (EXPANSIONS[stem(w)] || EXPANSIONS[w] || []).forEach(function (e) { addTerm(e, e); });
    });

    // Exact citations and named titles force their whole book in, whatever
    // the heading score says. 47:1A-5 is not a hint.
    var byTitle = {};
    ix.books.forEach(function (b) { byTitle[b.book.title] = b; });
    var forced = {};   // title -> [why strings]
    var m, citation = /\b(\d{1,2}[A-Za-z]?):(\d+[A-Za-z]?-\d+[A-Za-z0-9.]*)/g;
    while ((m = citation.exec(q))) {
      var title = m[1].toUpperCase(), cite = title + ":" + m[2];
      if (!byTitle[title] || !hasLaw(byTitle[title].book)) continue;
      // Whether the heading index has that section or not (it misses
      // 47:1A-5), naming it reads its whole title.
      (forced[title] = forced[title] || []).push(
        "You named " + cite + ", so its whole title is read");
    }
    var named = /\btitle\s+(\d{1,2}[A-Za-z]?)\b/gi;
    while ((m = named.exec(q))) {
      var t2 = m[1].toUpperCase();
      if (byTitle[t2] && hasLaw(byTitle[t2].book)) {
        (forced[t2] = forced[t2] || []).push("You named Title " + t2);
      }
    }
    if (/\bconstitution\b/i.test(q)) {
      (forced.Constitution = forced.Constitution || [])
        .push("You named the constitution");
    }

    // Tier A: everything fits, so no selection happens at all. This is the
    // live Dec 18 shape (a corpus chosen small enough to read whole); the
    // whole state only reaches it with a budget above ~17.8M est. tokens.
    var nonEmpty = ix.books.filter(function (b) { return hasLaw(b.book); });
    var corpusTokens = nonEmpty.reduce(function (s, b) { return s + b.book.est_tokens; }, 0);
    if (corpusTokens <= budget) {
      var all = nonEmpty.map(function (b) {
        return entry(b.book, ["Everything fits in one read, so nothing is left out"]);
      });
      return result("whole", typed, all, [], [], ix, budget, estimateNote);
    }

    // Score every book against the atlas. Signals, all deterministic:
    //   heading hits, weighted by how rare the term is across books and
    //     damped by log so 93 fee headings do not drown everything;
    //   title-name hits, worth a lot (Public Records is called that);
    //   headings matching two or more terms at once, the strongest sign a
    //     book is about the question and not just near it;
    //   how many different terms the book covers at all.
    var scored = ix.books.map(function (b) {
      var score = 0, hits = {}, nameHits = [], together = 0, togetherHeadings = 0;
      terms.forEach(function (t) {
        var c = b.counts[t] || 0;
        if (c) {
          hits[t] = c;
          score += Math.log(1 + ix.n / (ix.df[t] || 1)) * (1 + Math.log1p(c));
        }
        if (b.name[t]) { nameHits.push(t); score += 8; }
      });
      if (terms.length > 1) {
        b.headings.forEach(function (h) {
          var k = 0;
          terms.forEach(function (t) { if (h[t]) k++; });
          if (k >= 2) { together += k - 1; togetherHeadings++; }
        });
        if (together) score += Math.min(18, 5 * Math.log1p(together));
      }
      var covered = Object.keys(hits).length;
      if (covered > 1) score += 1.5 * (covered - 1);
      var hitHeadings = 0;
      b.headings.forEach(function (h) {
        if (terms.some(function (t) { return h[t]; })) hitHeadings++;
      });
      return { b: b, score: score, hits: hits, nameHits: nameHits,
               togetherHeadings: togetherHeadings, hitHeadings: hitHeadings };
    }).filter(function (s) { return hasLaw(s.b.book); });

    function whyFor(s) {
      var why = (forced[s.b.book.title] || []).slice();
      if (s.nameHits.length) {
        why.push("Its name mentions " +
          s.nameHits.map(function (t) { return display[t]; }).join(", "));
      }
      var parts = Object.keys(s.hits)
        .sort(function (a, b2) { return s.hits[b2] - s.hits[a]; })
        .map(function (t) { return display[t] + " (" + s.hits[t] + ")"; });
      if (parts.length) why.push("Section headings mention " + parts.join(", "));
      if (s.togetherHeadings) {
        why.push(s.togetherHeadings + " heading" + (s.togetherHeadings === 1 ? "" : "s") +
                 (s.togetherHeadings === 1 ? " mentions" : " mention") + " two or more of your words together");
      }
      return why;
    }

    var ranked = scored.filter(function (s) { return s.score > 0; })
      .sort(function (a, b) {
        return b.score - a.score || (a.b.book.title < b.b.book.title ? -1 : 1);
      });

    var selected = [], chosen = {}, fallback = false;
    if (!ranked.length && !Object.keys(forced).length) {
      // Honest fallback, labelled as one. No closure is piled on top of it.
      fallback = true;
      MUNICIPAL_CORE.forEach(function (t) {
        if (!byTitle[t]) return;
        chosen[t] = 1;
        selected.push(entry(byTitle[t].book, [
          typed.length
            ? "No headings matched your words, so this is a starting set of town-law books — not a finding that they answer the question."
            : "No question words to match, so this is a starting set of town-law books — not a finding that they answer the question."
        ]));
      });
    } else {
      // Forced books first, then the relevance set. The set is decided by
      // relevance, not truncated to one shard: if the books that belong
      // together are bigger than a shard, they are sharded, not dropped.
      Object.keys(forced).forEach(function (t) {
        var s = scored.filter(function (x) { return x.b.book.title === t; })[0];
        chosen[t] = 1;
        selected.push(entry(byTitle[t].book, s ? whyFor(s) : forced[t].slice()));
      });
      if (ranked.length) {
        var top = ranked[0].score, taken = 0;
        ranked.forEach(function (s) {
          if (chosen[s.b.book.title] || taken >= MAX_SELECTED) return;
          if (s.score < CUTOFF * top) return;
          chosen[s.b.book.title] = 1; taken++;
          selected.push(entry(s.b.book, whyFor(s)));
        });
      }
    }

    // Cross-reference closure: books the selected books keep citing.
    // Closure may fill spare room in the shards already needed; it never
    // creates another read. A strongly cited book that does not fit stays
    // visible as a tripwire when it also has heading hits.
    var mentions = {}, from = {};
    (fallback ? [] : selected).forEach(function (c) {
      (byTitle[c.title].book.refs || []).forEach(function (ref) {
        if (chosen[ref[0]] || !byTitle[ref[0]] || !hasLaw(byTitle[ref[0]].book)) return;
        mentions[ref[0]] = (mentions[ref[0]] || 0) + ref[1];
        (from[ref[0]] = from[ref[0]] || []).push(
          (c.title === "Constitution" ? "The constitution" : "Title " + c.title) +
          " cites it " + ref[1] + (ref[1] === 1 ? " time" : " times"));
      });
    });
    var closure = [];
    var shardCount = pack(selected, budget).length;
    // Rank by mentions damped for hubs: Title 52 (state government) is
    // cited 3,692 times across the atlas, so raw counts would drag its
    // 1.49M est. tokens into almost every plan. Dividing by the square
    // root of how much the whole state cites a book keeps the books these
    // books specifically lean on (40 -> 40A) ahead of the hub.
    function closureScore(t) { return mentions[t] / Math.sqrt(ix.inbound[t] || 1); }
    Object.keys(mentions)
      .filter(function (t) {
        return mentions[t] >= MIN_CLOSURE_MENTIONS && closureScore(t) >= MIN_CLOSURE_SCORE;
      })
      .sort(function (a, b) { return closureScore(b) - closureScore(a) || (a < b ? -1 : 1); })
      .forEach(function (t) {
        if (closure.length >= MAX_CLOSURE || chosen[t]) return;
        var candidate = entry(byTitle[t].book, [
          "Pulled in because " + from[t].join("; ")
        ]);
        if (pack(selected.concat(closure, [candidate]), budget).length > shardCount) return;
        chosen[t] = 1;
        closure.push(candidate);
      });

    // Tripwires: every unselected book the scan found hits in, strongest
    // first. This is the part that keeps selection honest: what was not
    // read, and how loudly it was knocking.
    var knocking = scored
      .filter(function (s) { return !chosen[s.b.book.title] && (s.hitHeadings || s.nameHits.length); })
      .sort(function (a, b) { return b.score - a.score || (a.b.book.title < b.b.book.title ? -1 : 1); });
    var tripwires = knocking.slice(0, MAX_TRIPWIRES).map(function (s) {
      return { title: s.b.book.title, name: s.b.book.name, hits: s.hitHeadings };
    });

    var shards = pack(selected.concat(closure), budget);
    var out = result(shards.length > 1 ? "sharded" : "selected", typed,
                     selected, closure, tripwires, ix, budget, estimateNote);
    out.coverage.scanned_titles = knocking.length;
    out.coverage.skipped_titles =
      ix.books.length - out.coverage.read_titles - knocking.length;
    out.skipped_count = out.coverage.skipped_titles;
    return out;
  }

  function result(tier, typed, selected, closure, tripwires, ix, budget, note) {
    var read = selected.concat(closure);
    return {
      tier: tier,
      question_terms: typed,
      selected: selected,
      closure: closure,
      tripwires: tripwires,
      skipped_count: ix.books.length - read.length,
      total_est_tokens: read.reduce(function (s, c) { return s + c.est_tokens; }, 0),
      shards: pack(read, budget),
      coverage: {
        read_titles: read.length,
        scanned_titles: 0,
        skipped_titles: ix.books.length - read.length
      },
      estimate_note: note
    };
  }

  var TownPlanner = { plan: plan, DEFAULT_BUDGET_TOKENS: DEFAULT_BUDGET };
  root.TownPlanner = TownPlanner;
  if (typeof module !== "undefined" && module.exports) module.exports = TownPlanner;
})(typeof window !== "undefined" ? window : globalThis);
