// Cloudflare Worker: liefert die Seiten aus und leitet /api/* an das
// Durable Object "Hub" weiter. Der Hub speichert alles in SQLite und
// schickt Änderungen per WebSocket live an angemeldete Admins.
import { DurableObject } from 'cloudflare:workers';
import { SUBTESTS, ITEMS, publicSubtest, overview, normalizeAnswer, isCorrect, answerLabel, bankForAdmin } from './items.js';
import { computeResult, itemAnalysis } from './scoring.js';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      const h = new Headers(req.headers);
      h.set('x-country', req.cf?.country || '');
      const fwd = new Request(req, { headers: h });
      return env.HUB.get(env.HUB.idFromName('main')).fetch(fwd);
    }
    return env.ASSETS.fetch(req);
  },
};

const DEFAULTS = { title: 'IQ-Test', open: true, showResults: true, code: '' };
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const fail = (msg, status = 400) => json({ error: msg }, status);
const now = () => Date.now();
const rid = (bytes) => {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const SUB = Object.fromEntries(SUBTESTS.map((s) => [s.key, s]));
const TOTAL_ITEMS = SUBTESTS.reduce((n, s) => n + s.items.length, 0);

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.fails = [];
    this.creates = [];
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions(
        id TEXT PRIMARY KEY, token TEXT UNIQUE, name TEXT, age INTEGER,
        created INTEGER, last_seen INTEGER, status TEXT DEFAULT 'active',
        cur_key TEXT, cur_idx INTEGER, cur_since INTEGER,
        n_ok INTEGER DEFAULT 0, n_bad INTEGER DEFAULT 0,
        away_n INTEGER DEFAULT 0, away_ms INTEGER DEFAULT 0, away_now INTEGER DEFAULT 0, away_since INTEGER,
        copies INTEGER DEFAULT 0, finished INTEGER, iq INTEGER, result TEXT,
        country TEXT, device TEXT);
      CREATE TABLE IF NOT EXISTS runs(sid TEXT, key TEXT, started INTEGER, finished INTEGER, PRIMARY KEY(sid, key));
      CREATE TABLE IF NOT EXISTS answers(sid TEXT, item TEXT, st TEXT, ans TEXT, correct INTEGER, rt INTEGER, ts INTEGER, late INTEGER DEFAULT 0, PRIMARY KEY(sid, item));
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, sid TEXT, kind TEXT, data TEXT);
      CREATE INDEX IF NOT EXISTS ev_sid ON events(sid);
      CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS admin_tokens(token TEXT PRIMARY KEY, created INTEGER);
    `);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // ---------- Speicher-Helfer ----------
  rows(q, ...b) { return this.sql.exec(q, ...b).toArray(); }
  row(q, ...b) { return this.rows(q, ...b)[0] || null; }
  kvGet(k, d = null) { const r = this.row('SELECT v FROM kv WHERE k=?', k); return r ? JSON.parse(r.v) : d; }
  kvSet(k, v) { this.sql.exec('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)); }
  settings() { return { ...DEFAULTS, ...this.kvGet('settings', {}) }; }

  summary(s) {
    const r = s.result ? JSON.parse(s.result) : null;
    return {
      id: s.id, name: s.name, age: s.age, created: s.created, lastSeen: s.last_seen, status: s.status,
      curKey: s.cur_key, curIdx: s.cur_idx, curSince: s.cur_since, ok: s.n_ok, bad: s.n_bad,
      awayN: s.away_n, awayMs: s.away_ms, awayNow: !!s.away_now, awaySince: s.away_since, copies: s.copies,
      finished: s.finished, iq: s.iq, lo: r?.lo ?? null, hi: r?.hi ?? null, country: s.country, device: s.device,
      done: this.rows('SELECT key FROM runs WHERE sid=? AND finished IS NOT NULL', s.id).map((x) => x.key),
    };
  }
  sessById(id) { return this.row('SELECT * FROM sessions WHERE id=?', id); }

  log(sid, kind, data = {}) {
    const ts = now();
    this.sql.exec('INSERT INTO events(ts,sid,kind,data) VALUES(?,?,?,?)', ts, sid, kind, JSON.stringify(data));
    const id = this.row('SELECT last_insert_rowid() AS id').id;
    if (id % 500 === 0) this.sql.exec('DELETE FROM events WHERE id < ?', id - 20000);
    return { id, ts, sid, kind, data };
  }
  broadcast(msg) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets('admin')) {
      try { ws.send(text); } catch { /* Verbindung schon zu */ }
    }
  }
  push(sid, extra = {}) {
    const s = this.sessById(sid);
    if (s) this.broadcast({ t: 'upd', s: this.summary(s), ...extra });
  }

  // ---------- Admin-Anmeldung ----------
  needsSetup() { return !this.env.ADMIN_PASSWORD && !this.kvGet('admin'); }
  async checkPassword(pw) {
    if (typeof pw !== 'string' || !pw) return false;
    if (this.env.ADMIN_PASSWORD && (await sha('x' + pw)) === (await sha('x' + this.env.ADMIN_PASSWORD))) return true;
    const a = this.kvGet('admin');
    return !!a && (await sha(a.salt + pw)) === a.hash;
  }
  async setPassword(pw) {
    const salt = rid(16);
    this.kvSet('admin', { salt, hash: await sha(salt + pw) });
  }
  newAdminToken() {
    const t = rid(32);
    this.sql.exec('INSERT INTO admin_tokens(token,created) VALUES(?,?)', t, now());
    this.sql.exec('DELETE FROM admin_tokens WHERE created < ?', now() - 30 * 864e5);
    return t;
  }
  isAdmin(req, url) {
    const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
    if (!t) return false;
    return !!this.row('SELECT 1 AS x FROM admin_tokens WHERE token=? AND created > ?', t, now() - 30 * 864e5);
  }
  throttled() {
    const cut = now() - 15 * 60e3;
    this.fails = this.fails.filter((x) => x > cut);
    return this.fails.length >= 8;
  }

  // ---------- Router ----------
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\//, '');
    try {
      if (path.startsWith('admin/')) return await this.admin(req, url, path.slice(6));
      return await this.participant(req, url, path);
    } catch (e) {
      console.error(e);
      return fail('Serverfehler', 500);
    }
  }

  async body(req) {
    try { return await req.json(); } catch { return {}; }
  }

  // ---------- Teilnehmende ----------
  async participant(req, url, path) {
    const st = this.settings();
    if (path === 'info' && req.method === 'GET') {
      return json({
        title: st.title, open: st.open, needCode: !!st.code, subtests: overview(),
        hero: SUBTESTS[0].practice[0].cells,
      });
    }
    if (req.method !== 'POST') return fail('Methode nicht erlaubt', 405);
    const b = await this.body(req);

    if (path === 'session') {
      if (!st.open) return fail('Der Test ist gerade geschlossen.', 403);
      if (st.code && String(b.code || '').trim().toLowerCase() !== st.code.trim().toLowerCase()) return fail('Der Zugangscode stimmt nicht.', 403);
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const age = parseInt(b.age, 10);
      if (!name) return fail('Bitte gib deinen Namen ein.');
      if (!(age >= 10 && age <= 100)) return fail('Bitte gib ein Alter zwischen 10 und 100 ein.');
      const cut = now() - 60e3;
      this.creates = this.creates.filter((x) => x > cut);
      if (this.creates.length >= 30) return fail('Gerade starten sehr viele Tests. Bitte versuch es in einer Minute erneut.', 429);
      this.creates.push(now());
      const id = rid(6), token = rid(24);
      const ua = req.headers.get('user-agent') || '';
      const device = /Mobi|Android|iPhone/i.test(ua) ? 'Handy' : /iPad|Tablet/i.test(ua) ? 'Tablet' : 'Computer';
      this.sql.exec('INSERT INTO sessions(id,token,name,age,created,last_seen,country,device) VALUES(?,?,?,?,?,?,?,?)',
        id, token, name, age, now(), now(), (req.headers.get('x-country') || '').slice(0, 2), device);
      const e = this.log(id, 'join', { name, age });
      this.push(id, { e });
      return json({ id, token });
    }

    const s = this.row('SELECT * FROM sessions WHERE token=?', String(b.t || ''));
    if (!s) return fail('Sitzung nicht gefunden', 404);
    const sid = s.id;
    this.sql.exec('UPDATE sessions SET last_seen=? WHERE id=? AND last_seen < ?', now(), sid, now() - 10000);

    if (path === 'state') {
      const runs = Object.fromEntries(this.rows('SELECT key, started, finished FROM runs WHERE sid=?', sid).map((r) => [r.key, r]));
      const answered = this.rows('SELECT item FROM answers WHERE sid=?', sid).map((r) => r.item);
      return json({
        id: sid, name: s.name, status: s.status, runs, answered, now: now(),
        result: s.status === 'done' && st.showResults && s.result ? JSON.parse(s.result) : null,
      });
    }
    if (path === 'ping') {
      this.broadcast({ t: 'seen', id: sid, ts: now() });
      return json({ ok: true });
    }
    if (path === 'away') {
      const away = !!b.away;
      if (away && !s.away_now) {
        this.sql.exec('UPDATE sessions SET away_now=1, away_since=?, away_n=away_n+1 WHERE id=?', now(), sid);
        this.push(sid, { e: this.log(sid, 'away', { name: s.name, key: s.cur_key, idx: s.cur_idx }) });
      } else if (!away && s.away_now) {
        const ms = Math.max(0, now() - (s.away_since || now()));
        this.sql.exec('UPDATE sessions SET away_now=0, away_ms=away_ms+? WHERE id=?', ms, sid);
        this.push(sid, { e: this.log(sid, 'back', { name: s.name, ms }) });
      }
      return json({ ok: true });
    }
    if (path === 'copy') {
      this.sql.exec('UPDATE sessions SET copies=copies+1 WHERE id=?', sid);
      this.push(sid, { e: this.log(sid, 'copy', { name: s.name, key: s.cur_key, idx: s.cur_idx }) });
      return json({ ok: true });
    }
    if (s.status !== 'active') return fail('Dieser Test ist bereits abgeschlossen.', 409);

    if (path === 'start') {
      const sub = SUB[b.key];
      if (!sub) return fail('Unbekannter Abschnitt');
      let run = this.row('SELECT * FROM runs WHERE sid=? AND key=?', sid, sub.key);
      if (!run) {
        this.sql.exec('INSERT INTO runs(sid,key,started) VALUES(?,?,?)', sid, sub.key, now());
        run = this.row('SELECT * FROM runs WHERE sid=? AND key=?', sid, sub.key);
        this.sql.exec('UPDATE sessions SET cur_key=?, cur_idx=0, cur_since=? WHERE id=?', sub.key, now(), sid);
        this.push(sid, { e: this.log(sid, 'section', { name: s.name, key: sub.key }) });
      }
      const answered = this.rows('SELECT item FROM answers WHERE sid=? AND st=?', sid, sub.key).map((r) => r.item);
      return json({ sub: publicSubtest(sub), started: run.started, finished: run.finished, now: now(), answered });
    }
    if (path === 'view') {
      const sub = SUB[b.key];
      const idx = parseInt(b.idx, 10);
      if (!sub || !(idx >= 0 && idx < sub.items.length)) return fail('Ungültig');
      this.sql.exec('UPDATE sessions SET cur_key=?, cur_idx=?, cur_since=? WHERE id=?', sub.key, idx, now(), sid);
      this.push(sid);
      return json({ ok: true });
    }
    if (path === 'answer') {
      const item = ITEMS.get(String(b.item || ''));
      if (!item) return fail('Unbekannte Aufgabe');
      const run = this.row('SELECT * FROM runs WHERE sid=? AND key=?', sid, item.st);
      if (!run) return fail('Abschnitt nicht gestartet', 409);
      if (this.row('SELECT 1 AS x FROM answers WHERE sid=? AND item=?', sid, item.id)) return json({ ok: true, dup: true });
      const limit = SUB[item.st].limit;
      const late = limit && now() > run.started + limit * 1000 + 15000 ? 1 : 0;
      const ans = normalizeAnswer(item, b.ans);
      const ok = !late && isCorrect(item, ans) ? 1 : 0;
      const rt = Math.max(0, Math.min(36e5, parseInt(b.rt, 10) || 0));
      this.sql.exec('INSERT INTO answers(sid,item,st,ans,correct,rt,ts,late) VALUES(?,?,?,?,?,?,?,?)',
        sid, item.id, item.st, ans === null ? null : String(ans), ok, rt, now(), late);
      this.sql.exec(`UPDATE sessions SET n_ok=n_ok+?, n_bad=n_bad+? WHERE id=?`, ok, 1 - ok, sid);
      const a = { item: item.id, st: item.st, idx: item.idx, ok, label: answerLabel(item, ans), rt, late };
      const extra = { a };
      if (item.st !== 'ss') extra.e = this.log(sid, 'answer', { name: s.name, key: item.st, idx: item.idx, ok, label: a.label, sol: answerLabel(item, item.key), rt, skip: ans === null });
      this.push(sid, extra);
      return json({ ok: true });
    }
    if (path === 'done') {
      const sub = SUB[b.key];
      if (!sub) return fail('Unbekannter Abschnitt');
      const run = this.row('SELECT * FROM runs WHERE sid=? AND key=?', sid, sub.key);
      if (run && !run.finished) {
        this.sql.exec('UPDATE runs SET finished=? WHERE sid=? AND key=?', now(), sid, sub.key);
        const r = this.row('SELECT SUM(correct) AS ok, COUNT(*) AS n FROM answers WHERE sid=? AND st=?', sid, sub.key);
        this.push(sid, { e: this.log(sid, 'section-done', { name: s.name, key: sub.key, ok: r.ok || 0, n: sub.items.length, timeout: !!b.timeout }) });
      }
      return json({ ok: true });
    }
    if (path === 'finish') {
      const ans = new Map(this.rows('SELECT item, correct FROM answers WHERE sid=?', sid).map((r) => [r.item, r]));
      const result = computeResult(ans);
      this.sql.exec("UPDATE sessions SET status='done', finished=?, iq=?, result=?, away_now=0 WHERE id=?", now(), result.iq, JSON.stringify(result), sid);
      this.sql.exec('UPDATE runs SET finished=? WHERE sid=? AND finished IS NULL', now(), sid);
      this.push(sid, { e: this.log(sid, 'finish', { name: s.name, iq: result.iq, lo: result.lo, hi: result.hi }) });
      return json({ result: st.showResults ? result : null });
    }
    return fail('Nicht gefunden', 404);
  }

  // ---------- Admin ----------
  async admin(req, url, path) {
    if (path === 'status') return json({ needsSetup: this.needsSetup() });
    if (path === 'setup' && req.method === 'POST') {
      if (!this.needsSetup()) return fail('Das Admin-Passwort ist bereits festgelegt.', 403);
      const b = await this.body(req);
      if (String(b.password || '').length < 6) return fail('Das Passwort braucht mindestens 6 Zeichen.');
      await this.setPassword(String(b.password));
      return json({ token: this.newAdminToken() });
    }
    if (path === 'login' && req.method === 'POST') {
      if (this.throttled()) return fail('Zu viele Fehlversuche. Bitte warte 15 Minuten.', 429);
      const b = await this.body(req);
      if (!(await this.checkPassword(b.password))) {
        this.fails.push(now());
        return fail('Falsches Passwort.', 401);
      }
      return json({ token: this.newAdminToken() });
    }
    if (!this.isAdmin(req, url)) return fail('Nicht angemeldet', 401);

    if (path === 'ws') {
      if (req.headers.get('upgrade') !== 'websocket') return fail('WebSocket erwartet', 426);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], ['admin']);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (path === 'logout' && req.method === 'POST') {
      const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      this.sql.exec('DELETE FROM admin_tokens WHERE token=?', t);
      return json({ ok: true });
    }
    if (path === 'overview') {
      const sessions = this.rows('SELECT * FROM sessions ORDER BY created DESC LIMIT 500');
      const recent = now() - 6 * 36e5;
      const out = sessions.map((s) => {
        const sum = this.summary(s);
        if (s.status === 'active' || (s.finished || 0) > recent)
          sum.ans = this.rows('SELECT item, correct FROM answers WHERE sid=?', s.id).map((r) => [r.item, r.correct]);
        return sum;
      });
      const feed = this.rows('SELECT * FROM events ORDER BY id DESC LIMIT 150').map((e) => ({ ...e, data: JSON.parse(e.data) }));
      return json({ settings: this.settings(), sessions: out, feed, now: now(), totalItems: TOTAL_ITEMS, envPassword: !!this.env.ADMIN_PASSWORD });
    }
    if (path === 'bank') return json({ subtests: bankForAdmin() });
    if (path === 'session') {
      const s = this.sessById(url.searchParams.get('id') || '');
      if (!s) return fail('Nicht gefunden', 404);
      const answers = this.rows('SELECT item, st, ans, correct, rt, ts, late FROM answers WHERE sid=? ORDER BY ts', s.id).map((a) => {
        const it = ITEMS.get(a.item);
        const raw = a.ans === null ? null : it && ['matrix', 'rotation', 'choice', 'speed'].includes(it.pub.type) ? Number(a.ans) : a.ans;
        return { ...a, label: it ? answerLabel(it, raw) : a.ans, raw, sol: it ? answerLabel(it, it.key) : '' };
      });
      const runs = this.rows('SELECT key, started, finished FROM runs WHERE sid=?', s.id);
      const events = this.rows('SELECT * FROM events WHERE sid=? ORDER BY id', s.id).map((e) => ({ ...e, data: JSON.parse(e.data) }));
      let result = s.result ? JSON.parse(s.result) : null;
      let provisional = false;
      if (!result && answers.length) {
        result = computeResult(new Map(answers.map((a) => [a.item, a])));
        provisional = true;
      }
      return json({ s: this.summary(s), answers, runs, events, result, provisional });
    }
    if (path === 'items') {
      const rows = this.rows('SELECT sid, item, correct, rt FROM answers');
      const fin = this.rows("SELECT id FROM sessions WHERE status='done'").map((r) => r.id);
      const speed = this.rows("SELECT sid, SUM(correct) AS ok, COUNT(*) - SUM(correct) AS bad FROM answers WHERE st='ss' GROUP BY sid");
      const iqs = this.rows("SELECT iq FROM sessions WHERE status='done' AND iq IS NOT NULL").map((r) => r.iq);
      return json({ analysis: itemAnalysis(rows, fin), speed: speed.map((r) => r.ok - r.bad), iqs });
    }
    if (path === 'settings' && req.method === 'POST') {
      const b = await this.body(req);
      const cur = this.settings();
      const next = {
        title: typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 60) : cur.title,
        open: typeof b.open === 'boolean' ? b.open : cur.open,
        showResults: typeof b.showResults === 'boolean' ? b.showResults : cur.showResults,
        code: typeof b.code === 'string' ? b.code.trim().slice(0, 40) : cur.code,
      };
      this.kvSet('settings', next);
      this.broadcast({ t: 'settings', settings: next });
      return json({ settings: next });
    }
    if (path === 'password' && req.method === 'POST') {
      const b = await this.body(req);
      if (String(b.password || '').length < 6) return fail('Das Passwort braucht mindestens 6 Zeichen.');
      await this.setPassword(String(b.password));
      const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      this.sql.exec('DELETE FROM admin_tokens WHERE token != ?', t);
      return json({ ok: true });
    }
    if (path === 'delete' && req.method === 'POST') {
      const b = await this.body(req);
      const ids = b.all ? this.rows('SELECT id FROM sessions').map((r) => r.id) : [String(b.id || '')];
      for (const id of ids) {
        this.sql.exec('DELETE FROM answers WHERE sid=?', id);
        this.sql.exec('DELETE FROM runs WHERE sid=?', id);
        this.sql.exec('DELETE FROM events WHERE sid=?', id);
        this.sql.exec('DELETE FROM sessions WHERE id=?', id);
      }
      this.broadcast(b.all ? { t: 'reset' } : { t: 'removed', id: ids[0] });
      return json({ ok: true, n: ids.length });
    }
    if (path === 'csv') return this.csv(url.searchParams.get('kind'));
    return fail('Nicht gefunden', 404);
  }

  csv(kind) {
    const esc = (v) => {
      if (v === null || v === undefined) return '';
      let s = String(v);
      if (/^[=+\-@]/.test(s)) s = "'" + s; // keine Formeln in Excel
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const iso = (t) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) : '');
    let lines;
    if (kind === 'answers') {
      lines = [['sitzung', 'name', 'abschnitt', 'aufgabe', 'antwort', 'loesung', 'richtig', 'zeit_s', 'zu_spaet', 'zeitpunkt_utc']];
      for (const a of this.rows('SELECT a.*, s.name FROM answers a JOIN sessions s ON s.id=a.sid ORDER BY a.sid, a.ts')) {
        const it = ITEMS.get(a.item);
        const raw = a.ans === null ? null : it && it.pub.type !== 'series' && it.pub.type !== 'span' ? Number(a.ans) : a.ans;
        lines.push([a.sid, a.name, it?.st, a.item, it ? answerLabel(it, raw) : a.ans, it ? answerLabel(it, it.key) : '', a.correct, (a.rt / 1000).toFixed(1), a.late, iso(a.ts)]);
      }
    } else {
      const head = ['sitzung', 'name', 'alter', 'gestartet_utc', 'beendet_utc', 'status', 'iq', 'ki_unten', 'ki_oben', 'prozentrang'];
      for (const st of SUBTESTS) head.push(`${st.key}_roh`, `${st.key}_index`);
      head.push('tab_verlassen', 'weg_s', 'kopiert', 'land', 'geraet');
      lines = [head];
      for (const s of this.rows('SELECT * FROM sessions ORDER BY created')) {
        const r = s.result ? JSON.parse(s.result) : null;
        const row = [s.id, s.name, s.age, iso(s.created), iso(s.finished), s.status, s.iq, r?.lo, r?.hi, r?.percentile];
        for (const st of SUBTESTS) {
          const p = r?.parts.find((x) => x.key === st.key);
          row.push(p?.raw, p?.iq);
        }
        row.push(s.away_n, Math.round(s.away_ms / 1000), s.copies, s.country, s.device);
        lines.push(row);
      }
    }
    const body = '﻿' + lines.map((l) => l.map(esc).join(';')).join('\r\n');
    return new Response(body, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="iq-test-${kind === 'answers' ? 'antworten' : 'ergebnisse'}.csv"`,
        'cache-control': 'no-store',
      },
    });
  }

  webSocketMessage(ws, msg) {
    if (msg === 'ping') ws.send('pong');
  }
  webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch { /* schon zu */ }
  }
}
