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
    // more disambiguation than needed, as ChessBase prints when the other piece is pinned: "Ndxb4" for Nxb4
    const ov = /^([KQRBN])([a-h])?([1-8])?x?([a-h][1-8])$/.exec(want);
    if (ov && (ov[2] || ov[3])) {
      const hit = ms.filter(x => x.piece[1] === ov[1] && C.sqName(x.to) === ov[4] && (!ov[2] || C.sqName(x.from)[0] === ov[2]) && (!ov[3] || C.sqName(x.from)[1] === ov[3]));
      if (hit.length === 1) return hit[0];
    }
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
    if (/^[0Oo]-[0Oo](-[0Oo])?$/.test(t.replace(/\+$/, ''))) return t.replace(/[0o]/g, 'O');
    t = t.replace(/^[O0](?=x?[a-h][1-8])/, 'Q');
    // keep the move up to its last square (and a promotion on the last rank); after that come only
    // marks such as "?!", "N" for a novelty, "↑" or "±"
    const core = /^(.*[a-h][1-8](?:(?<=[18])=?[QRBN])?)(.*)$/.exec(t);
    if (core && core[2] && !/^[a-h][1-8]/.test(core[2])) t = core[1] + (/[+#]/.test(core[2]) ? '+' : '');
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
  let GUESS = true; // off for exact text (a PDF's text layer): there a word that isn't legal is the book's, not a smudge
  function nearMoves(p, w) {
    if (!GUESS) return [];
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
  function extract(text, startFen, opts) {
    const g0 = GUESS; GUESS = !(opts && opts.exact);
    try { return extract1(text, startFen); } finally { GUESS = g0; }
  }
  function extract1(text, startFen) {
    const t = String(text);
    if (/\[\s*(Event|White|FEN)\s+"/.test(t)) { // a real PGN: read it as one
      const r = play(t, startFen);
      return { start: r.start, moves: r.moves, stop: r.error ? r.error.token : null, end: r.end, cost: 0 };
    }
    const list = items(t), p0 = C.parse(startFen || C.START);
    const a = follow(list, p0), b = list.some(x => x.n) ? null : bare(list, p0);
    return [a, b].filter(Boolean).sort((x, y) => quality(y) - quality(x))[0] || { start: C.fen(p0), moves: [], stop: null, end: p0, cost: 0 };
  }

  /* ---------- ChessBase-style opening tables ----------
     "1.d4 Nf6 … 5.Bg2 Nc6" on top, a header of move numbers (6 7 8 … 14), numbered rows below it with
     White's move over Black's in each cell, ". . ." for "same as the row above", and small footnote
     numbers whose notes (on this and the next pages) give alternatives to the marked move.
     Input: PDF text items per page, each { s, x, y, h } (y grows upwards, h = font size). */
  const EX = { exact: true };
  function table(pages) {
    const P0 = pages[0].filter(i => i.s && i.s.trim());
    if (!P0.length) return null;
    const sizes = {}; P0.forEach(i => { const k = Math.round(i.h); sizes[k] = (sizes[k] || 0) + 1; });
    const H = +Object.entries(sizes).sort((a, b) => b[1] - a[1])[0][0];
    const big = i => i.h >= H * .8, small = i => i.h < H * .75;
    const num = i => /^\d{1,2}$/.test(i.s.trim());
    // header: 3+ consecutive move numbers on one line
    let head = null;
    const ys = [...new Set(P0.filter(i => big(i) && num(i)).map(i => Math.round(i.y)))];
    for (const y of ys) {
      const row = P0.filter(i => big(i) && num(i) && Math.abs(i.y - y) < 2).sort((a, b) => a.x - b.x);
      if (row.length >= 3 && row.every((c, k) => k === 0 || +c.s - +row[k - 1].s === 1)) { head = row; break; }
    }
    if (!head) return null;
    const hy = head[0].y, cols = head.map(c => ({ n: +c.s, x: c.x })), gap = (cols.at(-1).x - cols[0].x) / Math.max(1, cols.length - 1);
    const mainText = P0.filter(i => i.y > hy + 2 && i.y < hy + 60).sort((a, b) => b.y - a.y || a.x - b.x).map(i => i.s).join(' ');
    // row labels: big numbers left of the first column
    const labels = P0.filter(i => big(i) && num(i) && i.y < hy - 2 && i.x < cols[0].x - gap * .25).sort((a, b) => b.y - a.y);
    if (!labels.length) return null;
    const step = labels.length > 1 ? (labels[0].y - labels.at(-1).y) / (labels.length - 1) : 50;
    const rows = labels.map((l, r) => {
      const top = l.y + step * .3, bot = l.y - step * .7;
      const band = P0.filter(i => i.y <= top && i.y > bot && i.x > cols[0].x - gap * .25 && i.x < cols.at(-1).x + gap * .75);
      const cells = {};
      const colOf = x => { let b = null; cols.forEach(c => { if (!b || Math.abs(c.x - x) < Math.abs(b.x - x)) b = c; }); return Math.abs(b.x - x) < gap * .45 ? b.n : null; };
      const words = band.filter(i => big(i));
      words.forEach(i => { const c = colOf(i.x); if (c == null) return; const side = i.y >= l.y - step * .15 ? 'w' : 'b'; (cells[c] = cells[c] || {})[side] = { s: i.s.trim(), x: i.x, y: i.y }; });
      // footnote numbers: small, raised, just right of a move
      band.filter(i => small(i) && num(i)).forEach(f => {
        let best = null;
        Object.entries(cells).forEach(([c, cl]) => ['w', 'b'].forEach(sd => { const w = cl[sd]; if (w && w.x <= f.x + 2 && Math.abs(w.y - (f.y - H * .35)) < H * .4 && (!best || w.x > best.w.x)) best = { c: +c, sd, w }; }));
        if (best) best.w.note = +f.s;
      });
      return { n: +l.s, cells };
    });
    // fill ". . ." from the row above
    const same = s => s.replace(/\s/g, '') === '...';
    rows.forEach((r, k) => cols.forEach(c => ['w', 'b'].forEach(sd => {
      const cell = r.cells[c.n] && r.cells[c.n][sd];
      if (cell && same(cell.s)) { const up = k && rows[k - 1].cells[c.n] && rows[k - 1].cells[c.n][sd]; r.cells[c.n][sd] = up ? Object.assign({}, up, { note: cell.note }) : null; }
    })));
    // the main line
    const main = extract(mainText, null, EX);
    if (!main.moves.length) return null;
    const mainEnd = main.end;
    // each row as a line; remember which ply each footnote is on
    const notesAt = {}, lines = [];
    rows.forEach(r => {
      let txt = '';
      for (const c of cols) {
        const cl = r.cells[c.n] || {}, w = cl.w, b = cl.b;
        if (!w && !b) break;
        txt += w ? ` ${c.n}.${w.s}` : ` ${c.n}...`;
        if (b) txt += ' ' + b.s;
        if (!b) break;
      }
      const res = extract(txt, C.fen(mainEnd), EX), tr = tree(txt, C.fen(mainEnd));
      if (tr.length === res.moves.length) res.moves = tr; // same moves, with their marks ("Bd7?!", "a5N")
      const all = main.moves.concat(res.moves);
      // where this row leaves the row above it, for telling the lines apart
      const prev = lines.at(-1); let split = main.moves.length;
      if (prev) while (split < all.length && prev.moves[split] && prev.moves[split].san === all[split].san) split++;
      lines.push({ label: 'Line ' + r.n, start: main.start, moves: all, branch: main.moves.length, split: Math.min(split, all.length - 1), stop: res.stop });
      // footnote → ply in this line (first row that shows it wins)
      for (const c of cols) ['w', 'b'].forEach(sd => {
        const cl = r.cells[c.n] && r.cells[c.n][sd]; if (!cl || !cl.note || notesAt[cl.note]) return;
        const ply = main.moves.length + (c.n - mainEnd.full) * 2 + (sd === 'b' ? 1 : 0) - (mainEnd.turn === 'b' ? 1 : 0);
        if (ply < all.length) notesAt[cl.note] = { line: lines.length - 1, ply, san: all[ply].san, full: c.n, sd };
      });
    });
    // the notes: a small number then text, on this page below the table and on the next pages
    const noteText = {}; let cur = null;
    const tableBottom = labels.at(-1).y - step * .7;
    pages.forEach((pg, k) => {
      const top = Math.max(...pg.map(i => i.y)); // the running header ("ChessBase … Printout, … 2")
      pg.forEach(i => {
      if (k === 0 && i.y > tableBottom) return;
      if (i.y > top - 3) return;
      const t = (i.s || '').replace(/[\uE000-\uF8FF\u0000-\u001F]/g, '').trim(); if (!t) return;
      if (small(i) && /^\d{1,3}$/.test(t)) { cur = +t; noteText[cur] = ''; return; }
      if (cur != null) noteText[cur] += ' ' + t;
      });
    });
    const notes = [];
    Object.keys(notesAt).map(Number).sort((a, b) => a - b).forEach(n => {
      const at = notesAt[n], base = lines[at.line], txt = noteText[n]; if (!txt) return;
      // usually an alternative to the marked move; otherwise it carries on after it
      const mv = base.moves[at.ply], after = base.moves[at.ply + 1] ? base.moves[at.ply + 1].before : C.make(mv.before, mv.m);
      const nl = noteLines(txt, base.moves, at.ply);
      if (!nl.lines.length) return;
      const from = nl.mode === 'instead' ? at.ply : at.ply + 1, mark = at.full + (at.sd === 'w' ? '.' : '...') + at.san;
      nl.lines.forEach((p, k) => notes.push({
        label: `Note ${n}${p.names.length ? ' › ' + p.names.join(' › ') : `: ${from === at.ply ? 'instead of' : 'after'} ${mark}`}`,
        group: `Note ${n} (${from === at.ply ? 'instead of' : 'after'} ${mark})`, start: base.start, moves: p.moves, branch: k > 0 ? Math.max(0, p.at) : from, note: n, sub: k > 0
      }));
    });
    // the whole printout as one PGN: main line, the table's lines, every note and every variation in them
    const all = treeOf(lines.concat(notes).map(l => l.moves));
    const pgn = pgnTree(all, { Event: 'Opening table', Annotator: 'Read by MoonChess' });
    return { main, lines, notes, pgn, tree: all, cols: cols.length, rows: rows.length, end: mainEnd };
  }

  /* ---------- notes with variations: "15...Qb2? [ 15...Qe5 16.Qa3+ ( 16.Na3 Qd5; 16.Nd2 Qd5! ) 16...c5 ]" ----------
     A bracket is an alternative to the move just before it; ";" starts another alternative to that same move.
     Moves are only taken where the numbering says a move is due (or as Black's reply straight after White's),
     so the commentary around them isn't read as moves. Exact text only: no guessing. */
  // annotation marks after a move: "?!", "N" (novelty), "±", "+-", "↑" …
  const NAG_SYM = ['!!', '??', '!?', '?!', '!', '?', '+-', '-+', '±', '∓', '⩲', '⩱', '=', '∞', '↑', '→', '⇆', '△', 'N', '⊕', '⨀', '□'];
  const isNag = w => /^(?:[!?]{1,2}|\+-|-\+|[±∓⩲⩱=∞↑→⇆△⊕⨀□]|N)+$/.test(w) && !/^[!?]*N[!?]*N/.test(w);
  function nagsOf(word) { // the marks written straight after the move in one word, e.g. "Qxd4?!N"
    const m = /^(?:.*[a-h][1-8](?:(?<=[18])=?[QRBN])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?(.*)$/.exec(String(word).replace(/[♔♚♕♛♖♜♗♝♘♞]/g, c => FIG[c]));
    return m && m[1] && isNag(m[1]) ? m[1] : '';
  }
  function treeTokens(text) {
    const s = String(text).replace(/…/g, '...').replace(/[–—−]/g, '-').replace(/ /g, ' ')
      .replace(/\{([^}]*)\}/g, (a, c) => ' \u0001' + c.replace(/\s+/g, '\u0002') + ' ').replace(/([()[\];])/g, ' $1 ');
    const out = [];
    for (let w of s.split(/\s+/)) {
      if (!w) continue;
      if (w[0] === '\u0001') { const c = w.slice(1).replace(/\u0002/g, ' ').trim(); if (c) out.push({ w: c, comment: 1 }); continue; } // a PGN {comment}
      if (w === '(' || w === '[') { out.push({ open: 1 }); continue; }
      if (w === ')' || w === ']') { out.push({ close: 1 }); continue; }
      if (w === ';') { out.push({ semi: 1 }); continue; }
      if (/^\$\d+$/.test(w)) { out.push({ nag: NAG_NUM[w.slice(1)] || '' }); continue; }
      const a = /^(\d{1,3})(\.\.\.|\.)(.*)$/.exec(w);
      if (a) { out.push({ n: +a[1], black: a[2].length > 1 }); w = a[3]; if (!w) continue; }
      out.push({ w });
    }
    return out;
  }
  const NAG_NUM = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!', 10: '=', 13: '∞', 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+-', 19: '-+', 32: '⇆', 36: '↑', 40: '→', 132: '⇆', 140: '△', 146: 'N' };
  const addTo = (x, k, t) => { x[k] = x[k] ? x[k] + ' ' + t : t; };
  // one sequence of moves with its variations, until ")" / "]" / ";" or the end. Commentary is kept as
  // comments on the move before it (or before the first move); marks such as "?!" and "±" are kept too.
  function seq(tok, i, pos0, top) {
    const moves = []; let pos = pos0, due = null, dueAt = -1, adj = false, pre = '';
    const say = t => { const last = moves.at(-1); if (last) addTo(last, 'comment', t); else pre = pre ? pre + ' ' + t : t; };
    while (i < tok.length) {
      const t = tok[i];
      if (t.close || t.semi) return { moves, pre, i: i + 1, end: t.close ? 'close' : 'semi', pos };
      if (t.open) {
        const last = moves.at(-1); i++;
        for (;;) {
          let r = last ? seq(tok, i, last.before) : null;
          if (last && !r.moves.length) { const r2 = seq(tok, i, pos); if (r2.moves.length) { r = r2; r.after = true; } }
          if (!r) r = seq(tok, i, pos);
          if (r.moves.length && last) { if (r.pre) r.moves[0].pre = r.pre; (r.after ? (last.after = last.after || []) : (last.vars = last.vars || [])).push(r.moves); }
          else if (r.pre) say(r.pre); // a bracket of commentary only
          i = r.i; if (r.end !== 'semi') break;
        }
        due = null; adj = false; continue;
      }
      if (t.n) { due = t; dueAt = i; i++; continue; }
      i++;
      // at the top of a note, a numbered move that doesn't fit here belongs somewhere earlier
      // (after a reference game, the note goes back to its own line): hand it back to be placed
      if (top && due && t.w && !(due.n === pos.full && due.black === (pos.turn === 'b') && exactMove(pos, t.w)) && /[a-hO0]/.test(t.w) && /^[KQRBNa-hO0]/.test(tidy(t.w)))
        return { moves, pre, i: dueAt, end: 'resync', pos };
      if (t.nag != null) { const last = moves.at(-1); if (last && t.nag) addTo(last, 'nag', t.nag); continue; }
      if (t.comment) { say(t.w); continue; }
      const black = pos.turn === 'b';
      // Black's reply after a comment, unnumbered ("87.Kd5 {…} Rh2 88.Nf6+"): only when the next numbered move fits after it
      let after = false;
      if (!due && !adj && black && moves.length && moves.at(-1).before.turn === 'w') {
        const e = exactMove(pos, t.w), nx = tok[i], nw = tok[i + 1];
        if (e && nx && nx.n === pos.full + 1 && !nx.black && nw && nw.w && exactMove(C.make(pos, e.m), nw.w)) after = true;
      }
      if ((due && due.n === pos.full && due.black === black) || adj || after) {
        const e = exactMove(pos, t.w);
        if (e) { const x = { m: e.m, san: C.san(pos, e.m), uci: C.uci(e.m), before: pos }, g = nagsOf(t.w); if (g) x.nag = g; moves.push(x); adj = !black; pos = C.make(pos, e.m); due = null; continue; }
      }
      if (isNag(t.w) && moves.length) { addTo(moves.at(-1), 'nag', t.w); continue; }
      if (!/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t.w)) say((due ? due.n + (due.black ? '...' : '.') : '') + t.w); // keep the move number in text that couldn't be played
      if (isWord(t)) { adj = false; due = null; }
    }
    return { moves, pre, i, end: 'eof', pos };
  }
  function tree(text, fen) { const r = seq(treeTokens(text), 0, C.parse(fen || C.START)); if (r.pre && r.moves[0]) r.moves[0].pre = r.pre; return r.moves; }

  // a whole note as full lines from the start. base: the table line it hangs on; ply: the marked move.
  // Each part of the note is placed where its first numbered move fits: the latest moves read first,
  // then the table line; moves that fit nowhere stay as text.
  function noteLines(text, base, ply) {
    const tok = treeTokens(text), out = [], known = []; let lastMain = null;
    const lab = y => y.before.full + (y.before.turn === 'w' ? '.' : '...') + y.san;
    const endOf = L => L.length ? C.make(L.at(-1).before, L.at(-1).m) : null;
    base.forEach((x, k) => known.push({ pos: x.before, prefix: base.slice(0, k) }));
    known.push({ pos: endOf(base), prefix: base });
    const learn = lines => lines.forEach(L => { L.moves.forEach((x, k) => known.push({ pos: x.before, prefix: L.moves.slice(0, k) })); known.push({ pos: endOf(L.moves), prefix: L.moves }); });
    // the first part: an alternative to the marked move, or what follows it
    let prefix = base.slice(0, ply), pos = base[ply].before, i = 0, mode = 'instead', names = [];
    let r = seq(tok, 0, pos, true);
    if (!r.moves.length) { const r2 = seq(tok, 0, endOf(base.slice(0, ply + 1)), true); if (r2.moves.length) { r = r2; prefix = base.slice(0, ply + 1); mode = 'after'; } }
    if (r.pre && r.moves[0]) r.moves[0].pre = r.pre;
    for (let guard = 0; guard < 500; guard++) {
      if (r.moves.length) { const ls = paths(r.moves, prefix, names, []); out.push(...ls); learn(ls); lastMain = ls[0]; }
      if (r.end !== 'resync') { if (r.end === 'eof' || r.i >= tok.length) break; i = r.i; } // a stray bracket: go on where we were
      else {
        const a = tok[r.i], w = tok[r.i + 1];
        // every place it could go; keep the one where the most of what follows can be played
        let best = null; const seen = new Set();
        for (let k = known.length - 1; k >= 0; k--) {
          const q = known[k]; if (!q.pos || q.pos.full !== a.n || (q.pos.turn === 'b') !== a.black) continue;
          const key = C.fen(q.pos) + '|' + q.prefix.length; if (seen.has(key) || !exactMove(q.pos, w.w)) continue; seen.add(key);
          const t = seq(tok, r.i, q.pos, true), score = t.moves.length + t.moves.reduce((n, x) => n + (x.vars ? x.vars.length : 0), 0);
          if (!best || score > best.score) best = { q, t, score };
        }
        const last = r.moves.length ? r.moves.at(-1) : out.length ? out.at(-1).moves.at(-1) : null;
        if (r.pre && !r.moves.length && last) addTo(last, 'comment', r.pre);
        if (!best) { if (last) addTo(last, 'comment', a.n + (a.black ? '...' : '.') + w.w); i = r.i + 2; }
        else { prefix = best.q.prefix; pos = best.q.pos; i = r.i; names = [a.n + (a.black ? '...' : '.') + best.t.moves[0].san]; r = best.t; continue; }
      }
      // carry on from where the last part ended
      if (lastMain) { prefix = lastMain.moves; pos = endOf(lastMain.moves); }
      r = seq(tok, i, pos, true);
    }
    return { lines: out, mode };
  }

  // every line through a tree: [{ moves, path: [labels of the variations taken] }]
  function paths(moves, prefix, names, out) {
    out.push({ moves: prefix.concat(moves), names, at: prefix.length });
    moves.forEach((x, k) => {
      const lab = y => y.before.full + (y.before.turn === 'w' ? '.' : '...') + y.san;
      (x.vars || []).forEach(v => paths(v, prefix.concat(moves.slice(0, k)), names.concat(lab(v[0])), out));
      (x.after || []).forEach(v => paths(v, prefix.concat(moves.slice(0, k + 1)), names.concat(lab(v[0])), out));
    });
    return out;
  }

  // many lines merged into one tree; the first line through each point is its main line
  function treeOf(lines) {
    const root = { kids: [], start: null }; let id = 0;
    lines.forEach(L => {
      let n = root;
      L.forEach(x => {
        let c = n.kids.find(k => k.san === x.san);
        if (!c) { c = { id: ++id, san: x.san, m: x.m, before: x.before, kids: [], parent: n === root ? null : n }; n.kids.push(c); }
        ['nag', 'comment', 'pre'].forEach(k => { if (x[k] && !c[k]) c[k] = x[k]; });
        n = c;
      });
      if (!root.start && L[0]) root.start = C.fen(L[0].before);
    });
    root.size = id;
    return root;
  }
  // a tree written out as PGN, with variations, marks and comments
  const NAG_OUT = { '!': '!', '?': '?', '!!': '!!', '??': '??', '!?': '!?', '?!': '?!', '=': '$10', '∞': '$13', '⩲': '$14', '⩱': '$15', '±': '$16', '∓': '$17', '+-': '$18', '-+': '$19', '↑': '$36', '→': '$40', '⇆': '$132', '△': '$140', 'N': '$146' };
  function nagPgn(g) { if (!g) return ''; const out = []; let rest = g.replace(/\s+/g, ''); while (rest) { const k = Object.keys(NAG_OUT).sort((a, b) => b.length - a.length).find(x => rest.startsWith(x)); if (!k) { rest = rest.slice(1); continue; } out.push(NAG_OUT[k]); rest = rest.slice(k.length); } return out.map(x => /^\$/.test(x) ? ' ' + x : x).join(''); }
  function pgnTree(root, tags) {
    const num = (p, force) => p.turn === 'w' ? p.full + '. ' : force ? p.full + '... ' : '';
    const cm = t => t ? ' {' + t.replace(/[{}]/g, '') + '}' : '';
    const mv = (n, force) => (n.pre ? '{' + n.pre.replace(/[{}]/g, '') + '} ' : '') + num(n.before, force || !!n.pre) + n.san + nagPgn(n.nag) + cm(n.comment) + ' ';
    const go = (n, force) => {
      let s = '';
      while (n.kids.length) {
        const [main, ...alts] = n.kids;
        s += mv(main, force);
        alts.forEach(a => { s += '(' + (mv(a, true) + go(a, !!a.comment)).trim() + ') '; });
        force = alts.length > 0 || !!main.comment; n = main;
      }
      return s;
    };
    const start = root.start || C.START;
    const t = Object.assign({ Event: 'MoonChess import', Result: '*' }, tags || {});
    if (start !== C.START) { t.SetUp = '1'; t.FEN = start; }
    return Object.entries(t).map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n') + '\n\n' + go(root, true).replace(/\s+/g, ' ').trim() + ' ' + t.Result + '\n';
  }
  const pgnOf = (lines, tags) => pgnTree(treeOf(lines), tags);

  root.PGN = { fromSan, tokens, play, toPgn, extract, items, quality, table, tree, paths, pgnOf, treeOf, pgnTree, isNag, noteLines };
})(typeof window !== 'undefined' ? window : globalThis);
