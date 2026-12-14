import test from 'node:test';
import assert from 'node:assert/strict';
import { SUBTESTS, ITEMS, isCorrect, normalizeAnswer } from '../src/items.js';
import { computeResult } from '../src/scoring.js';

test('Aufgaben sind deterministisch und haben eindeutige IDs', async () => {
  const again = await import('../src/items.js?x=' + Date.now());
  assert.equal(JSON.stringify(again.SUBTESTS.map((s) => s.items.map((i) => i.pub))), JSON.stringify(SUBTESTS.map((s) => s.items.map((i) => i.pub))));
  const ids = SUBTESTS.flatMap((s) => s.items.map((i) => i.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('Antwortoptionen sind alle verschieden, Lösung liegt im Bereich', () => {
  for (const st of SUBTESTS) for (const it of st.items) {
    const p = it.pub;
    if (p.options) {
      assert.equal(new Set(p.options).size, p.options.length, `${it.id}: doppelte Option`);
      assert.ok(it.key >= 0 && it.key < p.options.length, `${it.id}: Lösung außerhalb`);
    }
    if (p.type === 'matrix') assert.equal(p.cells.length, 8);
  }
});

test('Matrix-Lösungen sind nicht per Häufigkeit erratbar', () => {
  for (const it of SUBTESTS[0].items) {
    if (!it.spec?.correct) continue;
    for (const attr of ['shape', 'count', 'fill', 'size']) {
      const vals = it.spec.opts.map((o) => o[attr]);
      const n = vals.filter((v) => v === it.spec.correct[attr]).length;
      assert.ok(n === 8 || n === 4, `${it.id} ${attr}: ${n}`);
    }
  }
});

test('Antworten werden richtig bewertet', () => {
  const zr = ITEMS.get('zr1');
  assert.ok(isCorrect(zr, normalizeAnswer(zr, ' 10 ')));
  assert.ok(!isCorrect(zr, normalizeAnswer(zr, '11')));
  const sp = ITEMS.get('sp3');
  assert.ok(isCorrect(sp, normalizeAnswer(sp, '926')));
  const mx = ITEMS.get('mx1');
  assert.ok(isCorrect(mx, normalizeAnswer(mx, mx.key)));
  assert.ok(!isCorrect(mx, normalizeAnswer(mx, (mx.key + 1) % 8)));
});

test('IQ steigt mit der Leistung und bleibt plausibel', () => {
  const mk = (pred) => {
    const m = new Map();
    for (const st of SUBTESTS) st.items.forEach((it, i) => m.set(it.id, { correct: pred(st, it, i) ? 1 : 0 }));
    return m;
  };
  const none = computeResult(new Map());
  const avg = computeResult(mk((st, it, i) => st.key === 'ss' ? i < 34 : it.b < 0));
  const all = computeResult(mk((st, it, i) => st.key === 'ss' ? i < 60 : true));
  console.log('nichts', none.iq, 'mittel', avg.iq, `[${avg.lo}-${avg.hi}]`, 'alles', all.iq, `[${all.lo}-${all.hi}]`);
  assert.ok(none.iq < 75 && all.iq > 130);
  assert.ok(avg.iq >= 92 && avg.iq <= 108, 'Mittel ~100: ' + avg.iq);
  assert.ok(none.iq < avg.iq && avg.iq < all.iq);
});
