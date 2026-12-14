{
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* privat */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* privat */ } },
  };
  const L = 'ABCDEFGH';
  const TIMEOUT = Symbol('timeout');
  const stage = $('#stage');
  let token = LS.get('iq_token');
  let info = null;
  let running = false;
  let keyHandler = null;
  let tick = null;

  document.addEventListener('keydown', (e) => { if (keyHandler && !e.altKey && !e.ctrlKey && !e.metaKey) keyHandler(e); });

  // ---------- Server ----------
  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: token, ...body }) };
    const r = await fetch('/api/' + path, opt);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || 'Fehler ' + r.status), { status: r.status });
    return d;
  }
  const net = (bad) => { $('#net').hidden = !bad; };
  async function apiRetry(path, body) {
    for (let i = 0; ; i++) {
      try { const d = await api(path, body); net(false); return d; } catch (e) {
        if (e.status && e.status < 500 && e.status !== 429) throw e;
        net(true);
        await sleep(Math.min(8000, 600 * 2 ** i));
      }
    }
  }
  // Antworten in fester Reihenfolge senden, bei Netzproblemen wiederholen
  let queue = Promise.resolve();
  function send(path, body) {
    queue = queue.then(async () => {
      for (let i = 0; i < 10; i++) {
        try { await api(path, body); net(false); return; } catch (e) {
          if (e.status && e.status < 500 && e.status !== 429) return;
          net(true);
          await sleep(Math.min(8000, 500 * 2 ** i));
        }
      }
    });
    return queue;
  }

  // ---------- Tab-Wechsel und Kopieren protokollieren ----------
  let away = null;
  function checkAway() {
    if (!running) return;
    const a = document.hidden || !document.hasFocus();
    if (a !== away) { away = a; send('away', { away: a }); }
  }
  document.addEventListener('visibilitychange', checkAway);
  window.addEventListener('blur', checkAway);
  window.addEventListener('focus', checkAway);
  document.addEventListener('copy', () => { if (running) send('copy', {}); });
  setInterval(() => { if (running && token) api('ping', {}).catch(() => {}); }, 20000);
  window.addEventListener('beforeunload', (e) => { if (running) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Startseite ----------
  async function init() {
    try { info = await apiRetry('info'); } catch (e) { $('#start-err').textContent = e.message; return; }
    document.title = info.title;
    $('#title').textContent = info.title;
    $('#brand').textContent = info.title;
    $('#code-field').hidden = !info.needCode;
    $('#hero-matrix').innerHTML = info.hero.map((c) => `<div>${c}</div>`).join('') + '<div class="miss">?</div>';
    $('#steps').innerHTML = info.subtests.map((s, i) => `<li><span class="n">${i + 1}</span><span><b>${esc(s.name)}</b><br><span class="small">${esc(s.ability)}</span></span><span class="small">${s.limit ? Math.round(s.limit / 60) + ' Min.' : 'ohne Zeitlimit'}</span></li>`).join('');
    if (!info.open) {
      $('#start-btn').disabled = true;
      $('#start-err').textContent = 'Der Test ist gerade geschlossen.';
    }
    if (token) {
      try {
        const st = await api('state', {});
        $('#resume').hidden = false;
        if (st.status === 'active') {
          $('#resume-text').textContent = `Angemeldet als ${st.name}. Du machst dort weiter, wo du aufgehört hast. Laufende Zeitlimits laufen weiter.`;
          $('#resume-btn').onclick = () => runTest();
        } else {
          $('#resume').querySelector('h3').textContent = 'Du hast den Test abgeschlossen';
          $('#resume-text').textContent = st.result ? `Ergebnis von ${st.name} ansehen oder einen neuen Test starten.` : 'Deine Antworten sind gespeichert. Das Ergebnis bekommst du von der Testleitung.';
          $('#resume-btn').textContent = 'Ergebnis ansehen';
          $('#resume-btn').hidden = !st.result;
          $('#resume-btn').onclick = () => { showTest(); showResult(st.result); };
        }
        $('#resume-new').onclick = () => { LS.del('iq_token'); token = null; $('#resume').hidden = true; };
      } catch (e) {
        if (e.status === 404) { LS.del('iq_token'); token = null; }
      }
    }
  }

  $('#startform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#start-err');
    err.textContent = '';
    const name = $('#name').value.trim(), age = $('#age').value, code = $('#code').value;
    if (!name) { err.textContent = 'Bitte gib deinen Namen ein.'; return $('#name').focus(); }
    if (!(age >= 10 && age <= 100)) { err.textContent = 'Bitte gib dein Alter ein.'; return $('#age').focus(); }
    if (!$('#consent').checked) { err.textContent = 'Bitte bestätige die Einwilligung.'; return; }
    $('#start-btn').disabled = true;
    try {
      token = null;
      const d = await api('session', { name, age, code });
      token = d.token;
      LS.set('iq_token', token);
      runTest();
    } catch (ex) {
      err.textContent = ex.message;
      $('#start-btn').disabled = false;
    }
  });

  function showTest() {
    $('#v-start').hidden = true;
    $('#v-test').hidden = false;
    window.scrollTo(0, 0);
  }
  function setHead(name, pos) {
    $('.testhead').hidden = false;
    $('#t-name').textContent = name;
    $('#t-pos').textContent = pos;
  }
  function stopTimer(text = '') {
    clearInterval(tick);
    $('#t-time').textContent = text;
    $('#t-time').classList.remove('low');
    $('#t-bar').style.width = '100%';
  }
  function startTimer(limit, deadline, onUp) {
    clearInterval(tick);
    const upd = () => {
      const left = Math.max(0, deadline - Date.now());
      const s = Math.ceil(left / 1000);
      $('#t-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      $('#t-time').classList.toggle('low', s <= 30);
      $('#t-bar').style.width = (100 * left) / (limit * 1000) + '%';
      if (left <= 0) { clearInterval(tick); onUp(); }
    };
    upd();
    tick = setInterval(upd, 250);
  }

  // ---------- Darstellung einzelner Aufgaben ----------
  const actions = (practice) => `<div class="actions"><button class="btn" type="button" data-go disabled>Weiter</button>${practice ? '' : '<button class="btn ghost" type="button" data-skip>Überspringen</button>'}</div>`;

  function choose(el, sel, n) {
    return new Promise((resolve) => {
      let cur = null;
      const go = el.querySelector('[data-go]');
      const opts = [...el.querySelectorAll(sel)];
      const pick = (i) => {
        cur = i;
        opts.forEach((o, k) => { o.classList.toggle('sel', k === i); o.setAttribute('aria-pressed', k === i); });
        go.disabled = false;
      };
      const done = (v) => { keyHandler = null; resolve(v); };
      opts.forEach((o, i) => {
        o.addEventListener('click', () => pick(i));
        o.addEventListener('dblclick', () => done(i));
      });
      go.addEventListener('click', () => cur !== null && done(cur));
      el.querySelector('[data-skip]')?.addEventListener('click', () => done(null));
      keyHandler = (e) => {
        const k = e.key.toUpperCase();
        const i = n === 5 ? '12345'.indexOf(e.key) : L.slice(0, n).indexOf(k);
        if (i >= 0 && k.length === 1) { e.preventDefault(); pick(i); }
        else if (e.key === 'Enter' && cur !== null) { e.preventDefault(); done(cur); }
      };
    });
  }

  function rMatrix(el, it, practice) {
    el.innerHTML = `<p class="q">Welches Feld ergänzt das Muster?</p>
      <div class="mxwrap">
        <div class="matrix">${it.cells.map((c) => `<div>${c}</div>`).join('')}<div class="miss">?</div></div>
        <div><div class="opts">${it.options.map((o, i) => `<button type="button" class="opt" aria-label="Antwort ${L[i]}"><span class="lt">${L[i]}</span>${o}</button>`).join('')}</div>
        ${actions(practice)}<p class="small muted">Tipp: Buchstabe drücken und Enter, oder doppelt klicken.</p></div>
      </div>`;
    return choose(el, '.opt', 8);
  }
  function rRotation(el, it, practice) {
    el.innerHTML = `<p class="q">Welche Figur ist die gedrehte Vorlage (nicht gespiegelt)?</p>
      <div class="rot">
        <div><div class="small muted">Vorlage</div><div class="tgt">${it.target}</div></div>
        <div><div class="opts">${it.options.map((o, i) => `<button type="button" class="opt" aria-label="Antwort ${L[i]}"><span class="lt">${L[i]}</span>${o}</button>`).join('')}</div>${actions(practice)}</div>
      </div>`;
    return choose(el, '.opt', 4);
  }
  function rChoice(el, it, practice) {
    el.innerHTML = `<p class="q">${esc(it.prompt)}</p>
      <div class="choices">${it.options.map((o, i) => `<button type="button" class="choice"><span class="muted">${i + 1}</span>&nbsp;&nbsp;${esc(o)}</button>`).join('')}</div>
      ${actions(practice)}`;
    return choose(el, '.choice', 5);
  }
  function rSeries(el, it, practice) {
    el.innerHTML = `<p class="q">Welche Zahl kommt als Nächstes?</p>
      <div class="seq">${it.seq.map((n) => `<span>${esc(n)}</span>`).join('')}<span class="q">?</span></div>
      <div class="ansrow"><input id="sx" inputmode="numeric" autocomplete="off" aria-label="Deine Antwort" maxlength="10"></div>
      ${actions(practice)}`;
    const inp = el.querySelector('#sx'), go = el.querySelector('[data-go]');
    inp.focus({ preventScroll: true });
    return new Promise((resolve) => {
      const done = (v) => { keyHandler = null; resolve(v); };
      inp.addEventListener('input', () => {
        inp.value = inp.value.replace(/[^\d-]/g, '');
        go.disabled = !/\d/.test(inp.value);
      });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) { e.preventDefault(); done(inp.value); } });
      go.addEventListener('click', () => done(inp.value));
      el.querySelector('[data-skip]')?.addEventListener('click', () => done(null));
    });
  }
  async function rSpan(el, it) {
    el.innerHTML = `<p class="q">Merke dir die Ziffern.</p><div class="big-digit" aria-live="off"></div>`;
    const dg = el.querySelector('.big-digit');
    await sleep(1000);
    for (const d of it.digits) {
      dg.textContent = d;
      await sleep(750);
      dg.textContent = '';
      await sleep(250);
    }
    el.innerHTML = `<p class="q">Gib die ${it.len} Ziffern jetzt <b>rückwärts</b> ein.</p>
      <div class="spanout" aria-live="polite"></div>
      <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-d="${n}">${n}</button>`).join('')}<button type="button" data-del aria-label="Löschen">←</button><button type="button" data-d="0">0</button><button type="button" data-ok style="background:var(--acc);color:#fff;border:0">OK</button></div>`;
    const out = el.querySelector('.spanout');
    let v = '';
    return new Promise((resolve) => {
      const upd = () => { out.textContent = v; };
      const add = (d) => { if (v.length < 12) { v += d; upd(); } };
      const del = () => { v = v.slice(0, -1); upd(); };
      const ok = () => { if (v) { keyHandler = null; resolve(v); } };
      el.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => add(b.dataset.d)));
      el.querySelector('[data-del]').addEventListener('click', del);
      el.querySelector('[data-ok]').addEventListener('click', ok);
      keyHandler = (e) => {
        if (/^\d$/.test(e.key)) { e.preventDefault(); add(e.key); }
        else if (e.key === 'Backspace') { e.preventDefault(); del(); }
        else if (e.key === 'Enter') { e.preventDefault(); ok(); }
      };
    });
  }
  const glyph = (g) => `<div class="g"><svg viewBox="0 0 40 40" aria-hidden="true">${g}</svg></div>`;
  function speedBoard(el) {
    el.innerHTML = `<p class="q">Kommt eines der beiden Zielsymbole in der Reihe vor?</p>
      <div class="speed">
        <div><div class="small muted">Ziel</div><div class="glyphs tg"></div></div>
        <div><div class="small muted">Suchgruppe</div><div class="glyphs sg"></div></div>
      </div>
      <div class="yn"><button type="button" class="btn dark" data-a="1">Ja <span class="muted">(J)</span></button><button type="button" class="btn dark" data-a="0">Nein <span class="muted">(N)</span></button></div>`;
    const tg = el.querySelector('.tg'), sg = el.querySelector('.sg');
    let res = null;
    el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => res && res(Number(b.dataset.a))));
    keyHandler = (e) => {
      const k = e.key.toLowerCase();
      if ((k === 'j' || k === 'y') && res) { e.preventDefault(); res(1); }
      if (k === 'n' && res) { e.preventDefault(); res(0); }
    };
    return (trial, glyphs) => {
      tg.innerHTML = trial.t.map((k) => glyph(glyphs[k])).join('');
      sg.innerHTML = trial.s.map((k) => glyph(glyphs[k])).join('');
      return new Promise((r) => { res = (v) => { res = null; r(v); }; });
    };
  }
  const RENDER = { matrix: rMatrix, rotation: rRotation, choice: rChoice, series: rSeries, span: rSpan };

  // ---------- Ablauf ----------
  async function intro(ov, i, total) {
    setHead(ov.name, `Abschnitt ${i + 1} von ${total} · Übung`);
    stopTimer(ov.limit ? `${Math.round(ov.limit / 60)} Min.` : 'ohne Zeitlimit');
    stage.innerHTML = `<h2>${esc(ov.name)}</h2><p class="muted">${esc(ov.ability)} · ${ov.n} ${ov.key === 'ss' ? 'Durchgänge max.' : 'Aufgaben'} · ${ov.limit ? 'Zeitlimit ' + (ov.limit >= 120 ? Math.round(ov.limit / 60) + ' Minuten' : ov.limit + ' Sekunden') : 'ohne Zeitlimit'}</p>
      <p style="font-size:17px">${esc(ov.intro)}</p><div class="card" id="prac"></div>`;
    const box = $('#prac');
    if (ov.key === 'ss') {
      box.insertAdjacentHTML('beforebegin', '<h3 style="margin-top:20px">Übung: 3 Durchgänge</h3>');
      const show = speedBoard(box);
      let right = 0;
      for (const p of ov.practice) if ((await show(p, ov.glyphs)) === p.answer) right++;
      keyHandler = null;
      box.innerHTML = `<p class="feedback ${right === 3 ? 'ok' : 'bad'}">${right} von 3 richtig.</p><p class="muted">Gleich zählt die Zeit: 2 Minuten, so viele wie möglich.</p>`;
    } else {
      box.insertAdjacentHTML('beforebegin', '<h3 style="margin-top:20px">Übungsaufgabe</h3>');
      const p = ov.practice[0];
      const ans = await RENDER[p.type](box, p, true);
      const ok = String(ans) === String(p.answer);
      const sol = p.type === 'span' || p.type === 'series' ? p.answer : p.type === 'choice' ? p.options[p.answer] : L[p.answer];
      box.innerHTML = `<p class="feedback ${ok ? 'ok' : 'bad'}">${ok ? 'Richtig!' : 'Nicht ganz. Richtig wäre: ' + esc(sol)}</p>`;
    }
    box.insertAdjacentHTML('afterend', `<div class="actions"><button class="btn" type="button" id="go">Abschnitt starten</button><span class="small muted">Ab jetzt keine Rückmeldung mehr.</span></div>`);
    await new Promise((r) => {
      $('#go').addEventListener('click', r);
      keyHandler = (e) => { if (e.key === 'Enter') { e.preventDefault(); r(); } };
    });
    keyHandler = null;
  }

  async function runSection(ov, i, total, run) {
    if (!run) await intro(ov, i, total);
    const d = await apiRetry('start', { key: ov.key });
    const items = d.sub.items;
    const answered = new Set(d.answered);
    const offset = d.now - Date.now();
    let timeUp;
    const up = new Promise((r) => { timeUp = () => r(TIMEOUT); });
    if (ov.limit) startTimer(ov.limit, d.started + ov.limit * 1000 - offset, timeUp);
    else stopTimer('ohne Zeitlimit');
    let timedOut = false;

    if (ov.key === 'ss') {
      setHead(ov.name, `Abschnitt ${i + 1} von ${total}`);
      const show = speedBoard(stage);
      let n = 0;
      for (const it of items) {
        if (answered.has(it.id)) continue;
        const t0 = performance.now();
        const a = await Promise.race([show(it, d.sub.glyphs), up]);
        if (a === TIMEOUT) { timedOut = true; break; }
        send('answer', { item: it.id, ans: a, rt: Math.round(performance.now() - t0) });
        $('#t-pos').textContent = `Abschnitt ${i + 1} von ${total} · ${++n} bearbeitet`;
      }
    } else {
      const fails = {};
      for (let j = 0; j < items.length; j++) {
        const it = items[j];
        if (answered.has(it.id)) continue;
        setHead(ov.name, `Abschnitt ${i + 1} von ${total} · Aufgabe ${j + 1} von ${items.length}`);
        send('view', { key: ov.key, idx: j });
        window.scrollTo(0, 0);
        const t0 = performance.now();
        const a = await Promise.race([RENDER[it.type](stage, it, false), up]);
        if (a === TIMEOUT) { timedOut = true; break; }
        send('answer', { item: it.id, ans: a, rt: Math.round(performance.now() - t0) });
        if (it.type === 'span') {
          // Abbruchregel wie im klinischen Test: beide Durchgänge einer Länge falsch → Ende
          const wrong = a !== it.digits.slice().reverse().join('');
          fails[it.len] = (fails[it.len] || 0) + (wrong ? 1 : 0);
          if (fails[it.len] >= 2) break;
          stage.innerHTML = '<p class="q muted">Nächste Reihe …</p>';
          await sleep(700);
        }
      }
    }
    keyHandler = null;
    clearInterval(tick);
    if (timedOut) {
      stage.innerHTML = `<h2>Zeit abgelaufen</h2><p class="muted">Der Abschnitt ${esc(ov.name)} ist beendet. Gleich geht es weiter.</p>`;
      await sleep(2200);
    }
    send('done', { key: ov.key, timeout: timedOut });
  }

  async function runTest() {
    showTest();
    running = true;
    away = null; // aktuellen Zustand immer einmal melden (z. B. nach Neuladen)
    checkAway();
    let st;
    try { st = await apiRetry('state', {}); } catch (e) {
      running = false;
      stage.innerHTML = `<p class="err">${esc(e.message)}</p><p><a href="/" class="btn">Zur Startseite</a></p>`;
      return;
    }
    $('#who').textContent = st.name;
    if (st.status === 'done') { running = false; return showResult(st.result); }
    const subs = info.subtests;
    for (let i = 0; i < subs.length; i++) {
      const run = st.runs[subs[i].key];
      if (run && run.finished) continue;
      await runSection(subs[i], i, subs.length, run);
    }
    setHead('Fertig', '');
    stopTimer('');
    stage.innerHTML = '<h2>Auswertung läuft …</h2>';
    await queue;
    let r;
    try { r = await apiRetry('finish', {}); } catch (e) { r = { result: null }; }
    running = false;
    if (away) send('away', { away: false });
    showResult(r.result);
  }

  // ---------- Ergebnis ----------
  function drawScale(el, r) {
    const w = el.clientWidth || 600, h = 150, pad = 18;
    const x = (v) => pad + ((Math.max(55, Math.min(145, v)) - 55) / 90) * (w - 2 * pad);
    const y = (v) => h - 30 - 100 * Math.exp(-(((v - 100) / 15) ** 2) / 2);
    let path = `M${x(55)},${h - 30}`;
    for (let v = 55; v <= 145; v += 1) path += ` L${x(v).toFixed(1)},${y(v).toFixed(1)}`;
    path += ` L${x(145)},${h - 30} Z`;
    const ticks = [55, 70, 85, 100, 115, 130, 145].map((v) => `<line class="tick" x1="${x(v)}" x2="${x(v)}" y1="${h - 30}" y2="${h - 24}"/><text class="ticklbl" x="${x(v)}" y="${h - 8}">${v}</text>`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="IQ ${r.iq} auf der Normalverteilung">
      <rect class="ciband" x="${x(r.lo)}" y="6" width="${Math.max(2, x(r.hi) - x(r.lo))}" height="${h - 36}"/>
      <path class="curve" d="${path}"/>${ticks}
      <line class="needle" x1="${x(r.iq)}" x2="${x(r.iq)}" y1="0" y2="${h - 30}"/>
      <circle cx="${x(r.iq)}" cy="0" r="6" fill="var(--acc)"/></svg>`;
  }
  const de = (v) => Number(v).toLocaleString('de-DE');
  function showResult(r) {
    $('.testhead').hidden = true;
    if (!r) {
      stage.innerHTML = `<h1>Danke!</h1><p style="font-size:18px">Deine Antworten sind gespeichert. Dein Ergebnis bekommst du von der Testleitung.</p><p><a class="btn ghost" href="/">Zur Startseite</a></p>`;
      return;
    }
    stage.innerHTML = `<h1>Dein Ergebnis</h1>
      <div class="readout">
        <div><div class="muted">Geschätzter IQ</div><div class="iq">${r.iq}</div></div>
        <dl><dt>95-%-Bereich</dt><dd>${r.lo} bis ${r.hi}</dd><dt>Prozentrang</dt><dd>${de(r.percentile)} %</dd><dt>Einordnung</dt><dd>${esc(r.category)}</dd></dl>
      </div>
      <div class="scale" id="scale"></div>
      <p class="muted">Der orange Bereich zeigt, wo dein wahrer Wert mit 95 % Wahrscheinlichkeit liegt. Ein Prozentrang von ${de(r.percentile)} % heißt: so viele Menschen erreichen einen niedrigeren Wert.</p>
      <h2 style="margin-top:36px">Dein Profil</h2>
      <div class="prof">${r.parts.map((p) => `<div class="r"><span><b style="text-align:left">${esc(p.name)}</b><br><span class="small muted">${esc(p.ability)}${p.max ? ` · ${p.raw} von ${p.max}` : ` · ${p.raw} Punkte`}</span></span><div class="bar2"><i style="width:${Math.max(2, Math.min(100, ((p.iq - 55) / 90) * 100))}%"></i><span class="mid"></span></div><b>${p.iq}</b></div>`).join('')}</div>
      <p class="small muted" style="margin-top:28px">Die Werte sind Schätzungen nach der Item-Response-Theorie (3PL-Modell, EAP-Schätzer, Mittelwert 100, Standardabweichung 15). Die Aufgabenschwierigkeiten sind fachlich begründet gesetzt, aber noch nicht an einer großen Normstichprobe geeicht. Deshalb ist der Unsicherheitsbereich bewusst breiter. Für eine Diagnose braucht es einen normierten Test bei einer Psychologin oder einem Psychologen.</p>
      <div class="actions"><a class="btn ghost" href="/">Zur Startseite</a></div>`;
    const el = $('#scale');
    const ro = new ResizeObserver(() => drawScale(el, r));
    ro.observe(el);
  }

  init();
}
