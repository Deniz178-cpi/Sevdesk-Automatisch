// Aufgabenpool des IQ-Tests.
// Alle Aufgaben werden deterministisch erzeugt (fester Zufallsstartwert),
// damit jede Person exakt dieselben Aufgaben sieht und sich die
// Aufgabenstatistik im Admin-Bereich sinnvoll auswerten lässt.
// Die Lösungen bleiben auf dem Server; an den Browser geht nur `pub`.

// ---------- Hilfsfunktionen ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r, n) => Math.floor(r() * n);
function shuffle(r, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = int(r, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const f1 = (n) => Math.round(n * 10) / 10;
const LETTERS = 'ABCDEFGH';

// ---------- Matrizen (schlussfolgerndes Denken, Gf) ----------
const SHAPES = ['circle', 'triangle', 'square', 'pentagon', 'star', 'cross'];
const SIZES = [0.6, 0.8, 1.0];
const FILLS = ['f0', 'f1', 'f2']; // leer, grau, schwarz (Farben per CSS)
const POS = {
  1: [[50, 50]],
  2: [[29, 50], [71, 50]],
  3: [[50, 29], [28, 70], [72, 70]],
  4: [[29, 29], [71, 29], [29, 71], [71, 71]],
};

function poly(cx, cy, r, n, rot, cls) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i * 2 * Math.PI) / n;
    pts.push(`${f1(cx + r * Math.cos(a))},${f1(cy + r * Math.sin(a))}`);
  }
  return `<polygon class="${cls}" points="${pts.join(' ')}"/>`;
}
function shapeSvg(shape, cx, cy, r, cls) {
  const up = -Math.PI / 2;
  switch (shape) {
    case 'circle': return `<circle class="${cls}" cx="${cx}" cy="${cy}" r="${f1(r * 0.9)}"/>`;
    case 'triangle': return poly(cx, cy + r * 0.12, r * 1.05, 3, up, cls);
    case 'square': return poly(cx, cy, r * 1.05, 4, Math.PI / 4, cls);
    case 'pentagon': return poly(cx, cy, r, 5, up, cls);
    case 'star': {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 ? r * 0.45 : r * 1.05;
        const a = up + (i * Math.PI) / 5;
        pts.push(`${f1(cx + rr * Math.cos(a))},${f1(cy + rr * Math.sin(a))}`);
      }
      return `<polygon class="${cls}" points="${pts.join(' ')}"/>`;
    }
    case 'cross': {
      const w = r * 0.36, h = r * 0.95;
      const p = [[-w, -h], [w, -h], [w, -w], [h, -w], [h, w], [w, w], [w, h], [-w, h], [-w, w], [-h, w], [-h, -w], [-w, -w]];
      return `<polygon class="${cls}" points="${p.map(([x, y]) => `${f1(cx + x)},${f1(cy + y)}`).join(' ')}"/>`;
    }
  }
  return '';
}
const svgWrap = (inner) => `<svg viewBox="0 0 100 100" class="fig" aria-hidden="true">${inner}</svg>`;

function cellSvg(v, base) {
  const r = base * SIZES[v.size];
  return svgWrap(POS[v.count].map(([x, y]) => shapeSvg(SHAPES[v.shape], x, y, r, FILLS[v.fill])).join(''));
}

// Regeln: const = überall gleich, prog = Steigerung je Spalte, dist = jede Zeile enthält alle drei Werte (lateinisches Quadrat)
function buildAttr(r, attr, rule) {
  const grid = [[], [], []];
  if (attr === 'count') {
    if (rule === 'prog') {
      const asc = r() < 0.7;
      const bases = [1, 2, 1].map(() => 1 + int(r, 2));
      for (let row = 0; row < 3; row++)
        for (let c = 0; c < 3; c++) grid[row][c] = bases[row] + (asc ? c : 2 - c);
      return grid;
    }
    if (rule === 'dist') {
      const vals = shuffle(r, [[1, 2, 3], [1, 2, 4], [2, 3, 4], [1, 3, 4]][int(r, 4)]);
      const shift = 1 + int(r, 2);
      for (let row = 0; row < 3; row++)
        for (let c = 0; c < 3; c++) grid[row][c] = vals[(c + row * shift) % 3];
      return grid;
    }
    const v = 1 + int(r, 3);
    return grid.map(() => [v, v, v]);
  }
  const nVals = attr === 'shape' ? SHAPES.length : 3;
  if (rule === 'prog' && attr !== 'shape') {
    const asc = r() < 0.6;
    for (let row = 0; row < 3; row++)
      for (let c = 0; c < 3; c++) grid[row][c] = asc ? c : 2 - c;
    return grid;
  }
  if (rule === 'dist' || rule === 'prog') {
    const vals = shuffle(r, [...Array(nVals).keys()]).slice(0, 3);
    const shift = 1 + int(r, 2);
    for (let row = 0; row < 3; row++)
      for (let c = 0; c < 3; c++) grid[row][c] = vals[(c + row * shift) % 3];
    return grid;
  }
  const v = attr === 'fill' ? 1 + int(r, 2) : attr === 'size' ? 2 : int(r, nVals);
  return grid.map(() => [v, v, v]);
}

function altValue(r, attr, v) {
  if (attr === 'count') return v >= 4 ? v - 1 : v <= 1 ? v + 1 : v + (r() < 0.5 ? -1 : 1);
  if (attr === 'shape') {
    let n;
    do n = int(r, SHAPES.length); while (n === v);
    return n;
  }
  let n;
  do n = int(r, 3); while (n === v);
  return n;
}

const ATTRS = ['shape', 'count', 'fill', 'size'];

function makeShapeMatrix(seed, rules) {
  const r = rng(seed);
  const grids = {};
  for (const a of ATTRS) grids[a] = buildAttr(r, a, rules[a] || 'const');
  const at = (row, c) => Object.fromEntries(ATTRS.map((a) => [a, grids[a][row][c]]));
  const maxCount = Math.max(...grids.count.flat());
  const base = maxCount === 1 ? 32 : 16;
  const cells = [];
  for (let row = 0; row < 3; row++)
    for (let c = 0; c < 3; c++) if (row < 2 || c < 2) cells.push(cellSvg(at(row, c), base));
  const correct = at(2, 2);
  // Antwortoptionen als Binärbaum über drei Merkmale (wie bei I-RAVEN):
  // jeder Merkmalswert kommt in genau der Hälfte der Optionen vor,
  // so lässt sich die Lösung nicht durch Häufigkeit erraten.
  const varying = ATTRS.filter((a) => rules[a] && rules[a] !== 'const');
  const pert = [...shuffle(r, varying), ...shuffle(r, ATTRS.filter((a) => !varying.includes(a)))].slice(0, 3);
  const alts = Object.fromEntries(pert.map((a) => [a, altValue(r, a, correct[a])]));
  const opts = [];
  for (let m = 0; m < 8; m++) {
    const o = { ...correct };
    pert.forEach((a, i) => { if (m & (1 << i)) o[a] = alts[a]; });
    opts.push(o);
  }
  const order = shuffle(r, [...Array(8).keys()]);
  return {
    pub: { type: 'matrix', cells, options: order.map((i) => cellSvg(opts[i], base)) },
    key: order.indexOf(0),
    spec: { correct, opts: order.map((i) => opts[i]) },
  };
}

// Linien-Matrizen: dritte Spalte = Verknüpfung der ersten beiden (ODER, XOR, UND)
const SPOKES = [...Array(8).keys()].map((k) => {
  const a = (k * Math.PI) / 4 - Math.PI / 2;
  return [f1(50 + 36 * Math.cos(a)), f1(50 + 36 * Math.sin(a))];
});
const OPS = {
  or: (a, b) => a | b,
  xor: (a, b) => a ^ b,
  and: (a, b) => a & b,
  andnot: (a, b) => a & ~b & 255,
  notand: (a, b) => b & ~a & 255,
};
const bits = (m) => [...Array(8).keys()].filter((k) => m & (1 << k)).length;
function linesSvg(mask) {
  let s = '<rect class="frame" x="8" y="8" width="84" height="84" rx="3"/>';
  for (let k = 0; k < 8; k++)
    if (mask & (1 << k)) s += `<line class="ln" x1="50" y1="50" x2="${SPOKES[k][0]}" y2="${SPOKES[k][1]}"/>`;
  return svgWrap(s + '<circle class="hub" cx="50" cy="50" r="3"/>');
}
function makeLineMatrix(seed, op, density) {
  const r = rng(seed);
  for (let tries = 0; tries < 5000; tries++) {
    const rows = [0, 1, 2].map(() => {
      let a, b, c;
      do {
        a = int(r, 256); b = int(r, 256); c = OPS[op](a, b);
      } while (bits(a) < density || bits(b) < density || bits(a) > density + 2 || bits(b) > density + 2 || bits(c) === 0 || a === b);
      return [a, b, c];
    });
    // Eindeutigkeit: jede Verknüpfung, die zu den ersten beiden Zeilen passt, muss dieselbe Lösung liefern
    const fits = Object.keys(OPS).filter((o) => rows.slice(0, 2).every(([a, b, c]) => OPS[o](a, b) === c));
    const sols = new Set(fits.map((o) => OPS[o](rows[2][0], rows[2][1])));
    if (sols.size !== 1) continue;
    const correct = rows[2][2];
    const pert = shuffle(r, [...Array(8).keys()]).slice(0, 3);
    const opts = [];
    for (let m = 0; m < 8; m++) {
      let o = correct;
      pert.forEach((k, i) => { if (m & (1 << i)) o ^= 1 << k; });
      opts.push(o);
    }
    if (opts.some((o) => o === 0)) continue;
    const cells = [];
    for (let row = 0; row < 3; row++)
      for (let c = 0; c < 3; c++) if (row < 2 || c < 2) cells.push(linesSvg(rows[row][c]));
    const order = shuffle(r, [...Array(8).keys()]);
    return {
      pub: { type: 'matrix', cells, options: order.map((i) => linesSvg(opts[i])) },
      key: order.indexOf(0),
      spec: { op, rows, opts: order.map((i) => opts[i]) },
    };
  }
  throw new Error('Linienmatrix nicht erzeugbar: ' + seed);
}

const MATRIX_SPECS = [
  { rules: { count: 'prog' }, b: -2.2 },
  { rules: { fill: 'dist' }, b: -1.9 },
  { rules: { shape: 'dist' }, b: -1.6 },
  { lines: 'or', d: 1, b: -1.2 },
  { rules: { count: 'prog', fill: 'dist' }, b: -0.9 },
  { rules: { shape: 'dist', size: 'prog' }, b: -0.6 },
  { rules: { count: 'dist', fill: 'prog' }, b: -0.3 },
  { lines: 'xor', d: 2, b: 0.0 },
  { rules: { shape: 'dist', fill: 'dist' }, b: 0.3 },
  { rules: { count: 'prog', shape: 'dist', fill: 'dist' }, b: 0.6 },
  { lines: 'and', d: 3, b: 0.9 },
  { rules: { shape: 'dist', count: 'dist', size: 'dist' }, b: 1.2 },
  { lines: 'xor', d: 4, b: 1.5 },
  { rules: { shape: 'dist', count: 'prog', fill: 'dist', size: 'dist' }, b: 1.8 },
  { rules: { shape: 'dist', count: 'dist', fill: 'dist', size: 'dist' }, b: 2.2 },
];
function makeMatrix(spec, seed) {
  return spec.lines ? makeLineMatrix(seed, spec.lines, spec.d) : makeShapeMatrix(seed, spec.rules);
}

// ---------- Sprachliches Denken (Gc) ----------
// Erste Option ist jeweils die richtige; die Reihenfolge wird fest gemischt.
const VERBAL = [
  ['Fuß verhält sich zu Schuh wie Hand zu …', ['Handschuh', 'Finger', 'Ring', 'Arm', 'Socke'], -2.4],
  ['Welches Wort passt nicht zu den anderen?', ['Kartoffel', 'Apfel', 'Birne', 'Kirsche', 'Pflaume'], -2.2],
  ['Arzt verhält sich zu Krankenhaus wie Lehrer zu …', ['Schule', 'Schüler', 'Buch', 'Tafel', 'Unterricht'], -1.7],
  ['Welches Wort passt nicht zu den anderen?', ['Trompete', 'Geige', 'Cello', 'Bratsche', 'Kontrabass'], -1.2],
  ['Dürre verhält sich zu Regen wie Dunkelheit zu …', ['Licht', 'Nacht', 'Schatten', 'Lampe', 'Angst'], -0.8],
  ['Welches Wort passt nicht zu den anderen?', ['Fledermaus', 'Adler', 'Pinguin', 'Strauß', 'Spatz'], -0.7],
  ['Samen verhält sich zu Baum wie Ei zu …', ['Vogel', 'Schale', 'Nest', 'Eigelb', 'Frühstück'], -0.6],
  ['Was haben ein Gedicht und eine Statue gemeinsam? Beide sind …', ['Kunstwerke', 'aus Stein', 'Bücher', 'sehr alt', 'im Museum'], -0.4],
  ['Welches Wort passt nicht zu den anderen?', ['Mond', 'Merkur', 'Venus', 'Mars', 'Jupiter'], -0.3],
  ['Wort verhält sich zu Buchstabe wie Zahl zu …', ['Ziffer', 'Rechnung', 'Mathematik', 'Menge', 'Null'], 0.1],
  ['Welches Wort passt nicht zu den anderen?', ['Kugel', 'Kreis', 'Quadrat', 'Dreieck', 'Rechteck'], 0.3],
  ['Einige Ärzte sind Golfer. Alle Golfer sind Frühaufsteher. Was folgt daraus sicher?', ['Einige Ärzte sind Frühaufsteher.', 'Alle Ärzte sind Frühaufsteher.', 'Alle Frühaufsteher sind Golfer.', 'Kein Arzt ist Frühaufsteher.', 'Nichts davon folgt sicher.'], 0.5],
  ['Ornithologe verhält sich zu Vögeln wie Entomologe zu …', ['Insekten', 'Wörtern', 'Fischen', 'Pilzen', 'Sternen'], 0.6],
  ['Welches Wort bedeutet am ehesten dasselbe wie „obsolet“?', ['überholt', 'offensichtlich', 'dringend', 'verboten', 'unklar'], 0.8],
  ['Welches Wort bedeutet am ehesten dasselbe wie „ambivalent“?', ['zwiespältig', 'gleichgültig', 'ehrgeizig', 'feindselig', 'begeistert'], 1.0],
  ['Welches Wort passt nicht zu den anderen?', ['Leichtsinn', 'Mut', 'Tapferkeit', 'Kühnheit', 'Unerschrockenheit'], 1.1],
  ['Alle Rosen sind Blumen. Einige Blumen verwelken schnell. Was folgt daraus sicher?', ['Nichts davon folgt sicher.', 'Einige Rosen verwelken schnell.', 'Alle Rosen verwelken schnell.', 'Keine Rose verwelkt schnell.', 'Alle Blumen sind Rosen.'], 1.4],
  ['Chronologie verhält sich zu Zeit wie Topografie zu …', ['Gelände', 'Karte', 'Geschichte', 'Höhe', 'Reise'], 1.5],
  ['Welches Wort bedeutet am ehesten dasselbe wie „lapidar“?', ['knapp und schlicht', 'steinern', 'ausführlich', 'langweilig', 'nachlässig'], 1.8],
];

// ---------- Zahlenreihen (quantitatives Denken, Gq) ----------
const SERIES = [
  [[2, 4, 6, 8], 10, -2.5],
  [[20, 17, 14, 11], 8, -2.0],
  [[3, 6, 12, 24], 48, -1.7],
  [[1, 4, 9, 16, 25], 36, -1.0],
  [[1, 1, 2, 3, 5, 8], 13, -0.6],
  [[1, 2, 4, 7, 11, 16], 22, -0.5],
  [[4, 7, 6, 9, 8, 11], 10, -0.2],
  [[2, 3, 5, 9, 17], 33, 0.3],
  [[2, 6, 7, 21, 22, 66], 67, 0.6],
  [[0, 3, 8, 15, 24], 35, 0.7],
  [[5, 10, 8, 16, 14, 28], 26, 0.9],
  [[7, 9, 13, 21, 37], 69, 1.1],
  [[1, 4, 13, 40, 121], 364, 1.5],
  [[128, 64, 96, 48, 72, 36], 54, 1.9],
  [[2, 12, 36, 80, 150], 252, 2.3],
];

// ---------- Mentale Rotation (räumliches Denken, Gv) ----------
const norm = (cells) => {
  const mx = Math.min(...cells.map((c) => c[0])), my = Math.min(...cells.map((c) => c[1]));
  return cells.map(([x, y]) => [x - mx, y - my]).sort((p, q) => p[0] - q[0] || p[1] - q[1]).map((c) => c.join(',')).join(';');
};
const rot90 = (cells) => cells.map(([x, y]) => [-y, x]);
const mirror = (cells) => cells.map(([x, y]) => [-x, y]);
function polyomino(r, n) {
  for (;;) {
    const cells = [[0, 0]];
    const has = (x, y) => cells.some((c) => c[0] === x && c[1] === y);
    while (cells.length < n) {
      const [x, y] = cells[int(r, cells.length)];
      const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][int(r, 4)];
      if (!has(x + dx, y + dy)) cells.push([x + dx, y + dy]);
    }
    const w = Math.max(...cells.map((c) => c[0])) - Math.min(...cells.map((c) => c[0]));
    const h = Math.max(...cells.map((c) => c[1])) - Math.min(...cells.map((c) => c[1]));
    if (w > 3 || h > 3) continue;
    // nur chirale Formen: das Spiegelbild darf durch keine Drehung entstehen
    const m = norm(mirror(cells));
    let rc = cells, chiral = true;
    for (let k = 0; k < 4; k++) { if (norm(rc) === m) chiral = false; rc = rot90(rc); }
    if (chiral) return cells;
  }
}
function shapeToSvg(cells, angleDeg) {
  const cx = cells.reduce((s, c) => s + c[0] + 0.5, 0) / cells.length;
  const cy = cells.reduce((s, c) => s + c[1] + 0.5, 0) / cells.length;
  let maxD = 0;
  for (const [x, y] of cells)
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) maxD = Math.max(maxD, Math.hypot(x + dx - cx, y + dy - cy));
  const s = 40 / maxD, a = (angleDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const tr = (x, y) => {
    const u = (x - cx) * s, v = (y - cy) * s;
    return `${f1(50 + u * ca - v * sa)},${f1(50 + u * sa + v * ca)}`;
  };
  const sq = cells.map(([x, y]) => `<polygon class="blk" points="${[tr(x, y), tr(x + 1, y), tr(x + 1, y + 1), tr(x, y + 1)].join(' ')}"/>`).join('');
  // Markierung in einer Zelle macht die Orientierung leichter erkennbar
  const [mx, my] = cells[0];
  const dot = `<circle class="dot" cx="${tr(mx + 0.5, my + 0.5).split(',')[0]}" cy="${tr(mx + 0.5, my + 0.5).split(',')[1]}" r="${f1(s * 0.18)}"/>`;
  return svgWrap(sq + dot);
}
const ROT_SPECS = [
  [5, 90, -1.6], [5, 180, -1.3], [5, 135, -1.0], [6, 90, -0.7], [6, 225, -0.4], [6, 135, -0.1],
  [7, 270, 0.2], [7, 45, 0.5], [7, 180, 0.8], [8, 135, 1.1], [8, 315, 1.4], [8, 225, 1.7],
];
function makeRotation(seed, n, angle) {
  const r = rng(seed);
  const cells = polyomino(r, n);
  const base = int(r, 8) * 45;
  const angles = shuffle(r, [45, 90, 135, 180, 225, 270, 315].filter((x) => x !== angle)).slice(0, 3);
  const opts = [shapeToSvg(cells, base + angle), ...angles.map((x) => shapeToSvg(mirror(cells), base + x))];
  const order = shuffle(r, [0, 1, 2, 3]);
  return { pub: { type: 'rotation', target: shapeToSvg(cells, base), options: order.map((i) => opts[i]) }, key: order.indexOf(0) };
}

// ---------- Zahlen rückwärts (Arbeitsgedächtnis, Gwm) ----------
const SPAN = [
  [[5, 8], -2.8], [[6, 2], -2.8],
  [[6, 2, 9], -2.0], [[4, 1, 5], -2.0],
  [[3, 2, 7, 9], -1.0], [[4, 9, 6, 8], -1.0],
  [[1, 5, 2, 8, 6], 0.0], [[6, 1, 8, 4, 3], 0.0],
  [[5, 3, 9, 4, 1, 8], 0.9], [[7, 2, 4, 8, 5, 6], 0.9],
  [[8, 1, 2, 9, 3, 6, 5], 1.8], [[4, 7, 3, 9, 1, 2, 8], 1.8],
  [[9, 4, 3, 7, 6, 2, 5, 8], 2.6], [[7, 2, 8, 1, 9, 6, 5, 3], 2.6],
];

// ---------- Symbolsuche (Verarbeitungsgeschwindigkeit, Gs) ----------
const PRIMS = [
  'M8 8H32', 'M8 32H32', 'M8 8V32', 'M32 8V32', 'M8 8L32 32', 'M32 8L8 32', 'M8 20H32', 'M20 8V32',
  'M14 20a6 6 0 1 0 12 0a6 6 0 1 0-12 0', 'M8 20Q20 2 32 20',
];
const GLYPHS = (() => {
  const r = rng(7001), out = [], seen = new Set();
  while (out.length < 18) {
    const pick = shuffle(r, [...PRIMS.keys()]).slice(0, 3).sort((a, b) => a - b);
    const k = pick.join('-');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(`<path d="${pick.map((i) => PRIMS[i]).join(' ')}"/>`);
  }
  return out;
})();
function makeSpeedTrials(seed, n) {
  const r = rng(seed), trials = [];
  for (let i = 0; i < n; i++) {
    const g = shuffle(r, [...GLYPHS.keys()]);
    const targets = g.slice(0, 2);
    const yes = r() < 0.5;
    let search = g.slice(2, 7);
    if (yes) search[int(r, 5)] = targets[int(r, 2)];
    trials.push({ t: targets, s: search, yes });
  }
  return trials;
}
export const SPEED_NORM = { mean: 34, sd: 8 }; // vorläufige Annahme für 120 s (Treffer minus Fehler)

// ---------- Untertests zusammenbauen ----------
function build() {
  const subtests = [];

  const mx = MATRIX_SPECS.map((s, i) => ({ id: `mx${i + 1}`, b: s.b, a: 1.2, c: 0.125, ...makeMatrix(s, 1000 + i * 37) }));
  const mxPractice = makeShapeMatrix(990, { count: 'prog' });
  subtests.push({
    key: 'mx', name: 'Matrizen', ability: 'Logisches Schlussfolgern', code: 'Gf', limit: 720,
    intro: 'Jedes Muster folgt einer Regel, die in den Zeilen von links nach rechts gilt. Rechts unten fehlt ein Feld. Wähle aus den acht Antworten die eine, die das Muster richtig ergänzt. Manche Muster kombinieren zwei Bilder: Achte darauf, was in der dritten Spalte aus der ersten und zweiten wird.',
    practice: [{ ...mxPractice.pub, answer: mxPractice.key }],
    items: mx,
  });

  const vr = VERBAL.map(([prompt, opts, b], i) => {
    const r = rng(2000 + i);
    const order = shuffle(r, [0, 1, 2, 3, 4]);
    return { id: `vb${i + 1}`, b, a: 1.0, c: 0.2, pub: { type: 'choice', prompt, options: order.map((k) => opts[k]) }, key: order.indexOf(0) };
  });
  subtests.push({
    key: 'vb', name: 'Sprache', ability: 'Sprachliches Denken', code: 'Gc', limit: 480,
    intro: 'Hier geht es um Wortbedeutungen, Beziehungen zwischen Begriffen und logische Schlüsse. Wähle jeweils die beste Antwort.',
    practice: [{ type: 'choice', prompt: 'Tag verhält sich zu Nacht wie oben zu …', options: ['links', 'unten', 'hoch', 'Himmel', 'außen'], answer: 1 }],
    items: vr,
  });

  const sp = SPAN.map(([digits, b], i) => ({ id: `sp${i + 1}`, b, a: 1.4, c: 0, pub: { type: 'span', digits, len: digits.length }, key: digits.slice().reverse().join('') }));
  subtests.push({
    key: 'sp', name: 'Zahlen rückwärts', ability: 'Arbeitsgedächtnis', code: 'Gwm', limit: null,
    intro: 'Dir werden Ziffern nacheinander gezeigt, eine pro Sekunde. Danach gibst du sie in umgekehrter Reihenfolge ein. Beispiel: Du siehst 3 – 8, dann tippst du 8 3. Die Reihen werden länger. Schreib nichts mit.',
    practice: [{ type: 'span', digits: [2, 7], len: 2, answer: '72' }],
    items: sp,
  });

  const zr = SERIES.map(([seq, ans, b], i) => ({ id: `zr${i + 1}`, b, a: 1.3, c: 0, pub: { type: 'series', seq }, key: String(ans) }));
  subtests.push({
    key: 'zr', name: 'Zahlenreihen', ability: 'Quantitatives Denken', code: 'Gq', limit: 600,
    intro: 'Jede Zahlenreihe folgt einer Regel. Finde die Zahl, die als Nächstes kommt, und tippe sie ein. Taschenrechner und Notizen sind nicht erlaubt.',
    practice: [{ type: 'series', seq: [5, 10, 15, 20], answer: '25' }],
    items: zr,
  });

  const rt = ROT_SPECS.map(([n, ang, b], i) => ({ id: `rt${i + 1}`, b, a: 1.0, c: 0.25, ...makeRotation(3000 + i * 11, n, ang) }));
  const rtPractice = makeRotation(2990, 4, 90);
  subtests.push({
    key: 'rt', name: 'Figuren drehen', ability: 'Räumliches Denken', code: 'Gv', limit: 360,
    intro: 'Links siehst du eine Vorlage. Genau eine der vier Figuren ist dieselbe Figur, nur gedreht. Die anderen drei sind gespiegelt. Wähle die gedrehte Figur. Der Punkt hilft dir, die Lage zu erkennen.',
    practice: [{ ...rtPractice.pub, answer: rtPractice.key }],
    items: rt,
  });

  const trials = makeSpeedTrials(4000, 90);
  subtests.push({
    key: 'ss', name: 'Symbolsuche', ability: 'Verarbeitungsgeschwindigkeit', code: 'Gs', limit: 120,
    intro: 'Links stehen zwei Zielsymbole. Prüfe, ob eines davon rechts in der Reihe vorkommt, und antworte so schnell und genau wie möglich mit Ja oder Nein. Tasten: J für Ja, N für Nein. Fehler werden abgezogen.',
    glyphs: GLYPHS,
    practice: makeSpeedTrials(3990, 3).map((t) => ({ type: 'speed', t: t.t, s: t.s, answer: t.yes ? 1 : 0 })),
    items: trials.map((t, i) => ({ id: `ss${i + 1}`, b: 0, a: 0, c: 0, speed: true, pub: { type: 'speed', t: t.t, s: t.s }, key: t.yes ? 1 : 0 })),
  });

  return subtests;
}

export const SUBTESTS = build();
export const ITEMS = new Map();
for (const st of SUBTESTS) st.items.forEach((it, idx) => ITEMS.set(it.id, { ...it, st: st.key, idx }));

export function publicSubtest(st) {
  return {
    key: st.key, name: st.name, ability: st.ability, limit: st.limit, intro: st.intro,
    glyphs: st.glyphs, practice: st.practice,
    items: st.items.map((it) => ({ id: it.id, ...it.pub })),
  };
}

export function overview() {
  return SUBTESTS.map((s) => ({
    key: s.key, name: s.name, ability: s.ability, code: s.code, limit: s.limit, n: s.items.length,
    intro: s.intro, practice: s.practice, glyphs: s.glyphs,
  }));
}

// Antwort normalisieren und bewerten
export function normalizeAnswer(item, raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const t = item.pub.type;
  if (t === 'series') {
    const s = String(raw).trim().replace(/[−–]/g, '-').replace(/\s/g, '');
    return /^-?\d{1,9}$/.test(s) ? String(parseInt(s, 10)) : s.slice(0, 12);
  }
  if (t === 'span') return String(raw).replace(/\D/g, '').slice(0, 12);
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n < 10 ? n : null;
}
export function isCorrect(item, ans) {
  if (ans === null) return false;
  return String(ans) === String(item.key);
}
export function answerLabel(item, ans) {
  if (ans === null || ans === undefined) return '–';
  const t = item.pub.type;
  if (t === 'matrix' || t === 'rotation') return LETTERS[ans] ?? String(ans);
  if (t === 'choice') return item.pub.options[ans] ?? String(ans);
  if (t === 'speed') return ans ? 'Ja' : 'Nein';
  return String(ans);
}

// Für die Admin-Ansicht: kompletter Pool mit Lösungen
export function bankForAdmin() {
  return SUBTESTS.map((s) => ({
    key: s.key, name: s.name, ability: s.ability, code: s.code, limit: s.limit, glyphs: s.glyphs,
    items: s.items.map((it) => ({ id: it.id, b: it.b, pub: it.pub, key: it.key, keyLabel: answerLabel(it, it.key) })),
  }));
}
