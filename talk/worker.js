// Pagosa Talk — comment backend for "Pagosa River, Weather & Snow"
// Cloudflare Worker + D1. Created by Dave Tuggle.
//
// Settings (Worker > Settings > Variables and Secrets / Bindings):
//   DB               D1 database binding (required)
//   ADMIN_PASSWORD   secret: your moderation password (required)
//   ALLOWED_ORIGINS  text: sites allowed to use it, comma separated
//                    e.g. https://elwood67.github.io
//   DISCORD_WEBHOOK  secret (optional): Discord webhook URL for new-post pings
//   BOT_TOKEN        secret (optional): lets the forecast job draft answers
//   GH_TOKEN         secret (optional): GitHub token (Actions read & write on san-juan-river) so the
//                    cron triggers can start Claude's forecast on time
//
// Every visitor post and every Claude draft waits for approval at /admin.
// /api/roads relays CDOT's Wolf Creek Pass (US 160) road conditions, trimmed and cached 5 minutes.

const BOARDS = { reports: 'Local Reports', ask: 'Ask a Local', chat: 'Community Chat' };
const MAX_BODY = 1000, MAX_NAME = 40;
const RESERVED = /^(claude|admin|administrator|moderator|mod|elwood|site owner|pagosa talk)\b/i;
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS comments (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     board TEXT NOT NULL,
     parent_id INTEGER,
     name TEXT NOT NULL,
     body TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'visitor',
     status TEXT NOT NULL DEFAULT 'pending',
     created_at INTEGER NOT NULL,
     approved_at INTEGER,
     ip_hash TEXT)`,
  `CREATE INDEX IF NOT EXISTS comments_board ON comments (board, status, created_at)`,
  `CREATE INDEX IF NOT EXISTS comments_parent ON comments (parent_id)`,
  `CREATE TABLE IF NOT EXISTS hits (kind TEXT NOT NULL, ip_hash TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS hits_k ON hits (kind, ip_hash, at)`,
  `CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL)`,
];
let schemaReady = false;

async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
  schemaReady = true;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

function corsHeaders(req, env) {
  const origin = req.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Visitors' IP addresses are never stored, only a salted hash used for rate limits.
async function ipHash(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  return (await sha('pt|' + (env.ADMIN_PASSWORD || '') + '|' + ip)).slice(0, 24);
}

async function tooMany(env, kind, h, limits) {
  const now = Date.now();
  for (const [windowMs, max] of limits) {
    const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM hits WHERE kind=? AND ip_hash=? AND at>?')
      .bind(kind, h, now - windowMs).first();
    if (r.n >= max) return true;
  }
  return false;
}

async function hit(env, kind, h) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO hits (kind, ip_hash, at) VALUES (?,?,?)').bind(kind, h, now),
    env.DB.prepare('DELETE FROM hits WHERE at<?').bind(now - 2 * 864e5),
  ]);
}

function clean(s, max) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function same(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function bearer(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '');
  return m ? m[1].trim() : '';
}

async function isAdmin(req, env, h) {
  if (!env.ADMIN_PASSWORD) return false;
  if (await tooMany(env, 'badpw', h, [[10 * 6e4, 8]])) return false;
  if (same(bearer(req), env.ADMIN_PASSWORD)) return true;
  await hit(env, 'badpw', h);
  return false;
}

async function body(req) {
  try { return await req.json(); } catch { return null; }
}

async function notify(env, text) {
  if (!env.DISCORD_WEBHOOK) return;
  try {
    await fetch(env.DISCORD_WEBHOOK, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }),
    });
  } catch (e) { /* a failed ping never blocks a post */ }
}

const PUBLIC_COLS = 'id, board, parent_id, name, body, role, created_at';

// ---------- public ----------
async function listPublic(env, board) {
  const r = await env.DB.prepare(
    `SELECT ${PUBLIC_COLS} FROM comments WHERE board=? AND status='approved' ORDER BY created_at DESC LIMIT 400`
  ).bind(board).all();
  return r.results;
}

async function createPublic(req, env, h, origin) {
  const d = await body(req);
  if (!d) return json({ error: 'Bad request.' }, 400);
  if (d.hp) return json({ ok: true, pending: true }); // honeypot: pretend it worked
  const board = String(d.board || '');
  if (!BOARDS[board]) return json({ error: 'Unknown board.' }, 400);
  const started = Number(d.t || 0);
  if (!started || Date.now() - started < 4000) return json({ error: 'That was quick! Please wait a few seconds and try again.' }, 400);
  let name = clean(d.name, MAX_NAME).replace(/\s+/g, ' ');
  if (!name) name = 'Anonymous';
  if (RESERVED.test(name)) return json({ error: 'Please pick a different name.' }, 400);
  const text = clean(d.body, MAX_BODY + 1);
  if (text.length < 3) return json({ error: 'Please write a little more.' }, 400);
  if (text.length > MAX_BODY) return json({ error: `Please keep it under ${MAX_BODY} characters.` }, 400);
  const links = (text.match(/https?:\/\/|www\.[a-z0-9-]+\.[a-z]/gi) || []).length;
  if (links > 1) return json({ error: 'Only one link per post, please.' }, 400);
  let parent = null;
  if (d.parent_id != null && d.parent_id !== '') {
    parent = await env.DB.prepare(`SELECT id, parent_id, name FROM comments WHERE id=? AND board=? AND status='approved'`)
      .bind(Number(d.parent_id), board).first();
    if (!parent) return json({ error: 'That post is gone.' }, 400);
    if (parent.parent_id) parent = { id: parent.parent_id, name: parent.name }; // keep threads one level deep
  }
  if (await tooMany(env, 'post', h, [[10 * 6e4, 3], [864e5, 15]]))
    return json({ error: 'You have posted a lot in a short time. Please try again later.' }, 429);
  await hit(env, 'post', h);
  const now = Date.now();
  const r = await env.DB.prepare(
    `INSERT INTO comments (board, parent_id, name, body, role, status, created_at, ip_hash) VALUES (?,?,?,?, 'visitor','pending',?,?)`
  ).bind(board, parent ? parent.id : null, name, text, now, h).run();
  const admin = new URL('/admin', req.url).toString();
  await notify(env, `New post waiting on **${BOARDS[board]}**${parent ? ' (reply)' : ''} from ${name}:\n> ${text.replace(/\n/g, '\n> ').slice(0, 600)}\nApprove or delete: ${admin}`);
  return json({ ok: true, pending: true, id: r.meta && r.meta.last_row_id });
}

// ---------- admin ----------
async function adminList(env) {
  const pending = (await env.DB.prepare(
    `SELECT c.id, c.board, c.parent_id, c.name, c.body, c.role, c.created_at, c.ip_hash,
            p.name AS parent_name, p.body AS parent_body
       FROM comments c LEFT JOIN comments p ON p.id = c.parent_id
      WHERE c.status='pending' ORDER BY c.created_at ASC LIMIT 200`).all()).results;
  const recent = (await env.DB.prepare(
    `SELECT c.id, c.board, c.parent_id, c.name, c.body, c.role, c.created_at, p.name AS parent_name
       FROM comments c LEFT JOIN comments p ON p.id = c.parent_id
      WHERE c.status='approved' ORDER BY c.created_at DESC LIMIT 60`).all()).results;
  const trow = await env.DB.prepare(`SELECT v FROM cache WHERE k='trigger'`).first();
  return json({ pending, recent, boards: BOARDS, triggers: trow ? JSON.parse(trow.v) : [], trigger_ready: !!env.GH_TOKEN });
}

async function adminAction(req, env, action) {
  const d = await body(req) || {};
  if (action === 'run-forecast') return json(await runForecast(env, 'manual'));
  const id = Number(d.id);
  if (action === 'approve') {
    const row = await env.DB.prepare(`SELECT id FROM comments WHERE id=? AND status='pending'`).bind(id).first();
    if (!row) return json({ error: 'Not found or already approved.' }, 404);
    const text = d.body != null ? clean(d.body, MAX_BODY * 2) : null;
    if (text !== null && text.length < 2) return json({ error: 'Text is empty.' }, 400);
    await env.DB.prepare(
      text === null ? `UPDATE comments SET status='approved', approved_at=? WHERE id=?`
                    : `UPDATE comments SET status='approved', approved_at=?, body=? WHERE id=?`
    ).bind(...(text === null ? [Date.now(), id] : [Date.now(), text, id])).run();
    return json({ ok: true });
  }
  if (action === 'edit') {   // fix the text of a post that's already live
    const text = clean(d.body, MAX_BODY * 2);
    if (text.length < 2) return json({ error: 'Text is empty.' }, 400);
    const r = await env.DB.prepare(`UPDATE comments SET body=? WHERE id=? AND status='approved'`).bind(text, id).run();
    if (!r.meta || !r.meta.changes) return json({ error: 'Not found.' }, 404);
    return json({ ok: true });
  }
  if (action === 'delete') {
    const row = await env.DB.prepare('SELECT role, status FROM comments WHERE id=?').bind(id).first();
    if (row && row.role === 'claude' && row.status === 'pending') {   // keep a declined draft as a marker so Claude doesn't redraft that question
      await env.DB.prepare(`UPDATE comments SET status='declined' WHERE id=?`).bind(id).run();
      return json({ ok: true });
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM comments WHERE parent_id=?').bind(id),
      env.DB.prepare('DELETE FROM comments WHERE id=?').bind(id),
    ]);
    return json({ ok: true });
  }
  if (action === 'post') { // Dave posting or replying as the site owner
    const board = String(d.board || '');
    let parentId = d.parent_id != null && d.parent_id !== '' ? Number(d.parent_id) : null;
    if (parentId) {
      const p = await env.DB.prepare('SELECT id, parent_id, board FROM comments WHERE id=?').bind(parentId).first();
      if (!p) return json({ error: 'That post is gone.' }, 400);
      parentId = p.parent_id || p.id;
      d.board = p.board;
    } else if (!BOARDS[board]) return json({ error: 'Unknown board.' }, 400);
    const text = clean(d.body, MAX_BODY * 2);
    if (text.length < 2) return json({ error: 'Text is empty.' }, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO comments (board, parent_id, name, body, role, status, created_at, approved_at) VALUES (?,?,?,?, 'dave','approved',?,?)`
    ).bind(String(d.board), parentId, 'Dave', text, now, now).run();
    return json({ ok: true });
  }
  return json({ error: 'Unknown action.' }, 404);
}

// ---------- bot (forecast job drafts answers; Dave approves) ----------
async function botQuestions(env) {
  const r = await env.DB.prepare(
    `SELECT q.id, q.name, q.body, q.created_at,
            (SELECT GROUP_CONCAT(a.role || ': ' || a.body, '\n---\n') FROM comments a
              WHERE a.parent_id=q.id AND a.status='approved') AS answers
       FROM comments q
      WHERE q.board='ask' AND q.parent_id IS NULL AND q.status='approved' AND q.role='visitor' AND q.created_at>?
        AND NOT EXISTS (SELECT 1 FROM comments a WHERE a.parent_id=q.id AND a.role IN ('claude','dave'))
      ORDER BY q.created_at ASC LIMIT 10`).bind(Date.now() - 14 * 864e5).all();
  return json({ questions: r.results });
}

async function botDraft(req, env) {
  const d = await body(req) || {};
  const q = await env.DB.prepare(
    `SELECT id FROM comments WHERE id=? AND board='ask' AND parent_id IS NULL AND status='approved'`).bind(Number(d.parent_id)).first();
  if (!q) return json({ error: 'No such question.' }, 404);
  const dup = await env.DB.prepare(`SELECT 1 FROM comments WHERE parent_id=? AND role IN ('claude','dave')`).bind(q.id).first();
  if (dup) return json({ error: 'Already answered or drafted.' }, 409);
  const text = clean(d.body, MAX_BODY * 2);
  if (text.length < 2) return json({ error: 'Text is empty.' }, 400);
  await env.DB.prepare(
    `INSERT INTO comments (board, parent_id, name, body, role, status, created_at) VALUES ('ask',?, 'Claude', ?, 'claude','pending',?)`
  ).bind(q.id, text, Date.now()).run();
  await notify(env, `Claude drafted an answer on **Ask a Local**:\n> ${text.replace(/\n/g, '\n> ').slice(0, 600)}\nApprove, edit or delete: ${new URL('/admin', req.url)}`);
  return json({ ok: true });
}


// ---------- Wolf Creek Pass road conditions (CDOT COtrip, public, no key) ----------
// CDOT's feeds are statewide (the winter-driving one is ~5 MB), so this Worker pulls them,
// keeps only US 160 over the pass, and saves the small result in D1 for 5 minutes.
const CDOT = 'https://api-511x-co.carsprogram.org/events/map-features?eventClassifications=';
const ROAD_LAYERS = ['roadClosures', 'chainLaws', 'winterDriving', 'roadReports', 'roadWork'];
const PASS = { route: 'US 160', from: 140, to: 190 };   // mile points: Pagosa Springs (about 143) to South Fork (about 186)
const ROADS_TTL = 5 * 6e4;
let roadsMem = null;

function closeBrace(t, i) {   // index of the } matching the { at t[i], skipping strings
  let depth = 0, inStr = false;
  for (let k = i; k < t.length; k++) {
    const c = t.charCodeAt(k);
    if (inStr) { if (c === 92) k++; else if (c === 34) inStr = false; continue; }
    if (c === 34) inStr = true;
    else if (c === 123) depth++;
    else if (c === 125 && --depth === 0) return k;
  }
  return -1;
}

function htmlText(h) {
  return String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}

async function roadLayer(layer, now, base) {
  const r = await fetch(base + layer, { headers: { accept: 'application/json', 'user-agent': 'PagosaRiverWeatherSnow/1.0 (elwood67.github.io)' } });
  if (!r.ok) throw new Error(layer + ' HTTP ' + r.status);
  const t = await r.text();
  const KEY = '"route":"' + PASS.route + '"', HEAD = '{"type":"Feature","properties":';
  const out = [];
  let i = 0;
  while ((i = t.indexOf(KEY, i)) !== -1) {
    const s = t.lastIndexOf(HEAD, i);
    const ps = s + HEAD.length;
    const e = s < 0 ? -1 : closeBrace(t, ps);
    if (e < 0 || e < i) { i += KEY.length; continue; }
    i = e;
    let p; try { p = JSON.parse(t.slice(ps, e + 1)); } catch (err) { continue; }
    const rep = p.eventReport || {}, loc = rep.location || {}, ed = rep.eventDescription || {};
    const a = Number((loc.primaryPoint || {}).linearReference), b = Number((loc.secondaryPoint || {}).linearReference);
    const lo = Math.min(a, isFinite(b) ? b : a), hi = Math.max(a, isFinite(b) ? b : a);
    if (!isFinite(lo) || hi < PASS.from || lo > PASS.to) continue;
    const begin = (rep.beginTime || {}).time, end = (rep.endTime || {}).time;
    if (begin && begin > now + 10 * 6e4) continue;   // scheduled for later
    if (end && end < now) continue;                  // already over
    out.push({
      layer, id: p.id, title: p.title || '', condition: ed.tellMeText || ed.headlinePhrase || p.title || '',
      where: ed.descriptionBrief || '', text: htmlText(p.description || ed.descriptionFull), updated: p.updated || null,
      from: Math.round(lo * 10) / 10, to: Math.round(hi * 10) / 10, link: 'https://www.cotrip.org/events/' + encodeURIComponent(p.id || ''),
    });
  }
  return out;
}

async function buildRoads(env) {
  const now = Date.now();
  const base = env.CDOT_BASE || CDOT;   // CDOT_BASE only for testing
  const got = await Promise.allSettled(ROAD_LAYERS.map(l => roadLayer(l, now, base)));
  const items = [], missing = [], seen = new Set();
  got.forEach((g, n) => {
    if (g.status !== 'fulfilled') { missing.push(ROAD_LAYERS[n]); return; }
    for (const it of g.value) { if (!seen.has(it.id)) { seen.add(it.id); items.push(it); } }
  });
  return { fetched_at: now, source: 'CDOT COtrip', pass: PASS, items, missing };
}

async function roads(env) {
  const now = Date.now();
  if (roadsMem && now - roadsMem.fetched_at < ROADS_TTL) return roadsMem;
  const row = await env.DB.prepare(`SELECT v, at FROM cache WHERE k='roads'`).first();
  if (row && now - row.at < ROADS_TTL) { roadsMem = JSON.parse(row.v); return roadsMem; }
  let fresh = null;
  try { fresh = await buildRoads(env); } catch (e) { fresh = null; }
  if (fresh && fresh.missing.length < ROAD_LAYERS.length) {
    roadsMem = fresh;
    await env.DB.prepare(`INSERT INTO cache (k, v, at) VALUES ('roads', ?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, at=excluded.at`)
      .bind(JSON.stringify(fresh), fresh.fetched_at).run();
    return fresh;
  }
  if (row) { const old = JSON.parse(row.v); old.stale = true; return old; }   // CDOT unreachable: hand back the last good copy, marked stale
  return { fetched_at: null, source: 'CDOT COtrip', pass: PASS, items: [], missing: ROAD_LAYERS, error: 'CDOT could not be reached.' };
}


// ---------- On-time forecast trigger ----------
// GitHub's own scheduler runs hours late or skips. Cloudflare's cron triggers (set in the dashboard)
// call this at 4:41 am, 11:43 am and 5:47 pm Pagosa time, and it presses GitHub's "Run workflow" button.
// Needs the secret GH_TOKEN: a fine-grained GitHub token for elwood67/san-juan-river with Actions read & write only.
const GH = { repo: 'elwood67/san-juan-river', workflow: 'ai-forecast.yml', ref: 'main' };

async function logTrigger(env, entry) {
  try {
    const row = await env.DB.prepare(`SELECT v FROM cache WHERE k='trigger'`).first();
    const list = row ? JSON.parse(row.v) : [];
    list.unshift(entry);
    await env.DB.prepare(`INSERT INTO cache (k, v, at) VALUES ('trigger', ?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, at=excluded.at`)
      .bind(JSON.stringify(list.slice(0, 15)), entry.at).run();
  } catch (e) { /* logging never blocks the trigger */ }
}

async function runForecast(env, who) {
  const at = Date.now();
  if (!env.GH_TOKEN) { const r = { at, who, ok: false, status: 0, note: 'GH_TOKEN secret not set' }; await logTrigger(env, r); return r; }
  let status = 0, note = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(`${env.GH_API || 'https://api.github.com'}/repos/${GH.repo}/actions/workflows/${GH.workflow}/dispatches`, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + env.GH_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28',
                   'user-agent': 'pagosa-talk-worker', 'content-type': 'application/json' },
        body: JSON.stringify({ ref: GH.ref, inputs: { who } }),
      });
      status = r.status;
      if (r.status === 204) { note = attempt > 1 ? 'worked on 2nd try' : ''; break; }
      note = (await r.text()).slice(0, 200);
      if (r.status < 500) break;   // a bad token or setting won't fix itself on a retry
    } catch (e) { note = String(e).slice(0, 200); }
    await new Promise(res => setTimeout(res, 5000));
  }
  const result = { at, who, ok: status === 204, status, note };
  await logTrigger(env, result);
  return result;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!env.DB) return json({ error: 'Database not connected yet (add the DB binding).' }, 500, cors);
    await ensureSchema(env);
    const h = await ipHash(req, env);
    const p = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (p === '/admin') return new Response(ADMIN_HTML, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' } });
      if (p === '/api/comments' && req.method === 'GET') {
        const board = url.searchParams.get('board') || '';
        if (!BOARDS[board]) return json({ error: 'Unknown board.' }, 400, cors);
        return json({ comments: await listPublic(env, board) }, 200, cors);
      }
      if (p === '/api/comments' && req.method === 'POST') {
        if (!cors['access-control-allow-origin']) return json({ error: 'Posting is only allowed from the site.' }, 403);
        const r = await createPublic(req, env, h);
        for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
        return r;
      }
      if (p.startsWith('/api/admin/')) {
        if (!(await isAdmin(req, env, h))) return json({ error: 'Wrong password (or too many tries — wait 10 minutes).' }, 401);
        if (p === '/api/admin/list') return adminList(env);
        if (req.method === 'POST') return adminAction(req, env, p.slice('/api/admin/'.length));
      }
      if (p.startsWith('/api/bot/')) {
        if (!env.BOT_TOKEN || !same(bearer(req), env.BOT_TOKEN)) return json({ error: 'Not allowed.' }, 401);
        if (p === '/api/bot/questions') return botQuestions(env);
        if (p === '/api/bot/draft' && req.method === 'POST') return botDraft(req, env);
      }
      if (p === '/api/roads' && req.method === 'GET')   // public data: any site may read it
        return json(await roads(env), 200, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=120' });
      if (p === '/') return json({ ok: true, service: 'Pagosa Talk', boards: Object.keys(BOARDS) }, 200, cors);
      return json({ error: 'Not found.' }, 404, cors);
    } catch (e) {
      return json({ error: 'Server error.' }, 500, cors);
    }
  },

  async scheduled(event, env, ctx) {   // Cloudflare cron trigger
    await ensureSchema(env);
    ctx.waitUntil(runForecast(env, 'worker'));
  },
};

// ---------- moderation page (served at /admin) ----------
const ADMIN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Pagosa Talk · moderation</title>
<style>
:root{--bg:#0d1517;--panel:#142024;--fg:#e2ecea;--muted:#90a39e;--line:#26383b;--ok:#4fb38a;--bad:#e0675a;--ai:#8fb4ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
.wrap{max-width:820px;margin:0 auto;padding:16px}h1{font-size:20px;margin:4px 0 12px}h2{font-size:16px;margin:22px 0 8px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px;margin:10px 0}
.meta{font-size:12.5px;color:var(--muted)}.meta b{color:var(--fg)}.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;border:1px solid var(--line);margin-right:6px}
.tag.claude{color:var(--ai);border-color:var(--ai)}.tag.dave{color:var(--ok);border-color:var(--ok)}
.ctx{font-size:13px;color:var(--muted);border-left:3px solid var(--line);padding-left:8px;margin:6px 0;white-space:pre-wrap}
.txt{white-space:pre-wrap;margin:6px 0;word-wrap:break-word}
textarea,input,select{width:100%;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit}
textarea{min-height:90px}
button{font:600 14px system-ui;border:0;border-radius:8px;padding:9px 14px;cursor:pointer;margin:6px 6px 0 0;min-height:40px}
.ap{background:var(--ok);color:#06130e}.del{background:var(--bad);color:#1a0705}.plain{background:var(--line);color:var(--fg)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.row>*{flex:1 1 160px}
#msg{min-height:1.4em;color:var(--muted)}
</style></head><body><div class="wrap">
<h1>Pagosa Talk · moderation</h1>
<div id="login" class="card"><div class="row"><input id="pw" type="password" placeholder="Moderation password" autocomplete="current-password"><button class="ap" id="go">Open</button></div></div>
<div id="app" hidden>
  <div class="row"><button class="plain" id="reload">Refresh</button><button class="plain" id="out">Lock</button></div>
  <div id="msg"></div>
  <h2>Waiting for approval (<span id="np">0</span>)</h2><div id="pending"></div>
  <h2>Claude's forecast</h2>
  <div class="card"><button class="ap" id="runfc">Run forecast now</button><div class="meta" id="trig" style="margin-top:8px"></div></div>
  <h2>Post as Dave</h2>
  <div class="card"><div class="row"><select id="nb"></select></div><textarea id="nt" placeholder="Write a post…"></textarea><button class="ap" id="np2">Post now</button></div>
  <h2>Live on the site (latest 60)</h2><div id="recent"></div>
</div>
<script>
const $=id=>document.getElementById(id);let PW=sessionStorage.getItem('ptpw')||'',BOARDS={};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const when=t=>new Date(t).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
async function api(path,data){const r=await fetch('/api/admin/'+path,{method:data?'POST':'GET',headers:{'authorization':'Bearer '+PW,'content-type':'application/json'},body:data?JSON.stringify(data):undefined});
 const j=await r.json().catch(()=>({error:'Bad reply'}));if(r.status===401){sessionStorage.removeItem('ptpw');PW='';show(false);}if(!r.ok)throw new Error(j.error||r.status);return j;}
function show(on){$('login').hidden=on;$('app').hidden=!on;}
function tag(c,pd){return c.role==='claude'?'<span class="tag claude">Claude (AI)'+(pd?' draft':'')+'</span>':c.role==='dave'?'<span class="tag dave">You</span>':''}
function card(c,pending){const d=document.createElement('div');d.className='card';
 d.innerHTML='<div class="meta">'+tag(c,pending)+'<b>'+esc(c.name)+'</b> · '+esc(BOARDS[c.board]||c.board)+' · '+when(c.created_at)+(c.parent_id?' · reply to '+esc(c.parent_name||'#'+c.parent_id):'')+'</div>'+
 (pending&&c.parent_body?'<div class="ctx">'+esc(c.parent_body)+'</div>':'')+
 (pending?'<textarea>'+esc(c.body)+'</textarea>':'<div class="txt">'+esc(c.body)+'</div>')+
 '<div>'+(pending?'<button class="ap" data-a="approve">Approve'+(c.role==='claude'?' (edits included)':'')+'</button>':'<button class="plain" data-a="edit">Edit</button><button class="plain" data-a="reply">Reply as Dave</button>')+'<button class="del" data-a="delete">Delete</button></div>';
 d.addEventListener('click',async e=>{const a=e.target.dataset&&e.target.dataset.a;if(!a)return;
  try{if(a==='approve'){const ta=d.querySelector('textarea');await api('approve',{id:c.id,body:ta.value!==c.body?ta.value:undefined});}
   else if(a==='delete'){if(!confirm('Delete this post'+(c.parent_id?'':' and its replies')+'? This cannot be undone.'))return;await api('delete',{id:c.id});}
   else if(a==='edit'){const t=d.querySelector('.txt');if(!d.querySelector('textarea.ed')){const ta=document.createElement('textarea');ta.className='ed';ta.value=c.body;t.replaceWith(ta);e.target.textContent='Save';ta.focus();return;}
    await api('edit',{id:c.id,body:d.querySelector('textarea.ed').value});}
   else if(a==='reply'){const t=prompt('Reply as Dave to '+c.name+':');if(!t)return;await api('post',{parent_id:c.id,body:t});}
   load('Done.');}catch(err){$('msg').textContent=err.message;}});
 return d;}
async function load(m){try{const j=await api('list');BOARDS=j.boards;show(true);
 $('np').textContent=j.pending.length;$('pending').replaceChildren(...(j.pending.length?j.pending.map(c=>card(c,true)):[Object.assign(document.createElement('div'),{className:'meta',textContent:'Nothing waiting.'})]));
 $('recent').replaceChildren(...j.recent.map(c=>card(c,false)));
 $('trig').innerHTML=(j.trigger_ready?'':'<b>Not set up yet:</b> add the GH_TOKEN secret on the Worker.<br>')+(j.triggers.length?'Recent starts:<br>'+j.triggers.slice(0,8).map(t=>when(t.at)+' · '+(t.who==='worker'?'on schedule':'you')+' · '+(t.ok?'started':'<b style="color:var(--bad)">failed ('+t.status+') '+esc(t.note)+'</b>')).join('<br>'):'No starts yet.');
 if(!$('nb').options.length)$('nb').innerHTML=Object.entries(BOARDS).map(([k,v])=>'<option value="'+k+'">'+esc(v)+'</option>').join('');
 $('msg').textContent=m||'Updated '+new Date().toLocaleTimeString();}catch(e){$('msg').textContent=e.message;}}
$('go').onclick=()=>{PW=$('pw').value;sessionStorage.setItem('ptpw',PW);load();};
$('pw').onkeydown=e=>{if(e.key==='Enter')$('go').click();};
$('reload').onclick=()=>load();$('out').onclick=()=>{sessionStorage.removeItem('ptpw');PW='';show(false);};
$('runfc').onclick=async()=>{$('runfc').disabled=true;try{const r=await api('run-forecast',{});load(r.ok?'Forecast started. It takes about 2 minutes, and the site picks it up within 5 more.':'Could not start it: '+r.status+' '+r.note);}catch(e){$('msg').textContent=e.message;}$('runfc').disabled=false;};
$('np2').onclick=async()=>{const t=$('nt').value.trim();if(!t)return;try{await api('post',{board:$('nb').value,body:t});$('nt').value='';load('Posted.');}catch(e){$('msg').textContent=e.message;}};
if(PW)load();
</script></div></body></html>`;
