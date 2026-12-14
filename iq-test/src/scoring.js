// Auswertung nach Item-Response-Theorie (3PL-Modell).
// Jede Aufgabe hat eine Schwierigkeit b, eine Trennschärfe a und eine
// Ratewahrscheinlichkeit c. Die Fähigkeit θ wird per EAP (Erwartungswert
// der A-posteriori-Verteilung, Standardnormal-Prior) geschätzt und auf die
// IQ-Skala umgerechnet: IQ = 100 + 15·θ. Der Standardfehler ergibt das
// 95-%-Konfidenzintervall.
import { SUBTESTS, ITEMS, SPEED_NORM } from './items.js';

const GRID = [];
for (let t = -4; t <= 4.0001; t += 0.05) GRID.push(t);
const D = 1.7;
const p3 = (t, a, b, c) => c + (1 - c) / (1 + Math.exp(-D * a * (t - b)));

function eap(resp, extra) {
  const logs = GRID.map((t) => {
    let l = -(t * t) / 2;
    for (const r of resp) {
      const p = Math.min(Math.max(p3(t, r.a, r.b, r.c), 1e-9), 1 - 1e-9);
      l += r.u ? Math.log(p) : Math.log(1 - p);
    }
    if (extra) l += extra(t);
    return l;
  });
  const mx = Math.max(...logs);
  let s = 0, s1 = 0, s2 = 0;
  GRID.forEach((t, i) => {
    const w = Math.exp(logs[i] - mx);
    s += w; s1 += w * t; s2 += w * t * t;
  });
  const m = s1 / s;
  return { theta: m, se: Math.sqrt(Math.max(s2 / s - m * m, 1e-6)) };
}

const iq = (t) => Math.round(100 + 15 * t);
function normCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
export function category(v) {
  if (v >= 130) return 'sehr hoch';
  if (v >= 120) return 'hoch';
  if (v >= 110) return 'hoch durchschnittlich';
  if (v >= 90) return 'durchschnittlich';
  if (v >= 80) return 'niedrig durchschnittlich';
  if (v >= 70) return 'niedrig';
  return 'sehr niedrig';
}

const SPEED_LOADING = 0.5; // Ladung der Verarbeitungsgeschwindigkeit auf g
const JOINT_A = 0.8;       // Dämpfung der Trennschärfe im Gesamtmodell (Untertests korrelieren untereinander)
const PARAM_SD = 0.25;     // zusätzliche Unsicherheit, weil die Aufgabenparameter noch nicht an einer Normstichprobe kalibriert sind
const widen = (se) => Math.sqrt(se * se + PARAM_SD * PARAM_SD);

// answers: Map itemId -> { correct: 0|1 } ; nicht bearbeitete Aufgaben zählen als falsch
export function computeResult(answers) {
  const parts = [];
  const joint = [];
  let speedZ = null;
  for (const st of SUBTESTS) {
    if (st.key === 'ss') {
      let ok = 0, bad = 0;
      for (const it of st.items) {
        const a = answers.get(it.id);
        if (!a) continue;
        if (a.correct) ok++; else bad++;
      }
      const raw = ok - bad;
      speedZ = Math.max(-3, Math.min(3, (raw - SPEED_NORM.mean) / SPEED_NORM.sd));
      parts.push({ key: st.key, name: st.name, ability: st.ability, code: st.code, raw, max: null, ok, bad, iq: iq(speedZ), lo: null, hi: null });
      continue;
    }
    const resp = st.items.map((it) => ({ a: it.a, b: it.b, c: it.c, u: answers.get(it.id)?.correct ? 1 : 0 }));
    const e = eap(resp);
    e.se = widen(e.se);
    const raw = resp.reduce((s, r) => s + r.u, 0);
    parts.push({ key: st.key, name: st.name, ability: st.ability, code: st.code, raw, max: resp.length, iq: iq(e.theta), lo: iq(e.theta - 1.96 * e.se), hi: iq(e.theta + 1.96 * e.se) });
    for (const r of resp) joint.push({ ...r, a: r.a * JOINT_A });
  }
  const v = 1 - SPEED_LOADING * SPEED_LOADING;
  const g = eap(joint, speedZ === null ? null : (t) => -((speedZ - SPEED_LOADING * t) ** 2) / (2 * v));
  g.se = widen(g.se);
  const total = iq(g.theta);
  return {
    iq: total,
    lo: iq(g.theta - 1.96 * g.se),
    hi: iq(g.theta + 1.96 * g.se),
    theta: Math.round(g.theta * 1000) / 1000,
    se: Math.round(g.se * 1000) / 1000,
    percentile: Math.round(normCdf(g.theta) * 1000) / 10,
    category: category(total),
    parts,
  };
}

// Klassische Aufgabenanalyse für den Admin-Bereich
// rows: [{ sid, item, correct, rt }]
export function itemAnalysis(rows, finishedIds) {
  const done = new Set(finishedIds);
  const bySession = new Map();
  for (const r of rows) {
    if (!bySession.has(r.sid)) bySession.set(r.sid, new Map());
    bySession.get(r.sid).set(r.item, r);
  }
  const out = [];
  for (const st of SUBTESTS) {
    const sids = [...done].filter((s) => bySession.has(s));
    const mat = sids.map((s) => st.items.map((it) => (bySession.get(s).get(it.id)?.correct ? 1 : 0)));
    const totals = mat.map((r) => r.reduce((a, b) => a + b, 0));
    const k = st.items.length;
    const items = st.items.map((it, j) => {
      const all = rows.filter((r) => r.item === it.id);
      const n = all.length;
      const pc = n ? all.filter((r) => r.correct).length / n : null;
      const rts = all.map((r) => r.rt).filter((x) => x > 0).sort((a, b) => a - b);
      const med = rts.length ? rts[Math.floor(rts.length / 2)] : null;
      // Trennschärfe: Korrelation Aufgabe mit Rest-Summe (ohne die Aufgabe selbst)
      let rit = null;
      if (mat.length >= 5 && !st.items[j].speed) {
        const x = mat.map((r) => r[j]);
        const y = totals.map((t, i) => t - x[i]);
        rit = corr(x, y);
      }
      return { id: it.id, nr: j + 1, b: it.b, n, p: pc, rt: med, rit };
    });
    let alpha = null;
    if (mat.length >= 5 && st.key !== 'ss') {
      // KR-20
      const pq = st.items.reduce((s, _, j) => {
        const p = mat.reduce((a, r) => a + r[j], 0) / mat.length;
        return s + p * (1 - p);
      }, 0);
      const vt = variance(totals);
      alpha = vt > 0 ? (k / (k - 1)) * (1 - pq / vt) : null;
    }
    out.push({ key: st.key, name: st.name, n: mat.length, alpha, items });
  }
  return out;
}
function variance(a) {
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  return a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length;
}
function corr(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

export { ITEMS };
