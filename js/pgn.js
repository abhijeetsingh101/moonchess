/* MoonChess — reading and writing move lists (SAN / PGN), checked for legality with the engine. */
(function (root) {
  const C = root.Chess;
  const clean = s => String(s).replace(/[+#!?]/g, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O').replace(/=?([QRBN])$/i, (a, p) => '=' + p.toUpperCase());

  // find the legal move that a SAN token describes; null if none fits
  function fromSan(p, tok) {
    const want = clean(tok.trim());
    if (!want) return null;
    const ms = C.legal(p);
    let m = ms.find(x => clean(C.san(p, x)) === want);
    if (m) return m;
    // forgiving: lower-case piece letters, missing "x", pawn promotions without "="
    const loose = w => w.replace(/x/g, '').replace(/=/g, '');
    const w2 = loose(want.length > 1 && /^[kqrbn][a-h1-8]/.test(want) && !/^b[1-8]$/.test(want.slice(0, 2)) ? want[0].toUpperCase() + want.slice(1) : want);
    m = ms.find(x => loose(clean(C.san(p, x))) === w2);
    if (m) return m;
    // plain coordinates like e2e4
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(want)) return C.fromUci(p, want.toLowerCase()) || null;
    return null;
  }

  // split a PGN or a bare move list into header tags and SAN tokens
  function tokens(text) {
    const tags = {};
    let body = String(text).replace(/\[(\w+)\s+"([^"]*)"\]/g, (a, k, v) => { tags[k] = v; return ' '; });
    body = body.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
    let prev; do { prev = body; body = body.replace(/\([^()]*\)/g, ' '); } while (body !== prev);
    body = body.replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ');
    const toks = body.split(/\s+/).filter(t => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
    return { tags, toks };
  }

  // play a list of tokens; stops at the first one that is not legal
  function play(text, startFen) {
    const { tags, toks } = tokens(text);
    let pos = C.parse(tags.FEN || startFen || C.START);
    const start = C.fen(pos), moves = [];
    for (let i = 0; i < toks.length; i++) {
      const m = fromSan(pos, toks[i]);
      if (!m) return { tags, start, moves, error: { index: i, token: toks[i], ply: moves.length } };
      moves.push({ m, san: C.san(pos, m), uci: C.uci(m), before: pos });
      pos = C.make(pos, m);
    }
    return { tags, start, moves, end: pos };
  }

  function toPgn(start, sans, tags) {
    const p = C.parse(start);
    let n = p.full, white = p.turn === 'w', out = [];
    if (!white) out.push(n + '...');
    sans.forEach(s => { if (white) out.push(n + '.'); out.push(s); if (!white) n++; white = !white; });
    const t = Object.assign({ Event: 'MoonChess game', Result: '*' }, tags || {});
    if (start !== C.fen(C.parse(C.START))) { t.SetUp = '1'; t.FEN = start; }
    return Object.entries(t).map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n') + '\n\n' + out.join(' ') + ' ' + t.Result;
  }

  /* ---------- reading moves out of page text (a PDF's text layer or OCR of a photo) ----------
     Book and magazine pages mix the game with commentary, variations, page numbers and diagram
     captions. The main line is found by its move numbers ("12.Nf3 Qb6 13.a3", "12...Qb6"),
     anything in brackets is skipped, and every move must be legal before it is kept.
     OCR smudges ("€5", "6.04", "Ba" for Ba5) are repaired by trying the legal moves that look
     closest to the smudged word and keeping the one that lets the rest of the game carry on. */
  const FIG = { '♔': 'K', '♚': 'K', '♕': 'Q', '♛': 'Q', '♖': 'R', '♜': 'R', '♗': 'B', '♝': 'B', '♘': 'N', '♞': 'N', '♙': '', '♟': '' };
  const OCR_CH = { '€': 'e', '©': 'c', '¢': 'c', 'ﬁ': 'fi', '—': '-', '–': '-' };

  // tidy one word: figurines, OCR look-alike characters, annotation marks
  function tidy(w) {
    let t = String(w).replace(/[♔♚♕♛♖♜♗♝♘♞♙♟€©¢ﬁ]/g, c => c in FIG ? FIG[c] : OCR_CH[c])
      .replace(/^[^A-Za-z0-9]+/, '').replace(/[!?±∓=+\-:,;.)\]}*'"]+$/, m => (/^=[QRBN]/.test(m) ? m : '') + (/[+#]/.test(m) ? '+' : ''));
    if (/^[0Oo]-[0Oo](-[0Oo])?$/.test(t.replace(/\+$/, ''))) t = t.replace(/[0o]/g, 'O');
    else t = t.replace(/^[O0](?=x?[a-h][1-8])/, 'Q');
    return t;
  }
  const plain = s => String(s).replace(/[+#!?=x]/g, '').replace(/^0-0(-0)?$/, m => m.replace(/0/g, 'O'));
  // exact (cost 0) or forgiving (missing x, lower-case piece…: cost .3) reading of one word
  function exactMove(p, w) {
    const t = tidy(w); if (!t || t.length > 9 || !/[a-hO]/.test(t)) return null;
    const m = fromSan(p, t); if (!m) return null;
    return { m, cost: clean(C.san(p, m)) === clean(t) ? 0 : .3 };
  }
  // characters OCR often mistakes for each other cost half a change
  const LOOK = new Set(['ce', 'co', 'ae', 'ao', 'bh', 'bd', 'gq', 'l1', 'I1', 'i1', 'S5', 's5', 'b6', 'G6', 'B8', 'Z2', 'z2', 'O0', 'OQ', 'Q0', 'Dd', 'NH', 'BR', 'B3', 'g9', '3B']);
  const near = (x, y) => LOOK.has(x + y) || LOOK.has(y + x);
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : near(a[i - 1], b[j - 1]) ? .5 : 1));
    return d[a.length][b.length];
  }
  // a printed rank misread as a letter (Rel → Re1, Nf$ → Nf5): the likeliest OCR slip, so it costs least
  const OCR_RANK = { l: '1', I: '1', i: '1', '|': '1', ']': '1', '!': '1', Z: '2', z: '2', S: '5', s: '5', $: '5', G: '6', b: '6', T: '7', B: '8' };
  const rankFix = t => t.replace(/([a-h])([lIi|\]!ZzSs$GbTB])(?=[+#=QRBN]?$)/, (a, f, r) => f + OCR_RANK[r]);
  // a word that could be a smudged move: short, with a rank digit or a piece letter in front
  const movey = w => { const t = tidy(w); return t.length > 0 && t.length <= 6 && (/[0-9]/.test(t) || /^[KQRBN][a-hx1-8]/.test(t)); };
  // legal moves that a smudged word could be, closest first
  function nearMoves(p, w) {
    const t = plain(tidy(w)); if (!t || t.length > 8 || !/[a-hA-Z0-9]/.test(t)) return [];
    const t2 = plain(rankFix(tidy(w))), out = [];
    for (const m of C.legal(p)) {
      const s = plain(C.san(p, m)), d = lev(t, s);
      if (t2 !== t && t2 === s) { out.push({ m, cost: 1.5, guess: true }); continue; }
      if (d < s.length && d <= (s.length >= 4 ? 2 : 1)) out.push({ m, cost: 1 + d, guess: true });
    }
    out.sort((a, b) => a.cost - b.cost);
    return out.filter(o => o.cost <= out[0].cost + 1).slice(0, 5);
  }
  const isWord = it => it && it.w && /[A-Za-z0-9€©]/.test(it.w) && !/^[+=\-±∓!?]+$/.test(it.w);

  // split text into move-number anchors and words, dropping anything inside brackets
  function items(text) {
    const s = String(text).replace(/…/g, '...').replace(/[–—−]/g, '-').replace(/ /g, ' ')
      .replace(/\{[^}]*\}/g, ' ').replace(/([()[\]])/g, ' $1 ');
    const out = []; let depth = 0;
    for (let w of s.split(/\s+/)) {
      if (!w) continue;
      if (w === '(' || w === '[') { depth++; continue; }
      if (w === ')' || w === ']') { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      // "12.", "12...", "12.Nf3", OCR's "12," and "L.e4" / "l2." (1 read as l, L or I)
      const a = /^([\dlLI|]{1,3})\s*(\.\s*\.\s*\.|\.{2,3}|[.,])(.*)$/.exec(w);
      const num = a && /\d/.test(a[1]) || a && /^[lLI|]$/.test(a[1]) ? +a[1].replace(/[lLI|]/g, '1') : 0;
      if (num > 0 && num < 400 && (a[3] || /\d/.test(a[1]))) { out.push({ n: num, black: a[2].replace(/\s/g, '').length > 1 }); w = a[3]; if (!w) continue; }
      const glued = /^(\.{2,3})(.+)$/.exec(w); // "12 ...Nf3" with a space
      if (glued && out.length && out.at(-1).n) { out.at(-1).black = true; w = glued[2]; }
      if (w) out.push({ w });
    }
    return out;
  }

  const WIN = 700;
  // where the next move can come from: [{ k (index of its word), m, cost, guess }]
  function options(list, s) {
    const black = s.pos.turn === 'b';
    if (black && s.adj) { // Black's reply straight after White's move, past any "!?" marks
      // a reply can sit after a short comment ("4.b4!? The Evans Gambit. Bxb4"), but only the word
      // right after White's move may be a smudged one: a guess after prose would be reading the prose
      let prose = false;
      for (let j = s.cur; j < Math.min(list.length, s.cur + 8); j++) {
        const it = list[j]; if (it.n) break; if (!isWord(it)) continue;
        const e = exactMove(s.pos, it.w); if (e) return [Object.assign({ k: j }, e)];
        if (!prose && movey(it.w)) { const f = nearMoves(s.pos, it.w).map(o => Object.assign({ k: j }, o)); if (f.length) return f; break; }
        prose = true;
      }
    }
    let first = -1;
    for (let k = s.cur; k < Math.min(list.length - 1, s.cur + WIN); k++) {
      const a = list[k]; if (!a.n || a.n !== s.n || a.black !== black || !list[k + 1].w) continue;
      const e = exactMove(s.pos, list[k + 1].w); if (e) return [Object.assign({ k: k + 1 }, e)];
      if (first < 0) first = k + 1;
    }
    return first >= 0 && movey(list[first].w) ? nearMoves(s.pos, list[first].w).map(o => Object.assign({ k: first }, o)) : [];
  }
  function advance(s, o) {
    const pos = s.pos, m = o.m, san = C.san(pos, m), next = C.make(pos, m);
    return { pos: next, cur: o.k + 1, adj: pos.turn === 'w', n: next.full, cost: s.cost + o.cost, run: o.guess ? (s.run || 0) + 1 : 0, prev: s,
      moves: s.moves.concat([{ m, san, uci: C.uci(m), before: pos, guess: !!o.guess, word: list0(o) }]) };
  }
  let LIST = null; const list0 = o => LIST[o.k].w;
  const score = s => s.moves.length * 2 - s.cost;
  // follow the main line, trying each reading of a smudged word and keeping the one that goes furthest
  function walk(list, s, budget) {
    for (;;) {
      if (!C.legal(s.pos).length) return s;
      const opts = options(list, s);
      if (!opts.length) return s;
      if (opts[0].guess && s.run >= 2) return s;
      if (opts.length === 1 || budget.n <= 0) { s = advance(s, opts[0]); continue; }
      let best = null;
      for (const o of opts) { budget.n--; const r = walk(list, advance(s, o), budget); if (!best || score(r) > score(best)) best = r; }
      return best;
    }
  }
  function follow(list, p0) {
    LIST = list;
    // the first anchor whose word is a legal move here starts the line
    for (let k = 0; k < list.length - 1; k++) {
      const a = list[k]; if (!a.n || a.black !== (p0.turn === 'b') || !list[k + 1].w) continue;
      if (p0.full > 1 && a.n !== p0.full) continue;
      const atStart = a.n === 1 && C.fen(p0).split(' ')[0] === C.START.split(' ')[0];
      if (!exactMove(p0, list[k + 1].w) && !(atStart && nearMoves(p0, list[k + 1].w).length)) continue;
      const start = Object.assign({}, p0, { full: a.n });
      let r = walk(list, { pos: start, cur: k, adj: false, n: a.n, cost: 0, run: 0, moves: [] }, { n: 400 });
      while (r.run && r.prev) r = r.prev; // unconfirmed guesses at the end are dropped
      // the word that stopped the reading, if a numbered move is still waiting
      let stop = null;
      for (let j = r.cur; j < Math.min(list.length - 1, r.cur + WIN); j++) { const b = list[j]; if (b.n === r.pos.full && b.black === (r.pos.turn === 'b') && list[j + 1].w) { stop = list[j + 1].w; break; } }
      if (!stop && r.adj && r.pos.turn === 'b') { const nx = list.slice(r.cur, r.cur + 3).find(isWord); if (nx && /\d/.test(nx.w)) stop = nx.w; }
      return { start: C.fen(start), moves: r.moves, stop, end: r.pos, cost: r.cost };
    }
    return null;
  }

  // move lists without numbers ("e4 e5 Nf3 Nc6"): play the legal words in order
  function bare(list, p0) {
    let pos = p0, moves = [], stop = null;
    for (const it of list) {
      if (!isWord(it)) continue;
      const e = exactMove(pos, it.w);
      if (e) { moves.push({ m: e.m, san: C.san(pos, e.m), uci: C.uci(e.m), before: pos }); pos = C.make(pos, e.m); continue; }
      if (moves.length && /^([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)/.test(tidy(it.w))) { stop = it.w; break; }
    }
    return { start: C.fen(p0), moves, stop, end: pos, cost: 0 };
  }

  const quality = r => r.moves.length * 2 - (r.cost || 0);
  // best reading of the text from one starting position
  function extract(text, startFen) {
    const t = String(text);
    if (/\[\s*(Event|White|FEN)\s+"/.test(t)) { // a real PGN: read it as one
      const r = play(t, startFen);
      return { start: r.start, moves: r.moves, stop: r.error ? r.error.token : null, end: r.end, cost: 0 };
    }
    const list = items(t), p0 = C.parse(startFen || C.START);
    const a = follow(list, p0), b = list.some(x => x.n) ? null : bare(list, p0);
    return [a, b].filter(Boolean).sort((x, y) => quality(y) - quality(x))[0] || { start: C.fen(p0), moves: [], stop: null, end: p0, cost: 0 };
  }

  root.PGN = { fromSan, tokens, play, toPgn, extract, items, quality };
})(typeof window !== 'undefined' ? window : globalThis);
