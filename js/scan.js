/* MoonChess — read a chess position from a picture or a PDF page.
   1. Find the board (grid-line search, which you can adjust by hand).
   2. Read each square: empty or not, white or black, and which piece, by comparing its outline
      with outlines drawn from reference pieces.
   3. Show the result on an editable board so every square can be checked before it is used. */
{
const M = window.MC, C = M.C, esc = M.esc, P = window.PGN;
const $ = id => document.getElementById(id);
const TYPES = 'KQRBNP';
const NAME = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };
const S = 48, G = 16; // pixels per square while reading; outline grid size

/* ---------------- loading pictures and PDF pages ---------------- */
function loadPdfLib() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'js/vendor/pdfjs/pdf.min.js';
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/vendor/pdfjs/pdf.worker.min.js'; res(window.pdfjsLib); };
    s.onerror = () => rej(new Error('pdf')); document.head.appendChild(s);
  });
}
async function openPdf(file) { const lib = await loadPdfLib(); return lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }
async function pdfPage(doc, n) {
  const page = await doc.getPage(n), v0 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(3, 1800 / Math.max(v0.width, v0.height)) });
  const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: cx, viewport: vp }).promise; return cv;
}
function imageCanvas(src) {
  return new Promise((res, rej) => {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src), im = new Image();
    im.onload = () => {
      const k = Math.min(1800 / Math.max(im.width, im.height), Math.max(1, 640 / Math.min(im.width, im.height)), 3);
      const cv = document.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.imageSmoothingQuality = 'high'; cx.drawImage(im, 0, 0, cv.width, cv.height);
      if (typeof src !== 'string') URL.revokeObjectURL(url); res(cv);
    };
    im.onerror = () => { if (typeof src !== 'string') URL.revokeObjectURL(url); rej(new Error('img')); };
    im.src = url;
  });
}

/* ---------------- finding the board ---------------- */
function lum(cv, w, h) {
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = .299 * d[j] + .587 * d[j + 1] + .114 * d[j + 2];
  return g;
}
function boxBlur(a, w, h) { const o = new Float32Array(a.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) { s += a[Y * w + X]; c++; } } o[y * w + x] = s / c; } return o; }
/* best set of 9 evenly spaced lines along one axis */
function fitLines(p, n) {
  const mean = p.reduce((a, b) => a + b, 0) / n || 1, at = x => { const i = Math.round(x); return Math.max(p[i - 1] || 0, p[i] || 0, p[i + 1] || 0); };
  let best = { s: 0, o: 0, per: n / 8 };
  for (let per = Math.max(6, n / 40); per <= n / 7.95; per += .5)
    for (let o = 0; o + 8 * per < n; o++) {
      let s = 0, lo = Infinity;
      for (let k = 0; k <= 8; k++) { const v = at(o + k * per); s += v; if (k > 0 && k < 8) lo = Math.min(lo, v); }
      s = (s / 9 + lo) / 2 / mean * (1 + per * 8 / n * .35);
      if (s > best.s) best = { s, o, per };
    }
  return best;
}
function findBoard(src) {
  const k = Math.min(1, 700 / Math.max(src.width, src.height)), w = Math.max(16, Math.round(src.width * k)), h = Math.max(16, Math.round(src.height * k));
  const sm = document.createElement('canvas'); sm.width = w; sm.height = h; sm.getContext('2d').drawImage(src, 0, 0, w, h);
  const g = boxBlur(boxBlur(lum(sm, w, h), w, h), w, h);
  // integral image for fast averages
  const W = w + 1, I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row; } }
  const avg = (x0, y0, x1, y1) => { x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(w, Math.round(x1)); y1 = Math.min(h, Math.round(y1)); const a = (x1 - x0) * (y1 - y0); return a > 0 ? (I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) / a : 0; };
  // how strongly an 8×8 grid at (ox, oy) with square size p alternates light and dark
  const score = (ox, oy, p) => {
    let a = 0, b = 0, m = p * .12;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const v = avg(ox + c * p + m, oy + r * p + m, ox + (c + 1) * p - m, oy + (r + 1) * p - m); if ((r + c) & 1) b += v; else a += v; }
    return Math.abs(a - b) / 32;
  };
  let best = { s: 0 };
  const minP = Math.max(5, Math.min(w, h) / 40), maxP = Math.min(w, h) / 8;
  for (let p = minP; p <= maxP; p *= 1.04) {
    const st = Math.max(1, p / 4);
    for (let oy = 0; oy + 8 * p <= h; oy += st) for (let ox = 0; ox + 8 * p <= w; ox += st) { const v = score(ox, oy, p) * (1 + p / maxP * .08); if (v > best.s) best = { s: v, ox, oy, p }; }
  }
  if (best.s) { // fine-tune position and size
    for (let pass = 0; pass < 3; pass++) {
      const b0 = Object.assign({}, best), dp = b0.p * .05, dd = b0.p / 4;
      for (let p = b0.p - dp; p <= b0.p + dp; p += Math.max(.25, dp / 6))
        for (let oy = b0.oy - dd; oy <= b0.oy + dd; oy += .5) for (let ox = b0.ox - dd; ox <= b0.ox + dd; ox += .5) {
          if (ox < -1 || oy < -1 || ox + 8 * p > w + 1 || oy + 8 * p > h + 1) continue;
          const v = score(ox, oy, p) * (1 + p / maxP * .08); if (v > best.s) best = { s: v, ox, oy, p };
        }
    }
  }
  if (best.s > 18) { // snap to the real square edges
    const x0 = Math.max(0, Math.floor(best.ox - best.p)), x1 = Math.min(w - 1, Math.ceil(best.ox + 9 * best.p)), y0 = Math.max(0, Math.floor(best.oy - best.p)), y1 = Math.min(h - 1, Math.ceil(best.oy + 9 * best.p));
    const cp = new Float32Array(w), rp = new Float32Array(h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * w + x; cp[x] += Math.abs(g[i + 1] - g[i]); rp[y] += Math.abs(g[i + w] - g[i]); }
    const pk = (pr, v) => { const i = Math.round(v); return Math.max(pr[i - 1] || 0, pr[i] || 0, pr[i + 1] || 0); };
    const line = (pr, o, p) => { let t = 0; for (let j = 0; j <= 8; j++) t += pk(pr, o + j * p); return t; };
    let bb = { v: -1 };
    for (let p = best.p * .95; p <= best.p * 1.05; p += .25) for (let d = -best.p / 3; d <= best.p / 3; d += .5) {
      const vx = line(cp, best.ox + d, p); if (vx > bb.v) bb = { v: vx, ox: best.ox + d, p };
    }
    let by = { v: -1 };
    for (let d = -best.p / 3; d <= best.p / 3; d += .5) { const vy = line(rp, best.oy + d, bb.p); if (vy > by.v) by = { v: vy, oy: best.oy + d }; }
    best = Object.assign(best, { ox: bb.ox, oy: by.oy, p: bb.p });
  }
  const ok = best.s > 18;
  const r = ok ? { x: best.ox / k, y: best.oy / k, w: 8 * best.p / k, h: 8 * best.p / k }
    : (() => { const m = Math.min(src.width, src.height) * .9; return { x: (src.width - m) / 2, y: (src.height - m) / 2, w: m, h: m }; })();
  return { r, ok, s: best.s };
}

/* ---------------- reading one square ---------------- */
function blur(a, n) { const o = new Float32Array(a.length); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) { s += a[Y * n + X]; c++; } } o[y * n + x] = s / c; } return o; }
function median(v) { v.sort((a, b) => a - b); return v[v.length >> 1]; }
/* L: raw brightness of one S×S square. Returns null when empty, else outline features. */
function analyse(L, forceBg, edge) {
  const n = S, Lb = blur(blur(L, n), n), cs = [];
  if (forceBg != null) cs.push(forceBg);
  else for (const [cx, cy] of [[6, 6], [n - 11, 6], [6, n - 11], [n - 11, n - 11]]) for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) cs.push(Lb[(cy + y) * n + cx + x]);
  const bg = median(cs), mask = new Uint8Array(n * n);
  // how busy the square's own background is (plain colour, or hatching in printed books)
  let rlo = 255, rhi = 0;
  if (forceBg != null) { rlo = rhi = forceBg; } else for (const [cx, cy] of [[6, 6], [n - 11, 6], [6, n - 11], [n - 11, n - 11]]) for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) { const v = L[(cy + y) * n + cx + x]; rlo = Math.min(rlo, v); rhi = Math.max(rhi, v); }
  const raw = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) raw[i] = Math.abs(Lb[i] - bg) > 26 || (rhi - rlo < 60 && (L[i] < rlo - 60 || L[i] > rhi + 60)) ? 1 : 0;
  // thicken by one pixel so thin outlines have no gaps
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let v = 0; for (let dy = -1; dy <= 1 && !v; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n && raw[Y * n + X]) { v = 1; break; } } mask[y * n + x] = v; }
  const mg = forceBg != null ? 1 : 4, cz = 10;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (x < mg || y < mg || x >= n - mg || y >= n - mg) mask[y * n + x] = 0;
    // coordinates are printed in the corners of edge squares
    else if (edge && (x < cz || x >= n - cz) && (y < cz || y >= n - cz)) mask[y * n + x] = 0;
  }
  // the outside is everything reachable from the edge without crossing the piece's outline
  const out = new Uint8Array(n * n), st = [];
  for (let i = 0; i < n; i++) st.push(i, (n - 1) * n + i, i * n, i * n + n - 1);
  while (st.length) { const i = st.pop(); if (out[i] || mask[i]) continue; out[i] = 1; const x = i % n, y = (i / n) | 0; if (x > 0) st.push(i - 1); if (x < n - 1) st.push(i + 1); if (y > 0) st.push(i - n); if (y < n - 1) st.push(i + n); }
  // keep the largest solid blob (drops coordinate letters and specks)
  const lab = new Int32Array(n * n); let best = 0, bestN = 0, id = 0;
  for (let s0 = 0; s0 < n * n; s0++) {
    if (out[s0] || lab[s0]) continue; id++; let cnt = 0; const q = [s0]; lab[s0] = id;
    while (q.length) { const i = q.pop(); cnt++; const x = i % n, y = (i / n) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, y > 0 ? i - n : -1, y < n - 1 ? i + n : -1]) if (j >= 0 && !out[j] && !lab[j]) { lab[j] = id; q.push(j); } }
    if (cnt > bestN) { bestN = cnt; best = id; }
  }
  const area = bestN / (n * n);
  if (area < .07) return null;
  let x0 = n, y0 = n, x1 = 0, y1 = 0, dark = 0, sum = 0;
  const inn = i => { const x = i % n, y = (i / n) | 0; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= n || Y >= n || lab[Y * n + X] !== best) return false; } return true; };
  for (let i = 0; i < n * n; i++) if (lab[i] === best) { const x = i % n, y = (i / n) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); if (inn(i)) { sum++; if (L[i] < 105) dark++; } }
  if (!sum) { for (let i = 0; i < n * n; i++) if (lab[i] === best) { sum++; if (L[i] < 105) dark++; } }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  if (bw < n * .18 || bh < n * .22) return null;
  // shape on a G×G grid, scaled by the larger side and centred
  const f = new Float32Array(G * G), sc = Math.max(bw, bh) / G, ox = (G * sc - bw) / 2, oy = (G * sc - bh) / 2;
  for (let i = 0; i < n * n; i++) if (lab[i] === best) { const gx = Math.min(G - 1, Math.floor((i % n - x0 + ox) / sc)), gy = Math.min(G - 1, Math.floor((((i / n) | 0) - y0 + oy) / sc)); f[gy * G + gx] += 1 / (sc * sc); }
  for (let i = 0; i < f.length; i++) f[i] = Math.min(1, f[i]);
  return { f, area, w: bw / n, h: bh / n, black: dark / sum > .5 };
}
function dist(a, t) { let d = 0; for (let i = 0; i < G * G; i++) d += Math.abs(a.f[i] - t.f[i]); return d / (G * G) + Math.abs(a.w / a.h - t.w / t.h) * .25 + (a.rh != null && t.rh != null ? Math.abs(a.rh - t.rh) * .9 : 0); }
const relHeights = list => { const hs = list.filter(Boolean).map(x => x.h).sort((p, q) => q - p); const top = hs.length ? hs[Math.min(1, hs.length - 1)] : 1; list.forEach(x => { if (x) x.rh = Math.min(1.1, x.h / top); }); };

/* ---------------- reference outlines ---------------- */
let TPL = null;
async function templates() {
  if (TPL) return TPL;
  TPL = [];
  const cv = document.createElement('canvas'); cv.width = cv.height = S; const cx = cv.getContext('2d', { willReadFrequently: true });
  let set = [];
  const add = (t, draw) => { cx.fillStyle = '#fff'; cx.fillRect(0, 0, S, S); draw(); const a = analyse(lum(cv, S, S), 255); if (a) set.push(Object.assign(a, { t })); };
  const done = () => { relHeights(set); TPL.push(...set); set = []; };
  const img = src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  for (const c of 'wb') { const ims = {}; for (const t of TYPES) ims[t] = await img('img/pieces/' + c + t + '.svg');
    for (const z of [.95, .8]) { for (const t of TYPES) if (ims[t]) add(t, () => cx.drawImage(ims[t], S * (1 - z) / 2, S * (1 - z) / 2, S * z, S * z)); done(); } }
  const glyph = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  for (const fam of ['"Noto Sans Symbols 2"', '"Segoe UI Symbol"', '"DejaVu Sans"', 'serif'])
    { for (const t of TYPES) add(t, () => { cx.fillStyle = '#000'; cx.font = `${S * .82}px ${fam}`; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(glyph[t] + '︎', S / 2, S * .52); }); done(); }
  return TPL;
}

/* ---------------- reading the whole board ---------------- */
async function readBoard(src, r) {
  const tpl = await templates(), N = 8 * S;
  const bc = document.createElement('canvas'); bc.width = bc.height = N;
  const bx = bc.getContext('2d', { willReadFrequently: true }); bx.imageSmoothingQuality = 'high'; bx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, N, N);
  const all = lum(bc, N, N), cells = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const L = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) L[y * S + x] = all[(row * S + y) * N + col * S + x];
    const a = analyse(L, null, row === 0 || row === 7 || col === 0 || col === 7); if (a) Object.assign(a, { row, col });
    cells.push(a);
  }
  relHeights(cells);
  cells.forEach((a, k) => {
    if (!a) return;
    const per = {}; for (const t of tpl) { const d = dist(a, t); if (per[t.t] == null || d < per[t.t]) per[t.t] = d; }
    const rank = Object.entries(per).sort((x, y) => x[1] - y[1]);
    cells[k] = { c: a.black ? 'b' : 'w', per, t: rank[0][0], conf: rank.length > 1 ? (rank[1][1] - rank[0][1]) / rank[1][1] : 1, row: a.row, col: a.col };
  });
  // white usually sits at the bottom; if most white pieces are near the top, the diagram is from Black's side
  const avg = c => { const v = cells.filter(x => x && x.c === c).map(x => x.row); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 3.5; };
  const flipped = avg('w') < avg('b') - .5;
  return fix(cells, flipped);
}
/* turn the readings into a legal-looking position: one king each, no pawns on the first or last rank */
function fix(cells, flipped) {
  const b = new Array(64).fill(null), unsure = new Set(), at = [];
  cells.forEach((x, k) => { if (!x) return; let row = (k / 8) | 0, col = k % 8; if (flipped) { row = 7 - row; col = 7 - col; } const i = (7 - row) * 8 + col; at[i] = x; b[i] = x.c + x.t; if (x.conf < .08) unsure.add(i); });
  const nextBest = (x, not) => Object.entries(x.per).filter(([t]) => !not.includes(t)).sort((p, q) => p[1] - q[1])[0][0];
  for (const c of 'wb') {
    const ks = b.map((p, i) => p === c + 'K' ? i : -1).filter(i => i >= 0);
    if (ks.length > 1) { ks.sort((i, j) => at[i].per.K - at[j].per.K); ks.slice(1).forEach(i => { b[i] = c + nextBest(at[i], ['K']); unsure.add(i); }); }
    if (!ks.length) { const cand = b.map((p, i) => p && p[0] === c ? i : -1).filter(i => i >= 0).sort((i, j) => at[i].per.K - at[j].per.K)[0]; if (cand != null && at[cand].per.K < at[cand].per[b[cand][1]] * 1.35) { b[cand] = c + 'K'; unsure.add(cand); } }
  }
  for (let i = 0; i < 64; i++) if (b[i] && b[i][1] === 'P' && (i < 8 || i >= 56)) { b[i] = b[i][0] + nextBest(at[i], ['P', 'K']); unsure.add(i); }
  return { b, unsure, flipped };
}
function guessCastle(b) { return { wK: b[4] === 'wK' && b[7] === 'wR', wQ: b[4] === 'wK' && b[0] === 'wR', bK: b[60] === 'bK' && b[63] === 'bR', bQ: b[60] === 'bK' && b[56] === 'bR' }; }
function toFen(b, turn, castle) { return C.fen({ b, turn, castle, ep: null, half: 0, full: 1 }); }
function problems(b, turn) {
  const out = [], n = p => b.filter(x => x === p).length;
  if (n('wK') !== 1) out.push(n('wK') ? 'There are two white kings.' : 'White has no king.');
  if (n('bK') !== 1) out.push(n('bK') ? 'There are two black kings.' : 'Black has no king.');
  if (b.some((p, i) => p && p[1] === 'P' && (i < 8 || i >= 56))) out.push('A pawn is on the first or last rank.');
  if (!out.length) { const p = { b, turn, castle: {}, ep: null }; if (C.inCheck(p, turn === 'w' ? 'b' : 'w')) out.push((turn === 'w' ? 'Black' : 'White') + ' is in check but it\'s ' + (turn === 'w' ? 'White' : 'Black') + '\'s move. Check who is to move.'); }
  return out;
}

/* ---------------- the window ---------------- */
let U = null;
function open(onFen, opts, file) {
  U = { onFen, step: 'pick', src: null, doc: null, page: 1, pages: 1, r: null, found: false, b: null, unsure: new Set(), turn: 'w', castle: {}, tool: 'wK', view: false, msg: '', busy: false, title: (opts && opts.title) || 'Position from a picture or PDF', cta: (opts && opts.cta) || 'Load on the board',
    moves: !!(opts && opts.moves), movesOnly: false, mtext: null, mkey: null, mpgn: '', mn: 0, medited: false, mbusy: false, mmsg: '', mok: true };
  const m = $('modal');
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(U.title)}"><div class="box glass wide" id="scBox"></div></div>`;
  m.querySelector('.modal').addEventListener('click', e => { if (e.target.classList.contains('modal')) close(); });
  document.addEventListener('keydown', esc1); document.addEventListener('paste', onPaste);
  render();
  if (file) takeFile(file);
}
function close() { $('modal').innerHTML = ''; document.removeEventListener('keydown', esc1); document.removeEventListener('paste', onPaste); U = null; }
const esc1 = e => { if (e.key === 'Escape') close(); };
function onPaste(e) { if (!U || U.step !== 'pick') return; const f = [...(e.clipboardData || {}).files || []].find(x => /^image\//.test(x.type)); if (f) { e.preventDefault(); takeFile(f); } }
async function takeFile(f) {
  if (!f) return;
  U.fname = String(f.name || '').replace(/\.[^.]+$/, '');
  U.busy = true; U.msg = ''; render();
  try {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '')) { U.doc = await openPdf(f); U.pages = U.doc.numPages; U.page = 1; U.src = await pdfPage(U.doc, 1); }
    else if (/^image\//.test(f.type) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name || '')) { U.doc = null; U.src = await imageCanvas(f); }
    else throw new Error('type');
    locate();
    // a PDF with opening tables: read the whole thing at once, every page and every variation;
    // the board comes from the moves, so there's no diagram to check
    if (U.moves && U.doc) {
      const u = U, t = await pdfTables(U.doc, (k, n) => mStat(k ? `Reading page ${k} of ${n}…` : `Read all ${n} pages. Working out every variation…`));
      if (U !== u) return;
      if (t) {
        Object.assign(U, { table: t, lineIdx: 0, mtext: 'table', medited: false, mkey: null, mbusy: false, direct: true,
          b: t.end.b.slice(), turn: t.end.turn, castle: Object.assign({}, t.end.castle), unsure: new Set(), view: false, step: 'review' });
        if (U.onFen && U.moves) { handTable(); return; } // straight into the classroom
      }
    }
  } catch (e) { U.msg = e.message === 'type' ? 'Choose a picture (PNG, JPG, WebP) or a PDF.' : e.message === 'pdf' ? 'Couldn\'t open the PDF reader. Check your connection and try again.' : 'Couldn\'t open that file. Try a screenshot or another file.'; U.step = 'pick'; }
  U.busy = false; render();
}
function locate() { const f = findBoard(U.src); U.r = f.r; U.found = f.ok; U.step = 'crop'; U.movesOnly = false; resetMoves(); }
async function goPage(n) { if (!U.doc || n < 1 || n > U.pages) return; U.busy = true; render(); U.page = n; U.src = await pdfPage(U.doc, n); locate(); U.busy = false; render(); }
async function read() {
  U.busy = true; render();
  const res = await readBoard(U.src, U.r);
  Object.assign(U, { b: res.b, unsure: res.unsure, view: res.flipped, turn: 'w', castle: guessCastle(res.b), step: 'review', busy: false });
  U.msg = res.flipped ? 'This diagram looks like it\'s drawn from Black\'s side, so it has been turned around.' : '';
  render();
  if (U.moves && U.doc && U.mtext == null) readMoves(false); // a PDF's text is quick to read, so do it straight away
}
/* ---------------- reading the moves printed on the page ----------------
   PDFs with real text: the text layer, which is exact. Photos and scanned PDFs: Tesseract OCR,
   which runs in this browser (the reader is downloaded once; the picture never leaves the device). */
const OCR_JS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let ocrW = null, ocrLog = null;
function loadOcr() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = OCR_JS; s.onload = () => res(window.Tesseract); s.onerror = () => rej(new Error('ocr')); document.head.appendChild(s); });
}
async function ocrText(cv) {
  const T = await loadOcr();
  if (!ocrW) ocrW = T.createWorker('eng', 1, { logger: m => ocrLog && ocrLog(m) }).catch(e => { ocrW = null; throw e; });
  const w = await ocrW, r = await w.recognize(cv);
  return r.data.text || '';
}
async function pdfItems(doc, n) {
  const tc = await (await doc.getPage(n)).getTextContent();
  return tc.items.map(i => ({ s: i.str || '', x: i.transform[4], y: i.transform[5], h: Math.hypot(i.transform[2], i.transform[3]) }));
}
// ChessBase-style opening tables anywhere in the PDF: every page is read, each table takes the notes on
// the pages after it, and all of them are merged into one tree of moves
async function pdfTables(doc, onPage) {
  const pages = [];
  for (let k = 1; k <= doc.numPages; k++) { pages.push(await pdfItems(doc, k)); onPage && onPage(k, doc.numPages); }
  onPage && onPage(0, doc.numPages); await new Promise(r => setTimeout(r, 30)); // let the message show while the variations are worked out
  const starts = pages.map((p, k) => (P.table([p]) ? k : -1)).filter(k => k >= 0);
  if (!starts.length) return null;
  const parts = starts.map((k, j) => P.table(pages.slice(k, j + 1 < starts.length ? starts[j + 1] : pages.length))).filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) return Object.assign(parts[0], { tables: 1, pages: doc.numPages });
  const lines = [], notes = [];
  parts.forEach((t, j) => {
    const tag = `Table ${j + 1}`;
    t.lines.forEach(l => lines.push(Object.assign({}, l, { label: `${tag} · ${l.label}`, group: `${tag}: lines` })));
    t.notes.forEach(l => notes.push(Object.assign({}, l, { label: `${tag} · ${l.label}`, group: `${tag}: ${l.group}` })));
  });
  const tree = P.treeOf(lines.concat(notes).map(l => l.moves));
  const first = parts.find((t, j) => starts[j] + 1 >= U.page) || parts[0];
  return { main: first.main, end: first.end, lines, notes, tree, pgn: P.pgnTree(tree, { Event: 'Opening tables', Annotator: 'Read by MoonChess' }), tables: parts.length, pages: doc.numPages };
}
async function pdfText(doc, n) {
  const tc = await (await doc.getPage(n)).getTextContent();
  return tc.items.map(i => (i.str || '') + (i.hasEOL ? '\n' : ' ')).join('');
}
// the page without the diagram, so its squares and coordinates aren't read as text
function pageWithoutBoard() {
  const cv = document.createElement('canvas'); cv.width = U.src.width; cv.height = U.src.height;
  const cx = cv.getContext('2d'); cx.drawImage(U.src, 0, 0);
  if (!U.movesOnly && U.r) { const r = U.r, m = r.w * .06; cx.fillStyle = '#fff'; cx.fillRect(r.x - m, r.y - m, r.w + 2 * m, r.h + 2 * m); }
  return cv;
}
function resetMoves() { Object.assign(U, { direct: false, table: null, lineIdx: 0, mgame: false, mtext: null, mkey: null, mpgn: '', mn: 0, medited: false, mbusy: false, mmsg: '', mok: true }); }
function mStat(t) { const e = $('scMStat'); if (e) e.textContent = t; }
async function readMoves(useOcr) {
  if (!U || U.mbusy) return;
  U.mbusy = true; U.mmsg = ''; render();
  const u = U;
  try {
    let text = '';
    U.table = null;
    if (U.doc && !useOcr) {
      const t = await pdfTables(U.doc, (k, n) => mStat(k ? `Reading page ${k} of ${n}…` : `Read all ${n} pages. Working out every variation…`));
      if (U !== u) return;
      if (t) { U.table = t; U.lineIdx = 0; U.mtext = 'table'; U.medited = false; U.mkey = null; U.mbusy = false; ocrLog = null; render(); return; }
      text = await pdfText(U.doc, U.page);
    }
    if (text.replace(/\s/g, '').length < 12) { // a photo, or a scanned PDF with no text layer
      if (!useOcr && !U.doc) useOcr = true;
      if (!useOcr) { if (U !== u) return; U.mbusy = false; U.mtext = ''; U.mmsg = 'This PDF page is a scan, so its text has to be read from the picture.'; U.mok = false; render(); return; }
      ocrLog = m => { if (U !== u) return; mStat(m.status === 'recognizing text' ? `Reading the text… ${Math.round(m.progress * 100)}%` : /load|initializ/.test(m.status) ? 'Getting the text reader ready (downloads once, about 5 MB)…' : 'Reading the text…'); };
      text = await ocrText(pageWithoutBoard());
      if (!text.trim()) text = ' '; // nothing printed: say so rather than show an empty box
    }
    if (U !== u) return;
    U.mtext = text; U.medited = false; U.mkey = null; U.mbusy = false;
  } catch (e) {
    if (U !== u) return;
    U.mbusy = false; U.mok = false;
    U.mmsg = e.message === 'ocr' ? 'Couldn\'t download the text reader. Check your connection and try again.' : 'Couldn\'t read the text on this page.';
  }
  ocrLog = null; render();
}
// match the text against the diagram: moves that continue from it, or a game from the start that reaches it
const sqDiff = (a, b) => a.reduce((n, x, i) => n + (x !== b[i] ? 1 : 0), 0);
// the ply of a game whose position is the diagram, allowing a few squares the picture reader got wrong
function nearestPly(moves, end, b) {
  const ps = moves.map(x => x.before).concat([end]); let best = -1, bd = 5;
  ps.forEach((p, i) => { if (i > 0 && p) { const d = sqDiff(p.b, b); if (d < bd) { bd = d; best = i; } } });
  return best > 0 ? { ply: best, pos: ps[best], diff: bd } : null;
}
// give the classroom everything read from an opening-table PDF: every line, the whole tree and the PGN
function handTable() {
  const L = tableLines(), cur = L[U.lineIdx] || L[0], cb = U.onFen;
  const lines = L.map(l => ({ label: lineName(l), group: l.group || 'Lines in the table', pgn: P.toPgn(l.start, l.moves.map(x => x.san), { Event: l.label }), jump: l.branch }));
  const pgn = P.toPgn(cur.start, cur.moves.map(x => x.san), { Event: cur.label });
  const out = [C.fen(U.table.end), { pgn, n: cur.moves.length, jump: cur.branch, lines, pick: U.lineIdx, allPgn: U.table.pgn, fname: U.fname, tree: U.table.tree, whole: true, pages: U.table.pages }];
  close(); cb(...out);
}
function tableLines() { return U.table ? U.table.lines.concat(U.table.notes) : []; }
function computeTable() {
  const t = U.table, all = tableLines(), L = all[U.lineIdx] || all[0], end = t.end;
  // the diagram on these pages is the position after the main line, so the moves set it exactly
  if (!U.movesOnly) {
    const d = sqDiff(end.b, U.b);
    const x = t.main.moves.at(-1), lab = x.before.full + (x.before.turn === 'w' ? '.' : '...') + x.san;
    if (U.direct) U.msg = `Read the whole PDF at once. The board shows the position after the main line (${lab}); choose any move below or in the classroom to go to it.`;
    else if (d) U.msg = `The board is set from the table's main line (after ${lab})${d > 2 ? ', as the diagram itself didn\'t read cleanly' : ''}.`;
    U.b = end.b.slice(); U.turn = end.turn; U.castle = Object.assign({}, end.castle); U.unsure = new Set();
  }
  U.mkey = toFen(U.b, U.turn, U.castle); U.mgame = true; U.mn = L.moves.length; U.mjump = L.branch;
  U.mpgn = P.toPgn(L.start, L.moves.map(x => x.san), { Event: L.label });
  U.mok = true;
  const nn = new Set(t.notes.map(x => x.note)).size, subs = t.notes.filter(x => x.sub).length;
  U.mmsg = `Read all ${t.pages} page${t.pages > 1 ? 's' : ''}: ${t.tables > 1 ? t.tables + ' opening tables' : 'an opening table'} with ${t.lines.length} line${t.lines.length > 1 ? 's' : ''}, ${nn} note${nn === 1 ? '' : 's'} and ${subs} more variation${subs === 1 ? '' : 's'} inside the notes, with their comments: ${t.tree.size} moves in all. They load together and the classroom shows every variation; pick where to start.` + (L.stop ? ` This one stops at "${L.stop}", which isn't a legal move there.` : '');
}
function computeMoves() {
  if (U.table) return computeTable();
  const tries = [];
  if (!U.movesOnly) [U.turn, U.turn === 'w' ? 'b' : 'w'].forEach(t => { if (!problems(U.b, t).length) tries.push({ kind: 'dia', turn: t, r: P.extract(U.mtext, toFen(U.b, t, U.castle)) }); });
  const g = { kind: 'game', r: P.extract(U.mtext) };
  if (!U.movesOnly && g.r.moves.length >= 4) g.at = nearestPly(g.r.moves, g.r.end, U.b);
  tries.push(g);
  const best = g.at ? g : tries.reduce((a, b) => (P.quality(b.r) > P.quality(a.r) ? b : a));
  const r = best.r, n = r.moves.length;
  if (best.kind === 'dia' && best.turn !== U.turn) U.turn = best.turn;
  U.mjump = g.at && best === g ? g.at.ply : null;
  if (U.mjump && g.at.diff) { // the moves are legal from the first one, so they say what the diagram really is
    const p = g.at.pos; U.b = p.b.slice(); U.turn = p.turn; U.castle = Object.assign({}, p.castle); U.unsure = new Set();
    U.msg = `The moves show ${g.at.diff} square${g.at.diff > 1 ? 's' : ''} of the diagram ${g.at.diff > 1 ? 'were' : 'was'} misread, so the board has been corrected from them.`;
  }
  U.mkey = toFen(U.b, U.turn, U.castle); U.mn = n; U.mgame = best.kind === 'game';
  U.mpgn = n ? P.toPgn(r.start, r.moves.map(x => x.san), { Event: 'From a ' + (U.doc ? 'PDF' : 'picture') }) : '';
  const p0 = C.parse(r.start), label = x => x.before.full + (x.before.turn === 'w' ? '.' : '...') + x.san;
  const guessed = r.moves.filter(x => x.guess), plural = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
  U.mok = n > 0;
  U.mmsg = !n ? 'No moves found on this page. You can type or paste them below.'
    : (best.kind === 'game' ? (U.mjump ? `Read ${plural(n, 'move')}: the game from the start, which reaches your diagram after ${label(r.moves[U.mjump - 1])}.` : `Read ${plural(n, 'move')} from the start of the game.`)
      : `Read ${plural(n, 'move')} that continue from the diagram (${p0.turn === 'w' ? 'White' : 'Black'} to move${best.turn !== tries[0].turn ? ', going by the move numbers' : ''}).`)
    + (guessed.length ? ` ${guessed.length === 1 ? 'One move was' : guessed.length + ' moves were'} smudged and worked out from the moves around ${guessed.length === 1 ? 'it' : 'them'}: ${guessed.map(label).join(', ')}. Check against the page.` : '')
    + (r.stop ? ` Stopped at "${r.stop}", which isn't a legal move there: fix it below if the game goes on.` : '');
}
// moves read from the start of the game can be loaded even when the diagram itself is unreadable
function movesUsable() { return !!(U.moves && U.mgame && U.mpgn.trim() && P.play(U.mpgn).moves.length); }
const lineName = l => { if (l.sub) return `${l.label} (${l.moves.length - l.branch} moves)`; const from = l.split != null ? l.split : l.branch, tail = l.moves.slice(from, from + 4).map((x, i) => (x.before.turn === 'w' ? x.before.full + '.' : i === 0 ? x.before.full + '...' : '') + x.san).join(' '); return `${l.label}: ${tail}${l.moves.length > from + 4 ? ' …' : ''}`; };
// a picker of lines, grouped (table lines, then each note with its variations)
function lineSelect(id, lines, at) {
  let h = '', g = null;
  lines.forEach((l, i) => { if (l.group !== g) { if (g != null) h += '</optgroup>'; g = l.group; h += `<optgroup label="${esc(g)}">`; } h += `<option value="${i}" ${i === at ? 'selected' : ''}>${esc(l.label)}</option>`; });
  return `<select id="${id}">${h}</optgroup></select>`;
}
M.lineSelect = lineSelect;
// save a PGN file
function savePgn(text, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-chess-pgn' }));
  a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
M.savePgn = savePgn;
function movesCard() {
  if (!U.moves) return '';
  const read = U.mtext != null;
  return `<div class="card sc-moves"><div class="row" style="justify-content:space-between"><b>Moves from the page</b>${read && !U.mbusy ? `<button class="btn small alt" id="scMRe">${U.doc && !U.mok ? 'Read from the picture' : 'Read again'}</button>` : ''}</div>
    ${U.mbusy ? `<p class="muted small" id="scMStat" aria-live="polite">${U.doc ? 'Reading the page…' : 'Reading the text…'}</p>`
      : !read ? `<p class="muted small" style="margin:4px 0">Printed moves next to the diagram can come too: the game that led to it, or the moves that follow.</p><div class="btns"><button class="btn small" id="scMRead">Read moves from the ${U.doc ? 'page' : 'picture'}</button></div>${U.doc ? '' : '<p class="muted small" style="margin:4px 0 0">The text reader runs in your browser. It downloads once (about 5 MB); your picture isn\'t uploaded. Works with printed letters (Nf3), not handwriting.</p>'}`
      : `${U.mmsg ? `<p class="note ${U.mok ? 'good' : 'bad'} small">${esc(U.mmsg)}</p>` : ''}
        ${U.table ? `<label class="small">Line to load${lineSelect('scLine', tableLines().map(l => ({ label: lineName(l), group: l.group || 'Lines in the table' })), U.lineIdx)}</label>
        <div class="btns"><button class="btn small alt" id="scAll">Download PGN with all variations</button></div>` : ''}
        <label class="small">PGN (check it against the page; you can edit it)<textarea id="scMoves" spellcheck="false" rows="5" aria-label="Moves read from the page">${esc(U.mpgn)}</textarea></label>`}
  </div>`;
}

function render() {
  const box = $('scBox'); if (!box || !U) return;
  const head = `<div class="row sc-head"><h3>${esc(U.title)}</h3><button class="btn small alt" id="scX" aria-label="Close">✕</button></div>
    <ol class="sc-steps">${[['pick', 'Choose a file'], ['crop', 'Check the board'], ['review', 'Fix and load']].map(([k, l], i) => `<li class="${U.step === k ? 'on' : ''}">${i + 1}. ${l}</li>`).join('')}</ol>`;
  if (U.step === 'pick') {
    box.innerHTML = head + `<label class="drop" id="scDrop"><input type="file" accept="image/*,application/pdf,.pdf" id="scFile" hidden>
      <span class="ic"><svg><use href="#i-deck"/></svg></span><b id="scMStat" aria-live="polite">${U.busy ? 'Opening…' : 'Drop a picture or PDF here'}</b>
      <span class="muted">or <u>choose a file</u> · you can also paste a screenshot (Ctrl+V)</span></label>
      ${U.msg ? `<p class="note bad">${esc(U.msg)}</p>` : ''}
      <ul class="ticks small"><li>Works best with a screenshot or a book diagram where the whole board is visible</li><li>For PDFs, pick the page with the diagram in the next step</li><li>You'll check every square before anything is loaded</li></ul>`;
    const dz = $('scDrop'), fi = $('scFile');
    fi.onchange = () => takeFile(fi.files[0]);
    dz.ondragover = e => { e.preventDefault(); dz.classList.add('over'); };
    dz.ondragleave = () => dz.classList.remove('over');
    dz.ondrop = e => { e.preventDefault(); dz.classList.remove('over'); takeFile(e.dataTransfer.files[0]); };
  } else if (U.step === 'crop') {
    box.innerHTML = head + `<p class="muted" style="margin:0">${U.found ? 'Found the board. Check that the grid lines up with the squares, and drag the box or its corners if not.' : 'Drag the box over the board so its 8×8 grid lines up with the squares. Use the corners to resize.'}</p>
      ${U.doc ? `<div class="row"><button class="btn small alt" id="scPrev" ${U.page <= 1 ? 'disabled' : ''}>← Page</button><span class="muted">Page ${U.page} of ${U.pages}</span><button class="btn small alt" id="scNext" ${U.page >= U.pages ? 'disabled' : ''}>Page →</button></div>` : ''}
      <div class="cropwrap" id="scScroll"><div class="cropin" id="scWrap"><div class="crop" id="scCrop"><i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i></div></div></div>
      <div class="btns"><button class="btn" id="scRead" ${U.busy ? 'disabled' : ''}>${U.busy ? 'Reading…' : 'Read the position →'}</button><button class="btn alt" id="scBack">Choose another file</button>${U.moves ? '<button class="btn alt" id="scOnly">No diagram: just read the moves</button>' : ''}</div>`;
    const wrap = $('scWrap'); U.src.className = 'srcimg'; wrap.prepend(U.src);
    placeCrop(); wireCrop();
    requestAnimationFrame(() => { const sc = $('scScroll'), c = $('scCrop'); if (sc && c) sc.scrollTop = Math.max(0, c.offsetTop - 24); });
    $('scRead').onclick = read; $('scBack').onclick = () => { U.step = 'pick'; render(); };
    const only = $('scOnly'); only && (only.onclick = () => { Object.assign(U, { b: C.parse(C.START).b, unsure: new Set(), view: false, turn: 'w', castle: guessCastle(C.parse(C.START).b), step: 'review', movesOnly: true, msg: 'No diagram: the moves start from the usual starting position.' }); resetMoves(); render(); readMoves(false); });
    const pv = $('scPrev'), nx = $('scNext'); pv && (pv.onclick = () => goPage(U.page - 1)); nx && (nx.onclick = () => goPage(U.page + 1));
  } else {
    if (U.moves && U.mtext && !U.medited && U.mkey !== toFen(U.b, U.turn, U.castle)) computeMoves();
    const probs = problems(U.b, U.turn), fen = toFen(U.b, U.turn, U.castle);
    box.innerHTML = head + `<div class="sc-review">
      <div><div class="boardbox"><div class="board" id="scBoard" aria-label="Position to check"></div></div>
        <p class="muted small" style="margin:8px 0 0">${U.unsure.size ? `<span class="unsure-key"></span> ${U.unsure.size} square${U.unsure.size > 1 ? 's' : ''} to double-check. ` : ''}Pick a piece below, then tap a square to place it. Tap again with the same piece to clear it.</p>
        <div class="palette" role="group" aria-label="Pieces">${['w', 'b'].map(c => TYPES.split('').map(t => `<button class="pal${U.tool === c + t ? ' on' : ''}" data-tool="${c + t}" aria-label="${c === 'w' ? 'White' : 'Black'} ${NAME[t]}"><span class="pc p-${c + t}"></span></button>`).join('')).join('')}<button class="pal${U.tool === 'x' ? ' on' : ''}" data-tool="x" aria-label="Eraser">⌫</button></div></div>
      <div class="sc-side">
        ${U.msg ? `<p class="note">${esc(U.msg)}</p>` : ''}
        <div class="row"><span class="lbl">To move</span><div class="seg" role="group" aria-label="Side to move"><button data-turn="w" class="${U.turn === 'w' ? 'on' : ''}">White</button><button data-turn="b" class="${U.turn === 'b' ? 'on' : ''}">Black</button></div></div>
        <div class="row"><span class="lbl">Castling</span>${[['wK', 'White O-O'], ['wQ', 'White O-O-O'], ['bK', 'Black O-O'], ['bQ', 'Black O-O-O']].map(([k, l]) => `<label class="chk small"><input type="checkbox" data-cs="${k}" ${U.castle[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div>
        <div class="btns"><button class="btn small alt" id="scFlip">Turn board around</button><button class="btn small alt" id="scClear">Clear</button><button class="btn small alt" id="scStart">Starting position</button></div>
        <label>Position code (FEN)<input id="scFen" value="${esc(fen)}" spellcheck="false"></label>
        ${probs.length ? `<p class="note bad">${probs.map(esc).join(' ')}</p>` : '<p class="note good">Looks like a legal position.</p>'}
        ${movesCard()}
        ${probs.length && movesUsable() ? '<p class="note small">The board didn\'t read cleanly, but the moves did: loading uses the game from the moves, so the diagram isn\'t needed.</p>' : ''}
        <div class="btns"><button class="btn" id="scGo" ${probs.length && !movesUsable() ? 'disabled' : ''}>${esc(U.cta)}</button><button class="btn alt" id="scRe">Back to the picture</button></div>
      </div></div>`;
    drawReview();
    box.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { U.tool = b.dataset.tool; box.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('on', x === b)); });
    box.querySelectorAll('[data-turn]').forEach(b => b.onclick = () => { U.turn = b.dataset.turn; render(); });
    box.querySelectorAll('[data-cs]').forEach(b => b.onchange = () => { U.castle[b.dataset.cs] = b.checked; render(); });
    $('scFlip').onclick = () => { U.b = U.b.slice().reverse(); U.unsure = new Set([...U.unsure].map(i => 63 - i)); U.castle = guessCastle(U.b); U.msg = ''; render(); };
    $('scClear').onclick = () => { U.b = new Array(64).fill(null); U.unsure.clear(); U.castle = {}; render(); };
    $('scStart').onclick = () => { U.b = C.parse(C.START).b; U.unsure.clear(); U.castle = guessCastle(U.b); U.turn = 'w'; render(); };
    $('scFen').onchange = e => { try { const p = C.parse(e.target.value); if (p.b.length === 64) { U.b = p.b; U.turn = p.turn; U.castle = p.castle; U.unsure.clear(); } } catch (er) { } render(); };
    $('scRe').onclick = () => { U.step = 'crop'; render(); };
    $('scGo').onclick = () => {
      const bad = problems(U.b, U.turn).length > 0; // a game read from move 1 doesn't need the diagram
      const f = bad ? C.START : toFen(U.b, U.turn, U.castle), cb = U.onFen, pgn = U.moves && U.mpgn.trim();
      let mv = null;
      if (pgn) { // the box may have been edited: work out again where the diagram falls in the game
        const r = P.play(pgn);
        if (U.table && !U.medited && r.moves.length) { handTable(); return; } // a table: hand over every line so the coach can switch
        if (r.moves.length) { const last = r.moves.at(-1), at = U.movesOnly || bad ? null : nearestPly(r.moves, r.end || C.make(last.before, last.m), U.b); mv = { pgn, n: r.moves.length, jump: at && at.diff === 0 ? at.ply : null, fromDiagram: !U.movesOnly && !bad && sqDiff(C.parse(r.start).b, U.b) === 0, stop: r.error ? r.error.token : null }; }
      }
      close(); cb(f, mv);
    };
    const mr = $('scMRead'), mre = $('scMRe'), mt = $('scMoves');
    mr && (mr.onclick = () => readMoves(false));
    mre && (mre.onclick = () => readMoves(!!U.doc && !U.mok));
    mt && (mt.oninput = () => { U.mpgn = mt.value; U.medited = true; });
    const all = $('scAll'); all && (all.onclick = () => savePgn(U.table.pgn, (U.fname || 'opening-table') + ' - all variations.pgn'));
    const ln = $('scLine'); ln && (ln.onchange = () => { U.lineIdx = +ln.value; U.medited = false; U.mkey = null; render(); });
  }
  $('scX').onclick = close;
}
function drawReview() {
  const el = $('scBoard'); let h = '';
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const r = U.view ? row : 7 - row, f = U.view ? 7 - col : col, i = r * 8 + f, x = U.b[i];
    h += `<button type="button" class="sq${(r + f) % 2 === 0 ? ' d' : ''}${U.unsure.has(i) ? ' unsure' : ''}" data-i="${i}" aria-label="${C.sqName(i)}${x ? ', ' + (x[0] === 'w' ? 'white ' : 'black ') + NAME[x[1]] : ', empty'}">${col === 0 ? `<span class="c r">${r + 1}</span>` : ''}${row === 7 ? `<span class="c f">${'abcdefgh'[f]}</span>` : ''}${x ? `<span class="pc p-${x}"></span>` : ''}</button>`;
  }
  el.innerHTML = h;
  el.querySelectorAll('.sq').forEach(b => b.onclick = () => { const i = +b.dataset.i; U.b[i] = U.tool === 'x' || U.b[i] === U.tool ? null : U.tool; U.unsure.delete(i); U.castle = Object.assign(guessCastle(U.b), {}); render(); });
}
/* crop box: move it, or drag a corner to resize (kept square) */
function placeCrop() {
  const c = $('scCrop'), W = U.src.width, H = U.src.height, r = U.r;
  Object.assign(c.style, { left: r.x / W * 100 + '%', top: r.y / H * 100 + '%', width: r.w / W * 100 + '%', height: r.h / H * 100 + '%' });
}
function wireCrop() {
  const wrap = $('scWrap'), c = $('scCrop'); let d = null;
  const pt = e => { const b = wrap.getBoundingClientRect(), k = U.src.width / b.width; return { x: (e.clientX - b.left) * k, y: (e.clientY - b.top) * k }; };
  c.addEventListener('pointerdown', e => {
    e.preventDefault(); try { c.setPointerCapture(e.pointerId); } catch (er) { }
    const h = e.target.classList.contains('h') ? [...e.target.classList].find(x => x.length === 2) : null;
    d = { p: pt(e), r: Object.assign({}, U.r), h };
  });
  c.addEventListener('pointermove', e => {
    if (!d) return; const p = pt(e), dx = p.x - d.p.x, dy = p.y - d.p.y, r0 = d.r, W = U.src.width, H = U.src.height;
    let r = Object.assign({}, r0);
    if (!d.h) { r.x = Math.max(-r0.w * .05, Math.min(W - r0.w * .95, r0.x + dx)); r.y = Math.max(-r0.h * .05, Math.min(H - r0.h * .95, r0.y + dy)); }
    else {
      const sx = d.h[1] === 'l' ? -1 : 1, sy = d.h[0] === 't' ? -1 : 1, size = Math.max(24, Math.max(r0.w + sx * dx, r0.h + sy * dy));
      r.w = r.h = size; r.x = sx < 0 ? r0.x + r0.w - size : r0.x; r.y = sy < 0 ? r0.y + r0.h - size : r0.y;
    }
    U.r = r; placeCrop();
  });
  const end = () => { d = null; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  c.tabIndex = 0; c.setAttribute('aria-label', 'Board area. Arrow keys move it; Shift with arrows resizes.');
  c.addEventListener('keydown', e => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!k) return; e.preventDefault();
    const st = Math.max(1, U.src.width / 300);
    if (e.shiftKey) { U.r.w = U.r.h = Math.max(24, U.r.w + (k[0] || k[1]) * st); } else { U.r.x += k[0] * st; U.r.y += k[1] * st; }
    placeCrop();
  });
}

M.scanOpen = open;
M.scanTest = { imageCanvas, findBoard, readBoard, toFen, templates, analyse, lum, S };
}
