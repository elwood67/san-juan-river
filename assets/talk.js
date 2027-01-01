/* Pagosa Talk: comments, plus the Wolf Creek Pass road relay (Cloudflare Worker backend). Leave PT_API empty to hide both. */
const PT_API = 'https://pagosa-talk.knightspursuit.workers.dev';
/* "Your posts", remembered only in this browser (nothing about you is stored on the server): which posts are yours,
   which thread each is in, and the newest reply you've seen there. Used for the "new replies" bar on every page. */
const PT_MINE = (function () {
  const KEEP = 30 * 864e5, NAMES = { reports: 'Local Reports', ask: 'Ask a Local', chat: 'Community Chat' };
  const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: no alerts */ } };
  function mine() { const now = Date.now(); return (read('ptMine') || []).filter(m => m && m.id && now - m.at < KEEP); }
  function seen() { return read('ptSeen') || {}; }
  return {
    NAMES,
    list: mine,
    ids: () => new Set(mine().map(m => m.id)),
    add(id, board, thread) {
      const L = mine().filter(m => m.id !== id); L.push({ id, board, thread: thread || id, at: Date.now() }); write('ptMine', L.slice(-40));
      const S = seen(); if (!(S[thread || id] >= id)) { S[thread || id] = id; write('ptSeen', S); }   // only replies after your post count as new
    },
    // New replies by other people in your threads, from a board's public list.
    fresh(comments, board) {
      const L = mine().filter(m => m.board === board), ids = new Set(mine().map(m => m.id)), S = seen(), out = {};
      for (const m of L) {
        const last = S[m.thread] || m.id;
        const n = comments.filter(c => c.parent_id === m.thread && c.id > last && !ids.has(c.id)).length;
        if (n) out[m.thread] = n;
      }
      return out;
    },
    markSeen(thread, comments) {
      const ids = comments.filter(c => c.parent_id === thread).map(c => c.id);   // replies only
      if (!ids.length) return;
      const S = seen(), top = Math.max(...ids); if (!(S[thread] >= top)) { S[thread] = top; write('ptSeen', S); }
    },
    lastSeen: thread => seen()[thread] || 0,
  };
})();
(function () {
  const API = PT_API;
  const box = document.getElementById('talk');
  if (!API || !box || !window.fetch) return;
  const $ = id => document.getElementById(id);
  const BOARDS = {
    reports: { lead: "What's it like where you are? Snow at your place, roads, ice on the river. Say where and when.", ph: 'e.g. 5" of new snow at our place in the Lakes since 6 am. Hwy 160 plowed but icy.' },
    ask: { lead: 'Visiting? Ask anything about Pagosa. Locals, the admin and Claude (AI) answer.', ph: 'e.g. Is the Wolf Creek pass OK for a rental car this weekend?' },
    chat: { lead: 'Anything about Pagosa: news, ideas, recommendations.', ph: 'Say something about Pagosa…' }
  };
  const PAGE = 15;
  let board = 'reports', items = [], shown = PAGE, replyTo = null, started = Date.now(), busy = false, jumpTo = null;
  const store = { get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  $('ptName').value = store.get('ptName');

  function ago(t) {
    const m = Math.round((Date.now() - t) / 6e4);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    if (h < 24) return h + ' h ago';
    const d = new Date(t);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  let newAfter = {};   // thread -> newest reply already seen, captured before this view marks them seen
  function item(c, isReply) {
    const d = el('div', 'pt-item'); d.id = 'post-' + c.id;
    const meta = el('div', 'pt-meta');
    meta.append(el('b', null, c.role === 'claude' ? 'Claude' : c.role === 'dave' ? 'Admin' : c.name));
    if (c.role === 'dave') meta.append(el('span', 'pt-badge dave', 'Site admin'));
    if (c.role === 'claude') meta.append(el('span', 'pt-badge claude', 'AI'));
    const when = el('span', null, ago(c.created_at)); when.title = new Date(c.created_at).toLocaleString(); meta.append(when);
    if (isReply && newAfter[c.parent_id] != null && c.id > newAfter[c.parent_id] && !PT_MINE.ids().has(c.id)) meta.append(el('span', 'pt-badge new', 'New'));
    if (PT_MINE.ids().has(c.id)) meta.append(el('span', 'pt-badge you', 'You'));
    d.append(meta, el('div', 'pt-body', c.body));
    if (c.role === 'claude') d.append(el('div', 'pt-ai', 'Written by Claude, an AI, and approved by an admin. It can be wrong; check before you rely on it.'));
    if (!isReply) {
      const b = el('button', 'pt-link', 'Reply'); b.type = 'button';
      b.addEventListener('click', () => startReply(c));
      d.append(b);
    }
    return d;
  }
  function render() {
    const tops = items.filter(c => !c.parent_id).sort((a, b) => b.created_at - a.created_at);
    const kids = {};
    items.filter(c => c.parent_id).forEach(c => (kids[c.parent_id] = kids[c.parent_id] || []).push(c));
    const list = $('ptList'); list.replaceChildren();
    if (!tops.length) list.append(el('div', 'pt-dim', 'No posts here yet. Be the first!'));
    tops.slice(0, shown).forEach(c => {
      const d = item(c, false);
      const r = (kids[c.id] || []).sort((a, b) => a.created_at - b.created_at);
      if (r.length) { const w = el('div', 'pt-replies'); r.forEach(x => w.append(item(x, true))); d.insertBefore(w, d.lastChild); }
      list.append(d);
    });
    $('ptMore').hidden = tops.length <= shown;
    const myThreads = new Set(PT_MINE.list().map(m => m.thread));
    tops.slice(0, shown).filter(c => myThreads.has(c.id)).forEach(c => PT_MINE.markSeen(c.id, items));   // you've now seen the replies on screen
    if (window.PT_ALERT) window.PT_ALERT.refresh();
  }
  async function load() {
    try {
      const r = await fetch(API + '/api/comments?board=' + board, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      items = j.comments || [];
      newAfter = {}; PT_MINE.list().filter(m => m.board === board).forEach(m => { newAfter[m.thread] = PT_MINE.lastSeen(m.thread) || m.id; });
      if (jumpTo) {   // came from a "new replies" link or a saved post link: open that thread
        const hit = items.find(c => c.id === jumpTo), top = hit ? (hit.parent_id || hit.id) : null;
        const tops = items.filter(c => !c.parent_id).sort((a, b) => b.created_at - a.created_at), at = tops.findIndex(c => c.id === top);
        if (at >= shown) shown = Math.ceil((at + 1) / PAGE) * PAGE;
        render();
        const target = document.getElementById('post-' + jumpTo);
        if (target) { target.classList.add('pt-hl'); target.scrollIntoView({ block: 'center' }); }
        else if (!hit) msg('That post is waiting for approval or has been removed.');
        jumpTo = null;
      } else render();
    } catch (e) { $('ptList').replaceChildren(el('div', 'pt-dim', "Couldn't load posts right now. Try again later.")); }
  }
  function setBoard(b) {
    board = b; shown = PAGE; cancelReply();
    document.querySelectorAll('#ptTabs button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.b === b)));
    $('ptLead').textContent = BOARDS[b].lead; $('ptBody').placeholder = BOARDS[b].ph;
    $('ptList').replaceChildren(el('div', 'pt-dim', 'Loading…')); load();
  }
  function startReply(c) {
    replyTo = c; $('ptReplyName').textContent = c.role === 'claude' ? 'Claude' : c.role === 'dave' ? 'Admin' : c.name; $('ptReplying').hidden = false;
    $('ptBody').placeholder = 'Write your reply…'; $('ptBody').focus();
  }
  function cancelReply() { replyTo = null; $('ptReplying').hidden = true; $('ptBody').placeholder = BOARDS[board].ph; }
  function msg(t, err) { const m = $('ptMsg'); m.textContent = t; m.className = 'pt-msg' + (err ? ' err' : ''); }
  function postedMsg(id, pending) {
    const m = $('ptMsg'); m.className = 'pt-msg';
    m.replaceChildren(el('span', null, pending ? 'Thanks! Your post will show up once an admin checks it. ' : 'Posted! Thanks for sharing. '));
    if (!id) return;
    const url = location.origin + location.pathname + '#post-' + id;
    const a = el('a', null, 'Link to your post'); a.href = url;
    const b = el('button', 'pt-link', 'Copy link'); b.type = 'button';
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); b.textContent = 'Copied!'; }
      catch (e) { window.prompt('Copy this link:', url); }
    });
    m.append(a, ' · ', b, el('span', 'pt-note', ' We\u2019ll show a note on this site when someone replies (on this phone or computer).'));
  }

  $('ptTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.b !== board) setBoard(b.dataset.b); });
  $('ptMore').addEventListener('click', () => { shown += PAGE; render(); });
  $('ptCancel').addEventListener('click', cancelReply);
  $('ptBody').addEventListener('input', () => { $('ptCount').textContent = $('ptBody').value.length + ' / 1000'; });
  $('ptForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const body = $('ptBody').value.trim();
    if (body.length < 3) { msg('Please write a little more.', true); return; }
    busy = true; $('ptSend').disabled = true; msg('Sending…');
    const name = $('ptName').value.trim(); store.set('ptName', name);
    try {
      const r = await fetch(API + '/api/comments', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ board, name, body, parent_id: replyTo ? replyTo.id : null, hp: $('ptHp').value, t: started }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      const thread = replyTo ? replyTo.id : j.id;
      if (j.id) PT_MINE.add(j.id, board, thread);
      $('ptBody').value = ''; $('ptCount').textContent = '0 / 1000'; cancelReply();
      if (j.pending === false) load();   // the Claude moderator approved it on the spot
      postedMsg(j.id, j.pending !== false);
    } catch (err) { msg(err.message || "Couldn't send. Please try again.", true); }
    busy = false; $('ptSend').disabled = false;
  });
  function fromHash() {
    const m = /^#post-(\d+)$/.exec(location.hash); if (!m) return false;
    jumpTo = Number(m[1]);
    const mineHit = PT_MINE.list().find(x => x.id === jumpTo || x.thread === jumpTo);
    if (mineHit) { setBoard(mineHit.board); return true; }
    // not one of yours (a shared link): look on each board
    (async () => {
      for (const b of Object.keys(BOARDS)) {
        try { const j = await (await fetch(API + '/api/comments?board=' + b, { cache: 'no-store' })).json();
          if ((j.comments || []).some(c => c.id === jumpTo)) { setBoard(b); return; } } catch (e) { /* next board */ }
      }
      jumpTo = null; setBoard('reports'); msg('That post is waiting for approval or has been removed.');
    })();
    return true;
  }
  window.addEventListener('hashchange', fromHash);
  box.hidden = false;
  if (!fromHash()) setBoard('reports');
})();

/* "New replies" bar on every page: checks the boards you've posted on (only if you have) and links to the thread. */
(function () {
  if (!PT_API || !window.fetch || !document.querySelector('.pnav')) return;
  const bar = document.createElement('div'); bar.className = 'pt-alert'; bar.hidden = true; bar.setAttribute('role', 'status');
  document.querySelector('.pnav').after(bar);
  const onTalk = !!document.getElementById('talk');
  async function boardList(b) {
    const k = 'ptBoard:' + b;
    try { const c = JSON.parse(sessionStorage.getItem(k) || 'null'); if (c && Date.now() - c.at < 12e4) return c.comments; } catch (e) { /* no cache */ }
    const j = await (await fetch(PT_API + '/api/comments?board=' + b, { cache: 'no-store' })).json();
    try { sessionStorage.setItem(k, JSON.stringify({ at: Date.now(), comments: j.comments || [] })); } catch (e) { /* fine */ }
    return j.comments || [];
  }
  async function refresh() {
    const boards = [...new Set(PT_MINE.list().map(m => m.board))];
    if (!boards.length) { bar.hidden = true; return; }
    let total = 0, first = null;
    for (const b of boards) {
      try {
        if (onTalk) sessionStorage.removeItem('ptBoard:' + b);   // the Talk page itself always reads fresh
        const f = PT_MINE.fresh(await boardList(b), b);
        for (const [t, n] of Object.entries(f)) { total += n; if (!first) first = { thread: Number(t), board: b }; }
      } catch (e) { /* offline: try next time */ }
    }
    if (!total) { bar.hidden = true; return; }
    const link = document.createElement('a'); link.href = 'talk.html#post-' + first.thread;
    link.textContent = '\ud83d\udcac ' + total + ' new ' + (total === 1 ? 'reply' : 'replies') + ' to your post' + (total > 1 ? 's' : '') + ' on ' + PT_MINE.NAMES[first.board] + ' →';
    if (onTalk) link.addEventListener('click', () => { if (location.hash === '#post-' + first.thread) window.dispatchEvent(new HashChangeEvent('hashchange')); });
    bar.replaceChildren(link); bar.hidden = false;
  }
  window.PT_ALERT = { refresh: () => { refresh(); } };
  refresh();
})();

/* "Your business here" on Home and "Own a restaurant?" on Eat & Drink: a short form that goes to the Worker (saved for /admin, pinged to Dave on Discord). */
(function () {
  const spot = document.getElementById('adSpot');
  if (!PT_API || !spot || !window.fetch) return;
  const $ = id => document.getElementById(id);
  const started = Date.now(); let busy = false;
  const gc = path => { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path, title: 'Your business here', event: true }); } catch (e) { /* never blocks */ } };
  const KINDS = {   // only the Eat & Drink form has the "What do you need?" choice; Home's is always a Featured-spot inquiry
    add: ['Add my place', 'What you sell or serve, your hours, phone and website…', 'Thanks! Dave will add your place soon.'],
    change: ['Change my info', 'What should change? New hours, phone, menu link…', "Thanks! Dave will update your listing soon."],
    feature: ['Featured spot', "What you serve, what you'd like featured, when…", 'Thanks! Dave will get back to you soon.'],
  };
  const kind = () => ($('adKind') && KINDS[$('adKind').value]) ? $('adKind').value : 'feature';
  if ($('adKind')) $('adKind').addEventListener('change', () => { $('adMsgIn').placeholder = KINDS[kind()][1]; });
  function msg(t, err) { $('adMsg').textContent = t; $('adMsg').className = 'ad-msg' + (err ? ' err' : ''); }
  function openForm(on) { $('adForm').hidden = !on; $('adOpen').setAttribute('aria-expanded', String(on)); if (on) { msg(''); $('adName').focus(); } }
  $('adOpen').addEventListener('click', () => { const on = $('adForm').hidden; openForm(on); if (on) gc('click/ad/open'); });
  $('adCancel').addEventListener('click', () => openForm(false));
  $('adForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const contact = $('adContact').value.trim();
    if (!/@|\d{3}.*\d{4}/.test(contact)) { msg('Please add a phone number or email so Dave can reach you.', true); return; }
    busy = true; $('adSend').disabled = true; msg('Sending…');
    try {
      const r = await fetch(PT_API + '/api/leads', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: $('adName').value, business: $('adBiz').value, contact, kind: kind(),
          message: ($('adKind') ? '[' + KINDS[kind()][0] + '] ' : '') + $('adMsgIn').value, hp: $('adHp').value, t: started }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      const k = kind();
      $('adForm').reset(); openForm(false); gc(k === 'feature' ? 'ad/sent' : 'ad/sent/' + k);
      msg(KINDS[k][2]);
    } catch (err) { msg(err.message || "Couldn't send. Please try again.", true); }
    busy = false; $('adSend').disabled = false;
  });
  spot.hidden = false;
})();

/* Wolf Creek Pass road conditions: CDOT COtrip, trimmed to US 160 over the pass by the Worker. */
(function () {
  const box = document.getElementById('wxRoad');
  if (!PT_API || !box || !window.fetch) return;
  const $ = id => document.getElementById(id);
  const ORDER = { roadClosures: 0, chainLaws: 1, winterDriving: 2, roadReports: 3, roadWork: 4 };
  const TAG = { roadClosures: 'Closure', chainLaws: 'Chain / traction law', winterDriving: 'Road conditions', roadReports: 'Traffic', roadWork: 'Road work' };
  const COLOR = { roadClosures: '#c2412d', chainLaws: '#d9663a', winterDriving: '#5b7fd6' };
  const COTRIP = '<a href="https://www.cotrip.org/" target="_blank" rel="noopener">COtrip ↗</a>';
  const clock = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/Denver', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function render(j) {
    const items = (j.items || []).slice().sort((a, b) => ORDER[a.layer] - ORDER[b.layer]);
    const top = items.find(i => i.layer === 'roadClosures') || items.find(i => i.layer === 'chainLaws') || items.find(i => i.layer === 'winterDriving');
    const cond = items.filter(i => i.layer === 'winterDriving');
    let head;
    if (!j.fetched_at) head = "Couldn't get CDOT's report right now";
    else if (items.some(i => i.layer === 'roadClosures')) head = 'Closure reported on the pass';
    else if (cond.length) head = cond[0].condition;
    else head = 'No winter conditions, closures or chain laws reported';
    $('wxRoadHead').textContent = head;
    box.style.setProperty('--rc', top ? COLOR[top.layer] : 'var(--line)');
    $('wxRoadList').innerHTML = items.map(i => '<li><span class="rd-tag">' + TAG[i.layer] + '</span>' +
      '<span' + (i.layer === 'roadClosures' || i.layer === 'chainLaws' ? ' class="rd-alert"' : '') + '>' + esc(i.condition) + '</span>' +
      (i.where ? ' · ' + esc(i.where) : '') + (/^https:\/\/www\.cotrip\.org\//.test(i.link || '') ? ' · <a href="' + esc(i.link) + '" target="_blank" rel="noopener">details ↗</a>' : '') + '</li>').join('');
    const newest = Math.max(0, ...items.map(i => i.updated || 0));
    let cap = '';
    if (!j.fetched_at) cap = 'Check ' + COTRIP + ' or call 511 for the pass.';
    else {
      if (j.stale) cap += '<span class="rd-old">CDOT could not be reached just now; this is the last report we got (' + clock(j.fetched_at) + '). </span>';
      if (newest) {
        const h = (Date.now() - newest) / 36e5;
        cap += (h > 12 ? '<span class="rd-old">CDOT last updated this ' + Math.round(h) + ' hours ago. </span>' : 'CDOT updated this ' + clock(newest) + '. ');
      }
      if (!items.length) cap += 'CDOT lists nothing for US 160 between Pagosa Springs and South Fork right now; they don\'t report every patch of ice. ';
      cap += 'From CDOT\'s COtrip, checked every few minutes. Conditions on the pass change fast: check ' + COTRIP + ', the pass cameras there, or call 511 before you go.';
    }
    $('wxRoadCap').innerHTML = cap;
    box.hidden = false;
  }
  async function load() {
    try {
      const r = await fetch(PT_API + '/api/roads', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      render(await r.json());
    } catch (e) { render({ fetched_at: null, items: [] }); }
  }
  load();
  setInterval(() => { if (!document.hidden) load(); }, 10 * 6e4);
})();


/* Home page: the newest Local Reports from Pagosa Talk. */
(function () {
  const box = document.getElementById('homeReports');
  if (!PT_API || !box || !window.fetch) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ago = t => { const m = Math.round((Date.now() - t) / 6e4); if (m < 60) return Math.max(m, 1) + ' min ago'; const h = Math.round(m / 60);
    return h < 24 ? h + ' h ago' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
  const cut = s => s.length > 280 ? s.slice(0, 277).replace(/\s+\S*$/, '') + '…' : s;
  fetch(PT_API + '/api/comments?board=reports', { cache: 'no-store' }).then(r => r.json()).then(j => {
    const tops = (j.comments || []).filter(c => !c.parent_id).sort((a, b) => b.created_at - a.created_at).slice(0, 3);
    document.getElementById('hmReports').innerHTML = tops.length
      ? tops.map(c => '<li><b>' + esc(c.role === 'dave' ? 'Admin' : c.role === 'claude' ? 'Claude' : c.name) + '</b> <span class="hm-when">' + ago(c.created_at) + '</span><div class="pt-body">' + esc(cut(c.body)) + '</div></li>').join('')
      : '<li class="pt-dim">No reports yet. Seen snow, ice or high water? Be the first to post one.</li>';
    box.hidden = false;
  }).catch(() => { box.hidden = true; });
})();
