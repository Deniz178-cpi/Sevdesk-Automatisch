{
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* privat */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* privat */ } },
  };
  const L = 'ABCDEFGH';
  let token = LS.get('iq_admin');
  let bank = [], BANK = {}, ITEM = {};
  let sessions = new Map(), feed = [], settings = {}, offset = 0, envPassword = false;
  let ws = null, wsTimer = null, wsTries = 0, wasOpen = false;
  let detailId = null, detailData = null, setupMode = false, started = false;
  const now = () => Date.now() + offset;
  const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const secs = (ms) => (ms >= 60000 ? mmss(ms) + ' min' : Math.round(ms / 100) / 10 + ' s');
  const dt = (t) => (t ? new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
  const clock = (t) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // ---------- Server ----------
  async function api(path, body) {
    const r = await fetch('/api/admin/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + (token || ''), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== 'login') { logoutLocal(); throw new Error('Bitte neu anmelden.'); }
    if (!r.ok) throw Object.assign(new Error(d.error || 'Fehler ' + r.status), { status: r.status });
    return d;
  }

  // ---------- Anmeldung ----------
  async function showLogin() {
    for (const id of ['#app', '#tabs', '#conn', '#logout']) $(id).hidden = true;
    $('#login').hidden = false;
    const st = await fetch('/api/admin/status').then((r) => r.json()).catch(() => ({}));
    setupMode = !!st.needsSetup;
    $('#login-h').textContent = setupMode ? 'Admin einrichten' : 'Anmelden';
    $('#login-p').textContent = setupMode
      ? 'Lege jetzt dein Admin-Passwort fest (mindestens 6 Zeichen). Danach ist diese Einrichtung gesperrt und nur du kommst hier hinein.'
      : 'Melde dich mit deinem Admin-Passwort an.';
    $('#pw2-field').hidden = !setupMode;
    $('#login-btn').textContent = setupMode ? 'Passwort festlegen' : 'Anmelden';
    $('#pw').autocomplete = setupMode ? 'new-password' : 'current-password';
    $('#pw').focus();
  }
  $('#loginform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('#pw').value, err = $('#login-err');
    err.textContent = '';
    if (setupMode && pw.length < 6) { err.textContent = 'Mindestens 6 Zeichen.'; return; }
    if (setupMode && pw !== $('#pw2').value) { err.textContent = 'Die Passwörter stimmen nicht überein.'; return; }
    $('#login-btn').disabled = true;
    try {
      const d = await api(setupMode ? 'setup' : 'login', { password: pw });
      token = d.token;
      LS.set('iq_admin', token);
      $('#pw').value = $('#pw2').value = '';
      await start();
    } catch (ex) { err.textContent = ex.message; } finally { $('#login-btn').disabled = false; }
  });
  function logoutLocal() {
    token = null;
    LS.del('iq_admin');
    clearTimeout(wsTimer);
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    closeDetail();
    showLogin();
  }
  $('#logout').addEventListener('click', async () => { try { await api('logout', {}); } catch { /* egal */ } logoutLocal(); });

  // ---------- Daten ----------
  function upsert(s) {
    const prev = sessions.get(s.id);
    const answers = s.ans ? Object.fromEntries(s.ans) : prev?.answers || {};
    delete s.ans;
    sessions.set(s.id, { ...s, answers });
  }
  async function loadOverview() {
    const d = await api('overview');
    offset = d.now - Date.now();
    settings = d.settings;
    envPassword = d.envPassword;
    sessions = new Map();
    d.sessions.forEach(upsert);
    feed = d.feed;
    renderAll();
  }
  async function start() {
    $('#login').hidden = true;
    for (const id of ['#app', '#tabs', '#conn', '#logout']) $(id).hidden = false;
    if (!bank.length) {
      bank = (await api('bank')).subtests;
      bank.forEach((st) => { BANK[st.key] = st; st.items.forEach((it, i) => { ITEM[it.id] = { ...it, st: st.key, idx: i }; }); });
    }
    await loadOverview();
    connect();
    route();
    if (!started) {
      started = true;
      setInterval(() => {
        document.querySelectorAll('[data-since]').forEach((el) => { el.textContent = mmss(now() - Number(el.dataset.since)); });
      }, 1000);
      setInterval(() => { if (token) renderLive(); }, 10000);
      setInterval(() => { if (ws && ws.readyState === 1) ws.send('ping'); }, 25000);
      setInterval(() => { if (token && (!ws || ws.readyState !== 1)) loadOverview().catch(() => {}); }, 15000);
    }
  }

  // ---------- Live-Verbindung ----------
  function setConn(on) {
    $('#conn').classList.toggle('on', on);
    $('#conn span').textContent = on ? 'Live' : 'getrennt, verbinde neu …';
  }
  function connect() {
    if (!token) return;
    clearTimeout(wsTimer);
    if (ws) { ws.onclose = null; ws.close(); }
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/admin/ws?token=${encodeURIComponent(token)}`);
    ws.onopen = () => {
      setConn(true);
      if (wasOpen) loadOverview().catch(() => {});
      wasOpen = true;
      wsTries = 0;
    };
    ws.onmessage = (ev) => {
      if (ev.data === 'pong') return;
      try { handle(JSON.parse(ev.data)); } catch (e) { console.error(e); }
    };
    ws.onclose = () => {
      setConn(false);
      if (!token) return;
      wsTries++;
      if (wsTries > 2) loadOverview().catch(() => {});
      wsTimer = setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(wsTries, 4)));
    };
  }
  let resTimer = null, detTimer = null;
  function handle(m) {
    if (m.t === 'upd') {
      upsert(m.s);
      if (m.a) sessions.get(m.s.id).answers[m.a.item] = m.a.ok;
      if (m.e) { feed.unshift(m.e); feed.length = Math.min(feed.length, 200); }
      renderLive(m.a || m.e ? m.s.id : null);
      if (m.e) renderFeed();
      clearTimeout(resTimer);
      resTimer = setTimeout(() => { if (curTab() === 'ergebnisse') renderResults(); }, 400);
      if (detailId === m.s.id) { clearTimeout(detTimer); detTimer = setTimeout(() => refreshDetail(), 700); }
    } else if (m.t === 'seen') {
      const s = sessions.get(m.id);
      if (s) s.lastSeen = m.ts;
    } else if (m.t === 'settings') {
      settings = m.settings;
      fillSettings();
    } else if (m.t === 'removed') {
      sessions.delete(m.id);
      feed = feed.filter((e) => e.sid !== m.id);
      renderAll();
    } else if (m.t === 'reset') {
      sessions.clear();
      feed = [];
      renderAll();
    }
  }

  // ---------- Live-Ansicht ----------
  function counts(s) {
    let ok = 0, bad = 0, sOk = 0, sBad = 0;
    for (const [id, v] of Object.entries(s.answers || {})) {
      if (id.startsWith('ss')) { if (v) sOk++; else sBad++; } else if (v) ok++; else bad++;
    }
    return { ok, bad, sOk, sBad };
  }
  function isOnline(s) { return s.status === 'active' && now() - s.lastSeen < 50000; }
  function card(s) {
    const st = BANK[s.curKey];
    const c = counts(s);
    let badge;
    if (s.status === 'done') badge = `<span class="badge done">Fertig · IQ ${esc(s.iq)}</span>`;
    else if (s.awayNow) badge = '<span class="badge warn">Tab verlassen</span>';
    else if (isOnline(s)) badge = '<span class="badge on">Online</span>';
    else badge = '<span class="badge">Offline</span>';
    let where;
    if (s.status === 'done') where = `Fertig nach ${mmss((s.finished || 0) - s.created)} min · Bereich ${esc(s.lo)} bis ${esc(s.hi)}`;
    else if (!st) where = 'Liest die Anleitung / Übung';
    else if (s.done.includes(st.key)) where = `${esc(st.name)} beendet · liest die nächste Anleitung`;
    else if (st.key === 'ss') where = `<b>${esc(st.name)}</b> läuft · seit <span data-since="${s.curSince}">${mmss(now() - s.curSince)}</span>`;
    else where = `<b>${esc(st.name)}</b> · Aufgabe ${s.curIdx + 1} von ${st.items.length} · seit <span data-since="${s.curSince}">${mmss(now() - s.curSince)}</span>`;
    const sec = bank.map((b) => `<span class="${s.done.includes(b.key) ? 'd' : b.key === s.curKey && s.status === 'active' ? 'c' : ''}" title="${esc(b.name)}"></span>`).join('');
    let dots = '';
    if (st && st.key !== 'ss' && s.status === 'active') {
      dots = `<div class="dots" aria-label="Aufgaben im aktuellen Abschnitt">${st.items.map((it, i) => {
        const v = s.answers[it.id];
        const cls = v === 1 ? 'ok' : v === 0 ? 'bad' : i === s.curIdx && !s.done.includes(st.key) ? 'cur' : '';
        return `<i class="${cls}" title="Aufgabe ${i + 1}${v === 1 ? ': richtig' : v === 0 ? ': falsch' : ''}"></i>`;
      }).join('')}</div>`;
    }
    return `<article class="sc${s.awayNow && s.status === 'active' ? ' away' : ''}" data-id="${esc(s.id)}">
      <h3>${esc(s.name)} <span class="muted small" style="font-weight:400">${esc(s.age)} J.</span> ${badge}</h3>
      <div class="meta">${esc(s.device || '')}${s.country ? ' · ' + esc(s.country) : ''} · gestartet ${clock(s.created)}</div>
      <div class="where">${where}</div>
      <div class="secbar">${sec}</div>
      ${dots}
      <div class="counts"><span class="ok">${c.ok} richtig</span><span class="bad">${c.bad} falsch</span>${c.sOk + c.sBad ? `<span>Symbole ${c.sOk}/${c.sOk + c.sBad}</span>` : ''}${s.awayN ? `<span class="warn">Tab weg ${s.awayN}× (${mmss(s.awayMs + (s.awayNow && s.awaySince ? now() - s.awaySince : 0))})</span>` : ''}${s.copies ? `<span class="warn">kopiert ${s.copies}×</span>` : ''}</div>
      <div class="actions" style="margin-top:12px"><button class="btn ghost sm" type="button" data-open="${esc(s.id)}">Details</button></div>
    </article>`;
  }
  function renderKpis() {
    const all = [...sessions.values()];
    const online = all.filter(isOnline).length;
    const running = all.filter((s) => s.status === 'active' && now() - s.lastSeen < 3 * 36e5).length;
    const done = all.filter((s) => s.status === 'done' && s.iq != null);
    const avg = done.length ? Math.round(done.reduce((a, s) => a + s.iq, 0) / done.length) : '–';
    $('#kpis').innerHTML = `<div><span class="muted">Jetzt online</span><b class="acc">${online}</b></div>
      <div><span class="muted">Laufende Tests</span><b>${running}</b></div>
      <div><span class="muted">Abgeschlossen</span><b>${done.length}</b></div>
      <div><span class="muted">Durchschnitt IQ</span><b>${avg}</b></div>`;
  }
  function renderLive(flashId) {
    renderKpis();
    const list = [...sessions.values()]
      .filter((s) => (s.status === 'active' && now() - s.lastSeen < 3 * 36e5) || (s.status === 'done' && now() - (s.finished || 0) < 30 * 60e3))
      .sort((a, b) => b.created - a.created);
    $('#cards').innerHTML = list.length ? list.map(card).join('') : '<div class="empty">Gerade macht niemand den Test. Sobald jemand startet, erscheint er hier sofort.</div>';
    if (flashId) $(`.sc[data-id="${CSS.escape(flashId)}"]`)?.classList.add('flash');
  }
  function feedLine(e) {
    const d = e.data || {};
    const n = `<b>${esc(d.name || '?')}</b>`;
    const stn = (k) => esc(BANK[k]?.name || k || '');
    switch (e.kind) {
      case 'join': return ['acc', `${n} hat den Test begonnen (${esc(d.age)} J.)`];
      case 'section': return ['', `${n} startet ${stn(d.key)}`];
      case 'answer':
        if (d.skip) return ['bad', `${n} · ${stn(d.key)} ${d.idx + 1}: übersprungen`];
        return d.ok ? ['ok', `${n} · ${stn(d.key)} ${d.idx + 1}: richtig (${esc(d.label)}) in ${secs(d.rt)}`]
          : ['bad', `${n} · ${stn(d.key)} ${d.idx + 1}: falsch (${esc(d.label)}), richtig wäre ${esc(d.sol)}`];
      case 'section-done': return ['', d.key === 'ss' ? `${n} hat ${stn(d.key)} beendet: ${esc(d.ok)} richtig` : `${n} hat ${stn(d.key)} beendet: ${esc(d.ok)} von ${esc(d.n)} richtig${d.timeout ? ' (Zeit abgelaufen)' : ''}`];
      case 'away': return ['warn', `${n} hat den Tab verlassen${d.key ? ` (${stn(d.key)}, Aufgabe ${Number(d.idx) + 1})` : ''}`];
      case 'back': return ['warn', `${n} ist zurück nach ${secs(d.ms)}`];
      case 'copy': return ['warn', `${n} hat Text kopiert`];
      case 'finish': return ['acc', `${n} ist fertig: IQ ${esc(d.iq)} (${esc(d.lo)} bis ${esc(d.hi)})`];
      default: return ['', esc(e.kind)];
    }
  }
  function renderFeed() {
    $('#feed').innerHTML = feed.length
      ? feed.slice(0, 150).map((e) => { const [c, t] = feedLine(e); return `<li><time>${clock(e.ts)}</time><span class="${c}">${t}</span></li>`; }).join('')
      : '<li><span class="muted">Noch keine Ereignisse.</span></li>';
  }

  // ---------- Ergebnisse ----------
  function statusOf(s) {
    if (s.status === 'done') return 'fertig';
    if (isOnline(s)) return s.awayNow ? 'läuft (Tab weg)' : 'läuft';
    return now() - s.lastSeen > 30 * 60e3 ? 'abgebrochen' : 'offline';
  }
  function renderResults() {
    const q = $('#q').value.trim().toLowerCase();
    const list = [...sessions.values()].filter((s) => !q || s.name.toLowerCase().includes(q)).sort((a, b) => b.created - a.created);
    $('#results tbody').innerHTML = list.length ? list.map((s) => `<tr class="click" data-open="${esc(s.id)}" tabindex="0">
      <td data-l="Name"><b>${esc(s.name)}</b></td><td class="num" data-l="Alter">${esc(s.age)}</td><td data-l="Gestartet">${dt(s.created)}</td>
      <td data-l="Status">${statusOf(s)}</td><td class="num" data-l="Dauer">${mmss((s.finished || s.lastSeen) - s.created)}</td>
      <td class="num" data-l="IQ"><b>${s.iq ?? ''}</b></td><td data-l="95-%-Bereich">${s.lo != null ? `${s.lo} bis ${s.hi}` : ''}</td>
      <td class="num" data-l="Tab weg">${s.awayN ? `${s.awayN}× · ${mmss(s.awayMs)}` : '0'}</td></tr>`).join('')
      : '<tr><td colspan="8" class="muted">Noch keine Teilnehmenden.</td></tr>';
    const iqs = [...sessions.values()].filter((s) => s.status === 'done' && s.iq != null).map((s) => s.iq);
    const bins = Array(9).fill(0);
    iqs.forEach((v) => { bins[Math.max(0, Math.min(8, Math.floor((v - 55) / 10)))]++; });
    const mx = Math.max(1, ...bins);
    $('#hist').innerHTML = bins.map((b, i) => `<div class="${i === 4 ? 'mid' : ''}" style="height:${(b / mx) * 100}%"><span>${b || ''}</span></div>`).join('');
    if (iqs.length) {
      const m = iqs.reduce((a, b) => a + b, 0) / iqs.length;
      const sd = Math.sqrt(iqs.reduce((a, b) => a + (b - m) ** 2, 0) / iqs.length);
      const sorted = iqs.slice().sort((a, b) => a - b);
      $('#hist-meta').textContent = `${iqs.length} abgeschlossen · Mittelwert ${Math.round(m)} · Median ${sorted[Math.floor(sorted.length / 2)]} · Standardabweichung ${Math.round(sd)}`;
    } else $('#hist-meta').textContent = 'noch keine abgeschlossenen Tests';
  }
  $('#q').addEventListener('input', renderResults);
  document.querySelectorAll('[data-csv]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await fetch('/api/admin/csv?kind=' + b.dataset.csv, { headers: { authorization: 'Bearer ' + token } });
      if (!r.ok) throw new Error('Export fehlgeschlagen');
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `iq-test-${b.dataset.csv === 'answers' ? 'antworten' : 'ergebnisse'}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { alertMsg(e.message); }
  }));
  function alertMsg(t) { $('#hist-meta').textContent = t; }

  // ---------- Aufgaben-Vorschau ----------
  const glyph = (g) => `<div class="g"><svg viewBox="0 0 40 40" aria-hidden="true">${g}</svg></div>`;
  function preview(it, pick) {
    const p = it.pub, has = pick !== undefined && pick !== null;
    const optCls = (i) => `opt${i === it.key ? ' sol' : ''}${has && Number(pick) === i ? ' pick' : ''}`;
    const legend = `<p class="small muted" style="margin:10px 0 0">Grün: Lösung${has ? ' · Rot: gewählte Antwort' : ''}</p>`;
    if (p.type === 'matrix') {
      return `<div class="mxwrap"><div class="matrix">${p.cells.map((c) => `<div>${c}</div>`).join('')}<div class="miss">?</div></div>
        <div><div class="opts">${p.options.map((o, i) => `<div class="${optCls(i)}"><span class="lt">${L[i]}</span>${o}</div>`).join('')}</div>${legend}</div></div>`;
    }
    if (p.type === 'rotation') {
      return `<div class="rot"><div><div class="small muted">Vorlage</div><div class="tgt">${p.target}</div></div>
        <div><div class="opts">${p.options.map((o, i) => `<div class="${optCls(i)}"><span class="lt">${L[i]}</span>${o}</div>`).join('')}</div>${legend}</div></div>`;
    }
    if (p.type === 'choice') {
      return `<p class="q" style="font-size:18px">${esc(p.prompt)}</p><div class="choices">${p.options.map((o, i) => `<div class="choice${i === it.key ? ' sol' : ''}${has && Number(pick) === i ? ' pick' : ''}">${esc(o)}</div>`).join('')}</div>${legend}`;
    }
    if (p.type === 'series') {
      return `<div class="seq">${p.seq.map((n) => `<span>${esc(n)}</span>`).join('')}<span class="q">${esc(it.key)}</span></div><p class="small">Lösung: <b>${esc(it.key)}</b>${has ? ` · eingegeben: <b>${esc(pick)}</b>` : ''}</p>`;
    }
    if (p.type === 'span') {
      return `<p>Gezeigt: <b style="font-size:22px;letter-spacing:.15em">${p.digits.join(' ')}</b></p><p class="small">Richtig rückwärts: <b>${esc(it.key)}</b>${has ? ` · eingegeben: <b>${esc(pick)}</b>` : ''}</p>`;
    }
    if (p.type === 'speed') {
      const gl = BANK.ss.glyphs;
      return `<div class="speed"><div class="glyphs tg">${p.t.map((k) => glyph(gl[k])).join('')}</div><div class="glyphs">${p.s.map((k) => glyph(gl[k])).join('')}</div></div><p class="small">Lösung: <b>${it.key ? 'Ja' : 'Nein'}</b></p>`;
    }
    return '';
  }

  // ---------- Detailansicht ----------
  function closeDetail() {
    detailId = null;
    $('#drawer').hidden = true;
    document.body.style.overflow = '';
  }
  $('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer') closeDetail(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && detailId) closeDetail(); });
  async function openDetail(id) {
    detailId = id;
    $('#drawer').hidden = false;
    document.body.style.overflow = 'hidden';
    $('#dbody').innerHTML = '<p class="muted">Lade …</p>';
    await refreshDetail();
    $('#dbody').focus?.();
  }
  async function refreshDetail() {
    if (!detailId) return;
    try {
      detailData = await api('session?id=' + encodeURIComponent(detailId));
      renderDetail();
    } catch (e) {
      $('#dbody').innerHTML = `<p class="err">${esc(e.message)}</p><button class="btn ghost sm" type="button" data-close>Schließen</button>`;
    }
  }
  function renderDetail() {
    const { s, answers, runs, events, result, provisional } = detailData;
    const open = new Set([...document.querySelectorAll('#dbody details[open]')].map((d) => d.dataset.k));
    const byItem = Object.fromEntries(answers.map((a) => [a.item, a]));
    const runOf = Object.fromEntries(runs.map((r) => [r.key, r]));
    const res = result ? `<div class="readout" style="margin:18px 0 6px">
        <div><div class="muted">${provisional ? 'Vorläufiger IQ' : 'IQ'}</div><div class="iq">${result.iq}</div></div>
        <dl><dt>95-%-Bereich</dt><dd>${result.lo} bis ${result.hi}</dd><dt>Prozentrang</dt><dd>${Number(result.percentile).toLocaleString('de-DE')} %</dd><dt>Einordnung</dt><dd>${esc(result.category)}</dd><dt>θ ± SE</dt><dd>${result.theta.toFixed(2).replace('.', ',')} ± ${result.se.toFixed(2).replace('.', ',')}</dd></dl></div>
        ${provisional ? '<p class="small muted">Test läuft noch: nicht bearbeitete Aufgaben zählen hier als falsch.</p>' : ''}
        <div class="prof">${result.parts.map((p) => `<div class="r"><span><b style="text-align:left">${esc(p.name)}</b><br><span class="small muted">${esc(p.code)} · ${p.max ? `${p.raw} von ${p.max}` : `${p.raw} Punkte (${p.ok} richtig, ${p.bad} falsch)`}</span></span><div class="bar2"><i style="width:${Math.max(2, Math.min(100, ((p.iq - 55) / 90) * 100))}%"></i><span class="mid"></span></div><b>${p.iq}</b></div>`).join('')}</div>`
      : '<p class="muted">Noch keine Antworten.</p>';
    const sections = bank.map((st) => {
      const run = runOf[st.key];
      const head = `<b>${esc(st.name)}</b> <span class="muted small">${run ? `${dt(run.started)}${run.finished ? ` · Dauer ${mmss(run.finished - run.started)}` : ' · läuft'}` : 'noch nicht begonnen'}</span>`;
      if (st.key === 'ss') {
        const as = st.items.map((it) => byItem[it.id]).filter(Boolean);
        const ok = as.filter((a) => a.correct).length;
        const rts = as.map((a) => a.rt).sort((a, b) => a - b);
        return `<details data-k="ss"${open.has('ss') ? ' open' : ''}><summary>${head} · ${ok} richtig, ${as.length - ok} falsch</summary>
          <p class="small">Median-Reaktionszeit: ${rts.length ? secs(rts[Math.floor(rts.length / 2)]) : '–'}</p></details>`;
      }
      const ok = st.items.filter((it) => byItem[it.id]?.correct).length;
      const rows = st.items.map((it, i) => {
        const a = byItem[it.id];
        const r = !a ? '<span class="muted">nicht bearbeitet</span>' : a.late ? '<span class="bad-t">zu spät</span>' : a.correct ? '<span class="ok-t">richtig</span>' : a.ans === null ? '<span class="bad-t">übersprungen</span>' : '<span class="bad-t">falsch</span>';
        return `<tr><td class="num" data-l="Nr">${i + 1}</td><td data-l="Antwort">${a ? esc(a.label) : '–'}</td><td data-l="Lösung">${esc(it.keyLabel)}</td><td data-l="Ergebnis">${r}</td><td class="num" data-l="Zeit">${a ? secs(a.rt) : ''}</td>
          <td data-l=""><button class="btn ghost sm" type="button" data-pv="${it.id}" data-pick="${a && a.raw !== null ? esc(a.raw) : ''}">Ansehen</button></td></tr><tr class="pvrow" data-for="${it.id}" hidden><td colspan="6"><div class="pv"></div></td></tr>`;
      }).join('');
      return `<details data-k="${st.key}"${open.has(st.key) ? ' open' : ''}><summary>${head} · ${ok} von ${st.items.length} richtig</summary>
        <div class="scroll"><table class="stack"><thead><tr><th class="num">Nr</th><th>Antwort</th><th>Lösung</th><th>Ergebnis</th><th class="num">Zeit</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
    }).join('');
    const evs = events.filter((e) => ['away', 'back', 'copy'].includes(e.kind));
    $('#dbody').innerHTML = `<div class="top"><div><h2 style="margin:0">${esc(s.name)}</h2>
        <div class="muted small">${esc(s.age)} Jahre · ${esc(s.device || '')}${s.country ? ' · ' + esc(s.country) : ''} · gestartet ${dt(s.created)}${s.finished ? ` · fertig ${dt(s.finished)}` : ''} · ${statusOf(s)}</div></div>
        <span class="sp"></span><button class="btn ghost sm" type="button" data-close>Schließen</button></div>
      ${res}
      <h3 style="margin-top:26px">Antworten</h3>
      <div style="display:grid;gap:10px">${sections}</div>
      <h3 style="margin-top:26px">Auffälligkeiten</h3>
      ${evs.length ? `<ul>${evs.map((e) => `<li>${clock(e.ts)}: ${feedLine(e)[1]}</li>`).join('')}</ul>` : '<p class="muted">Kein Tab-Wechsel, nichts kopiert.</p>'}
      <div class="card" style="margin-top:26px"><h3>Eintrag löschen</h3><p class="small muted">Entfernt diese Person mit allen Antworten.</p>
        <div class="actions" style="margin-top:0"><button class="btn ghost sm" type="button" id="del1">Löschen …</button><button class="btn sm" type="button" id="del2" hidden style="background:var(--bad)">Ja, endgültig löschen</button></div></div>`;
  }
  $('#dbody').addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) return closeDetail();
    const pv = e.target.closest('[data-pv]');
    if (pv) {
      const row = $(`#dbody tr.pvrow[data-for="${CSS.escape(pv.dataset.pv)}"]`);
      row.hidden = !row.hidden;
      if (!row.hidden) row.querySelector('.pv').innerHTML = preview(ITEM[pv.dataset.pv], pv.dataset.pick === '' ? null : pv.dataset.pick);
      pv.textContent = row.hidden ? 'Ansehen' : 'Zuklappen';
      return;
    }
    if (e.target.id === 'del1') { $('#del2').hidden = false; return; }
    if (e.target.id === 'del2') {
      try { await api('delete', { id: detailId }); closeDetail(); } catch (ex) { e.target.textContent = ex.message; }
    }
  });
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) openDetail(o.dataset.open);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches?.('tr[data-open]')) openDetail(e.target.dataset.open);
  });

  // ---------- Aufgabenanalyse ----------
  async function renderAnalysis() {
    const box = $('#analysis');
    box.innerHTML = '<p class="muted">Berechne …</p>';
    let d;
    try { d = await api('items'); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const f2 = (v) => (v == null ? '–' : v.toFixed(2).replace('.', ','));
    const html = d.analysis.map((a) => {
      if (a.key === 'ss') {
        const sc = d.speed;
        const m = sc.length ? sc.reduce((x, y) => x + y, 0) / sc.length : null;
        const sd = sc.length ? Math.sqrt(sc.reduce((x, y) => x + (y - m) ** 2, 0) / sc.length) : null;
        return `<div class="card" style="margin-bottom:18px"><h3>${esc(a.name)}</h3><p class="small">Punkte = Treffer minus Fehler in 120 Sekunden. Bisher ${sc.length} Personen · Mittelwert ${m == null ? '–' : m.toFixed(1).replace('.', ',')} · Standardabweichung ${sd == null ? '–' : sd.toFixed(1).replace('.', ',')}. Angenommene Norm: Mittelwert 34, Standardabweichung 8.</p>
          <button class="btn ghost sm" type="button" data-ipv="ss1">Beispiel ansehen</button><div class="pv" data-ipvbox="ss1" hidden></div></div>`;
      }
      const rows = a.items.map((it) => `<tr><td class="num" data-l="Nr">${it.nr}</td><td class="num" data-l="Schwierigkeit b">${f2(it.b)}</td><td class="num" data-l="N">${it.n}</td>
        <td data-l="Lösungsquote">${it.p == null ? '–' : `<span style="display:inline-block;width:70px;height:8px;background:var(--line);border-radius:4px;vertical-align:middle;margin-right:8px"><i style="display:block;height:100%;width:${it.p * 100}%;background:var(--ink);border-radius:4px"></i></span>${Math.round(it.p * 100)} %`}</td>
        <td class="num" data-l="Median-Zeit">${it.rt == null ? '–' : secs(it.rt)}</td>
        <td class="num" data-l="Trennschärfe"${it.rit != null && it.rit < 0.2 ? ' style="color:var(--warn);font-weight:600"' : ''}>${f2(it.rit)}</td>
        <td data-l=""><button class="btn ghost sm" type="button" data-ipv="${it.id}">Ansehen</button></td></tr>
        <tr data-ipvbox="${it.id}" hidden><td colspan="7"><div class="pv"></div></td></tr>`).join('');
      return `<div class="card" style="margin-bottom:18px"><h3>${esc(a.name)}</h3><p class="small muted">${a.n} abgeschlossene Tests · Reliabilität (KR-20): <b>${f2(a.alpha)}</b></p>
        <div class="scroll"><table class="stack"><thead><tr><th class="num">Nr</th><th class="num">Schwierigkeit b</th><th class="num">N</th><th>Lösungsquote</th><th class="num">Median-Zeit</th><th class="num">Trennschärfe</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }).join('');
    box.innerHTML = html + `<div class="card"><h3>Methode</h3><p class="small">Jede Aufgabe hat eine Schwierigkeit b (in Standardabweichungen, 0 = durchschnittlich), eine Trennschärfe a und eine Ratewahrscheinlichkeit c (1 durch Anzahl der Antworten). Aus allen Antworten schätzt der Server per Item-Response-Theorie (3PL-Modell, EAP-Schätzer) die Fähigkeit θ und rechnet sie in IQ = 100 + 15·θ um. Die Symbolsuche geht als Tempo-Maß mit einer Ladung von 0,5 ein. Nicht bearbeitete Aufgaben zählen als falsch. Die b-Werte sind fachlich gesetzt und noch nicht an einer Normstichprobe geeicht, deshalb ist das Konfidenzintervall bewusst verbreitert. Weicht die Lösungsquote einer Aufgabe nach vielen Tests stark von ihrer Schwierigkeit ab (b = 0 entspricht etwa 50 bis 60 % richtig), ist sie leichter oder schwerer als angenommen.</p></div>`;
  }
  $('#analysis').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ipv]');
    if (!b) return;
    const box = $(`#analysis [data-ipvbox="${CSS.escape(b.dataset.ipv)}"]`);
    box.hidden = !box.hidden;
    const target = box.classList.contains('pv') ? box : box.querySelector('.pv');
    if (!box.hidden) target.innerHTML = preview(ITEM[b.dataset.ipv]);
    b.textContent = box.hidden ? (b.dataset.ipv === 'ss1' ? 'Beispiel ansehen' : 'Ansehen') : 'Zuklappen';
  });

  // ---------- Einstellungen ----------
  function fillSettings() {
    $('#s-title').value = settings.title || '';
    $('#s-open').checked = !!settings.open;
    $('#s-show').checked = !!settings.showResults;
    $('#s-code').value = settings.code || '';
    $('#plink').textContent = location.origin + '/';
    $('#pw-note').textContent = 'Alle anderen angemeldeten Geräte werden dabei abgemeldet.' + (envPassword ? ' Das beim Einrichten hinterlegte Passwort (ADMIN_PASSWORD) funktioniert weiterhin.' : '');
  }
  $('#setform').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const d = await api('settings', { title: $('#s-title').value, open: $('#s-open').checked, showResults: $('#s-show').checked, code: $('#s-code').value });
      settings = d.settings;
      $('#set-msg').textContent = 'Gespeichert.';
    } catch (ex) { $('#set-msg').textContent = ex.message; }
    setTimeout(() => { $('#set-msg').textContent = ''; }, 3000);
  });
  $('#pwform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('#np1').value, b = $('#np2').value;
    if (a.length < 6) { $('#pw-msg').textContent = 'Mindestens 6 Zeichen.'; return; }
    if (a !== b) { $('#pw-msg').textContent = 'Die Passwörter stimmen nicht überein.'; return; }
    try {
      await api('password', { password: a });
      $('#np1').value = $('#np2').value = '';
      $('#pw-msg').textContent = 'Passwort geändert.';
    } catch (ex) { $('#pw-msg').textContent = ex.message; }
  });
  $('#copylink').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#plink').textContent); $('#copylink').textContent = 'Kopiert'; } catch {
      const r = document.createRange(); r.selectNodeContents($('#plink'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      $('#copylink').textContent = 'Markiert';
    }
    setTimeout(() => { $('#copylink').textContent = 'Kopieren'; }, 2000);
  });
  $('#wipe').addEventListener('click', async () => {
    if ($('#wipe-in').value.trim().toUpperCase() !== 'LÖSCHEN') { $('#wipe-msg').textContent = 'Bitte LÖSCHEN eintippen.'; return; }
    try {
      const d = await api('delete', { all: true });
      $('#wipe-in').value = '';
      $('#wipe-msg').textContent = `${d.n} Einträge gelöscht.`;
    } catch (ex) { $('#wipe-msg').textContent = ex.message; }
  });

  // ---------- Navigation ----------
  const TABS = ['live', 'ergebnisse', 'aufgaben', 'einstellungen'];
  const curTab = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'live');
  function route() {
    if (!token) return;
    const t = curTab();
    TABS.forEach((k) => { $('#p-' + k).hidden = k !== t; });
    document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === t));
    if (t === 'ergebnisse') renderResults();
    if (t === 'aufgaben') renderAnalysis();
    if (t === 'einstellungen') fillSettings();
  }
  window.addEventListener('hashchange', route);
  function renderAll() {
    renderLive();
    renderFeed();
    if (curTab() === 'ergebnisse') renderResults();
    if (curTab() === 'einstellungen') fillSettings();
    if (detailId && !sessions.has(detailId)) closeDetail();
  }

  if (token) start().catch(() => showLogin());
  else showLogin();
}
