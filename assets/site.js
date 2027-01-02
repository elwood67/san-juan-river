// version tag of this file (from its ?v= link), reused for files it loads later, so phones fetch fresh copies together
const SITE_V = (document.currentScript && new URL(document.currentScript.src, location.href).searchParams.get('v')) || '1';
// Shared parsers: used verbatim inside the page and in the verification run.
const SRC = {
  usgs: 'https://waterservices.usgs.gov/nwis/iv/?sites=09342500&parameterCd=00060,00065&period=P14D&format=rdb',
  gauge: 'https://api.water.noaa.gov/nwps/v1/gauges/PSPC2',
  fcst: 'https://api.water.noaa.gov/nwps/v1/gauges/PSPC2/stageflow/forecast'
};
const TZ_OFF = { MDT: '-06:00', MST: '-07:00' };
// Crests Dave asked for, matched by date in NWS's historic crest list.
const WANTED_CRESTS = [
  { date: '2026-11-01', label: 'Nov 1 2026 crest' },
  { date: '2026-10-23', label: 'Oct 23 2026 crest' },
  { date: '2025-10-14', label: 'Oct 2025 flood' },
  { date: '1911-10-05', label: '1911 record' }
];

// A crest's calendar day in Pagosa. NWS gives old crests as a bare date at 00:00 UTC (keep that date);
// timed crests are UTC, so the Nov 1 2026 crest (8 pm MST) is stored as 2026-11-02T03:00Z.
function crestDay(s) {
  const t = Date.parse(s || '');
  if (!isFinite(t)) return '';
  return t % 864e5 === 0 ? new Date(t).toISOString().slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(t);
}

function parseUsgsRdb(text) {
  const rows = text.split('\n').filter(l => l && !l.startsWith('#'));
  if (rows.length < 3) throw new Error('USGS returned no data rows');
  const head = rows[0].split('\t');
  const iT = head.indexOf('datetime'), iZ = head.indexOf('tz_cd');
  const iQ = head.findIndex(h => /_00060$/.test(h));
  const iH = head.findIndex(h => /_00065$/.test(h));
  if (iT < 0 || iZ < 0 || iQ < 0 || iH < 0) throw new Error('USGS table is missing a stage or flow column');
  const series = [];
  for (const line of rows.slice(2)) {
    const c = line.split('\t');
    const off = TZ_OFF[c[iZ]];
    if (!off) continue;
    const t = Date.parse(c[iT].replace(' ', 'T') + ':00' + off);
    const h = parseFloat(c[iH]), q = parseFloat(c[iQ]);
    if (!isFinite(t) || !isFinite(h)) continue;
    series.push([t, h, isFinite(q) ? q : null, c[iH + 1] || '']);
  }
  if (!series.length) throw new Error('USGS returned no gauge-height values');
  series.sort((a, b) => a[0] - b[0]);
  const last = series[series.length - 1];
  // USGS often posts the newest height before its flow; fall back to the newest flow from the last 3 h.
  let flow = last[2];
  if (flow == null) for (let i = series.length - 2; i >= 0 && last[0] - series[i][0] <= 3 * 3600e3; i--) if (series[i][2] != null) { flow = series[i][2]; break; }
  return { series: series.map(s => [s[0], s[1], s[2]]), last: { t: last[0], stage: last[1], flow, qual: last[3] } };
}

function parseNws(gauge, fc) {
  const cats = {};
  const fl = (gauge.flood || {}).categories || {};
  for (const k of ['action', 'minor', 'moderate', 'major']) {
    const s = fl[k] && fl[k].stage;
    if (typeof s === 'number' && s > 0) cats[k] = { stage: s, flow: fl[k].flow > 0 ? fl[k].flow : null };
  }
  const hist = ((gauge.flood || {}).crests || {}).historic || [];
  const crests = [];
  for (const w of WANTED_CRESTS) {
    const c = hist.find(h => crestDay(h.occurredTime) === w.date);
    if (c) crests.push({ label: w.label, t: Date.parse(c.occurredTime), stage: c.stage, flow: c.flow, oldDatum: !!c.olddatum, prelim: c.preliminary === 'P' });
  }
  let forecast = null;
  if (fc && Array.isArray(fc.data)) {
    const mult = (fc.secondaryUnits || '').toLowerCase() === 'kcfs' ? 1000 : 1;
    const pts = fc.data.filter(d => d.primary > -999).map(d => [Date.parse(d.validTime), d.primary, d.secondary > -999 ? Math.round(d.secondary * mult) : null]);
    if (pts.length) {
      const peak = pts.reduce((m, p) => (p[1] > m[1] ? p : m), pts[0]);
      forecast = { issued: Date.parse(fc.issuedTime), points: pts, peak: { t: peak[0], stage: peak[1], flow: peak[2] } };
    }
  }
  return { cats, crests, forecast, name: gauge.name || '' };
}

// The desktop browser's page-text tool wraps the body: "Title…\n---\n<body>\n\nTab Context…"
function extractBody(t) {
  let s = String(t);
  const i = s.indexOf('\n---\n');
  if (i >= 0) s = s.slice(i + 5);
  const j = s.lastIndexOf('\n\nTab Context');
  if (j >= 0) s = s.slice(0, j);
  return s.trim();
}


/* Pages hold only some sections. $() hands back a detached stand-in for an element this page doesn't have, so shared
   code can run anywhere; onPage() says whether the real section is here, and loaders only start for sections that are. */
const GHOST = {};
const $ = id => document.getElementById(id) || GHOST[id] || (GHOST[id] = document.createElement(/^(river|fmap)$/.test(id) ? 'canvas' : 'div'));
const onPage = id => !!document.getElementById(id);
const DEN = 'America/Denver';
const fmtTime = new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const fmtClock = new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const fmtDay = new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short', month: 'short', day: 'numeric' });
const fmtYear = new Intl.DateTimeFormat('en-US', { timeZone: DEN, month: 'short', day: 'numeric', year: 'numeric' });
// NWS stores old crests as a bare date at 00:00 UTC; showing that in Denver time would roll it back a day.
const fmtYearUTC = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const crestDate = t => (t % 864e5 === 0 ? fmtYearUTC : fmtYear).format(t);
const CAT_COLOR = { action: '--act', minor: '--minor', moderate: '--mod', major: '--major' };
const CAT_NAME = { action: 'Action stage', minor: 'Minor flood', moderate: 'Moderate flood', major: 'Major flood' };

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return h + ' h ' + (r ? r + ' min ' : '') + 'ago';
  return Math.round(h / 24) + ' days ago';
}
const ft2 = v => v.toFixed(2);
const cfs = v => v == null ? '–' : Math.round(v).toLocaleString('en-US');

// ---------- state ----------
let snap = null;          // { usgs:{fetchedAt,series,last}, nws:{fetchedAt,cats,crests,forecast} }
let errors = {};          // source -> message from the latest attempt
let mode = 'boot';        // 'live' | 'saved' | 'none'
let modeNote = '';
let busy = false;
function feedback(msg) { $('fb').textContent = msg; }

function category(stage, cats) {
  let c = null;
  for (const k of ['action', 'minor', 'moderate', 'major']) if (cats[k] && stage >= cats[k].stage) c = k;
  return c;
}

// ---------- rendering ----------
function render() {
  const u = snap && snap.usgs, n = snap && snap.nws;
  const cats = n ? n.cats : {};
  if (u) {
    const L = u.last;
    $('vStage').innerHTML = ft2(L.stage) + '<small>ft</small>';
    $('vFlow').innerHTML = cfs(L.flow) + '<small>cfs</small>';
    $('vTime').textContent = fmtTime.format(L.t);
    $('sTime').textContent = ago(L.t) + (L.qual === 'P' ? ' · provisional' : '');
    const day = u.series.filter(s => s[0] >= L.t - 864e5 && s[0] <= L.t - 864e5 + 36e5)[0];
    const prev = u.series.length > 1 ? u.series[u.series.length - 2] : null;
    const sgn = v => (v > 0 ? '+' : v < 0 ? '\u2212' : '\u00b1');
    const dFt = (a, b) => sgn(a - b) + ft2(Math.abs(a - b)) + ' ft';
    const dQ = (a, b) => sgn(a - b) + cfs(Math.abs(a - b)) + ' cfs';
    const mins = prev ? Math.round((L.t - prev[0]) / 60000) : 0;
    const sLines = [], qLines = [];
    if (prev) { sLines.push(dFt(L.stage, prev[1]) + ' vs last reading (' + mins + ' min)'); if (prev[2] != null && L.flow != null) qLines.push(dQ(L.flow, prev[2]) + ' vs last reading'); }
    if (day) { sLines.push(dFt(L.stage, day[1]) + ' vs 24 h ago'); if (day[2] != null && L.flow != null) qLines.push(dQ(L.flow, day[2]) + ' vs 24 h ago'); }
    $('sStage').innerHTML = sLines.length ? sLines.join('<br>') : '&nbsp;';
    qLines.push(...flowNormalLines(L.t, L.flow));
    $('sFlow').innerHTML = qLines.length ? qLines.join('<br>') : '&nbsp;';
    const c = n ? category(L.stage, cats) : null;
    SKY.river(c, L.flow);
    { // safety strip: quiet normally; red and open when the river is at action stage or forecast to reach it
      const pk0 = n && n.forecast && n.forecast.peak, fc0 = pk0 && pk0.t > Date.now() ? category(pk0.stage, cats) : null;
      const alert = !!(c || fc0), sf = $('safety');
      sf.classList.toggle('alert', alert);
      $('sfFlag').textContent = alert ? (c ? 'River high' : 'High water forecast') : 'Unofficial';
      $('sfLead').textContent = alert ? 'Follow Town and County instructions, not this page.' : 'Not for evacuation decisions.';
      if (alert && !sf.dataset.userSet) sf.open = true;
    }
    const chip = $('chip');
    chip.hidden = true;   // the banner badge shows only when the river is at action stage or above, or NWS forecasts it
    if (!n) { chip.textContent = 'Flood stages unavailable'; chip.style.color = 'var(--muted)'; }
    else {
      const pk = n.forecast && n.forecast.peak, fcat = pk && pk.t > Date.now() ? category(pk.stage, cats) : null;
      const FC_WORD = { action: 'action stage', minor: 'minor flooding', moderate: 'moderate flooding', major: 'major flooding' };
      const fNote = fcat ? ' · NWS forecasts ' + FC_WORD[fcat] + ' ('  + ft2(pk.stage) + ' ft) by ' + fmtTime.format(pk.t) : '';
      if (!c) {
        chip.textContent = (fcat ? 'Below flood stage now' : 'Below flood stages' + (cats.action ? ' · ' + ft2(cats.action.stage - L.stage) + ' ft below action' : '')) + fNote;
        chip.style.color = fcat ? 'var(' + CAT_COLOR[fcat] + ')' : 'var(--ok)';
        chip.hidden = !fcat;
      } else { chip.hidden = false; chip.textContent = CAT_NAME[c] + ' now' + fNote; chip.style.color = 'var(' + CAT_COLOR[fcat && ['action','minor','moderate','major'].indexOf(fcat) > ['action','minor','moderate','major'].indexOf(c) ? fcat : c] + ')'; }
    }
  } else {
    SKY.river(null, null);
    $('vStage').innerHTML = '–<small>ft</small>'; $('vFlow').innerHTML = '–<small>cfs</small>';
    $('vTime').textContent = 'No reading'; $('sTime').textContent = ' '; $('sStage').textContent = ' '; $('sFlow').textContent = ' ';
  }
  renderMode(); renderErrors(); renderLegend(); renderSpark(); setRiverTarget(); FM.onData(); HOME.river(); renderSeason();
}

function renderMode() {
  const el = $('mode');
  const parts = [];
  if (mode === 'live') parts.push('<b>Live</b> from USGS and NWS' + (snap && snap.usgs && snap.usgs.source === 'nws' ? ' (readings from NWS while USGS is down)' : ''));
  else if (mode === 'none') parts.push('<b>No data yet</b>');
  else if (mode === 'saved') parts.push('<b>Your last check</b>, while new readings load');
  else parts.push('Starting up…');
  if (snap && (snap.usgs || snap.nws)) parts.push('checked ' + ago(Math.max(snap.usgs ? snap.usgs.fetchedAt : 0, snap.nws ? snap.nws.fetchedAt : 0)));
  el.innerHTML = parts.join(' · ') + (modeNote ? '<br>' + modeNote : '');
  const next = new Date(Date.now() + msToNext27(new Date()));
  $('cadence').textContent = 'New readings arrive about 25 minutes past each hour. Next automatic check: ' + fmtClock.format(next).replace(/ M[SD]T$/, '') + '.';
  const b = $('refresh');
  b.disabled = busy;
  b.textContent = busy ? 'Fetching…' : 'Refresh';
}

function renderErrors() {
  const box = $('errs'); box.innerHTML = '';
  for (const [k, msg] of Object.entries(errors)) {
    if (!msg) continue;
    const d = document.createElement('div'); d.className = 'err';
    const b = document.createElement('b'); b.textContent = (k === 'usgs' ? 'USGS fetch failed: ' : k === 'nws' ? 'NWS fetch failed: ' : 'Problem: ');
    const fellBack = k === 'usgs' && snap && snap.usgs && snap.usgs.source === 'nws';
    d.append(b, document.createTextNode(msg + (fellBack ? '' : snap && snap[k] ? ' The ' + k.toUpperCase() + ' numbers shown are from the earlier fetch.' : ' Nothing from this source is shown.')));
    box.append(d);
  }
}

function refLines() {
  const n = snap && snap.nws; if (!n) return [];
  const out = [];
  for (const k of ['action', 'minor', 'moderate', 'major']) if (n.cats[k]) out.push({ ft: n.cats[k].stage, label: CAT_NAME[k], c: CAT_COLOR[k], note: n.cats[k].flow ? cfs(n.cats[k].flow) + ' cfs' : '' });
  for (const c of n.crests) out.push({ ft: c.stage, label: c.label, c: '--hist', hist: true, note: crestDate(c.t) + (c.flow ? ' · ' + cfs(c.flow) + ' cfs' : '') + (c.oldDatum ? ' · old gauge datum, not directly comparable' : '') + (c.prelim ? ' · preliminary' : '') });
  const f = n.forecast;
  if (f) out.push({ ft: f.peak.stage, label: 'NWS forecast peak', c: '--fc', dash: true, note: fmtTime.format(f.peak.t) + (f.peak.flow ? ' · ' + cfs(f.peak.flow) + ' cfs' : '') + ' · issued ' + fmtClock.format(f.issued) + ' ' + fmtDay.format(f.issued) });
  return out.sort((a, b) => b.ft - a.ft);
}

function renderLegend() {
  const ul = $('legend'); ul.innerHTML = '';
  for (const r of refLines()) {
    const li = document.createElement('li'); li.style.setProperty('--c', 'var(' + r.c + ')');
    const sw = document.createElement('span'); sw.className = 'sw' + (r.dash ? ' dash' : '');
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = r.label;
    const note = document.createElement('span'); note.className = 'note'; note.textContent = r.note; nm.append(note);
    const ft = document.createElement('span'); ft.className = 'ft'; ft.textContent = ft2(r.ft) + ' ft';
    li.append(sw, nm, ft); ul.append(li);
  }
  $('footNote').textContent = snap && snap.nws && snap.nws.crests.some(c => c.oldDatum)
    ? 'NWS marks the 1911 crest as measured on an older gauge datum, so it is not a like-for-like comparison with today’s stage.' : '';
}

// ---------- sparkline ----------
function renderSpark() {
  const svg = $('spark'); const NS = 'http://www.w3.org/2000/svg';
  svg.innerHTML = '';
  const u = snap && snap.usgs; if (!u) { const t = document.createElementNS(NS, 'text'); t.setAttribute('x', 450); t.setAttribute('y', 110); t.setAttribute('text-anchor', 'middle'); t.setAttribute('fill', 'var(--muted)'); t.textContent = 'No USGS readings to chart'; svg.append(t); return; }
  const W = 900, H = 220, pl = 44, pr = 14, pt = 12, pb = 28;
  const obs = u.series;
  const fc = snap.nws && snap.nws.forecast ? snap.nws.forecast.points.filter(p => p[0] > obs[obs.length - 1][0] - 6 * 36e5) : [];
  const t0 = obs[0][0], t1 = Math.max(obs[obs.length - 1][0], fc.length ? fc[fc.length - 1][0] : 0);
  const vals = obs.map(p => p[1]).concat(fc.map(p => p[1]));
  const cats = snap.nws ? snap.nws.cats : {};
  // normal-for-the-date band: one block per Denver calendar day
  const bands = [];
  for (let t = t0; t <= t1; t += 36e5) {
    const k = mdKey(t), cur = bands[bands.length - 1];
    if (cur && cur.k === k) { cur.b = Math.min(t + 36e5, t1); continue; }
    const b = bandFor(t); if (b) bands.push({ k, a: t, b: Math.min(t + 36e5, t1), band: b });
  }
  if (bands.length) vals.push(...bands.map(d => d.band.lo));
  let lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals, cats.action ? cats.action.stage : 0) + 0.5);
  const x = t => pl + (t - t0) / (t1 - t0) * (W - pl - pr);
  const y = v => pt + (hi - v) / (hi - lo) * (H - pt - pb);
  const el = (tag, a) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
  // grid + y labels
  const step = hi - lo > 8 ? 2 : 1;
  for (let v = Math.ceil(lo); v <= hi; v += step) {
    el('line', { x1: pl, x2: W - pr, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 });
    el('text', { x: pl - 8, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = v;
  }
  for (const d of bands) {
    el('rect', { x: x(d.a), y: y(d.band.hi), width: Math.max(0, x(d.b) - x(d.a)), height: Math.max(1, y(d.band.lo) - y(d.band.hi)), fill: 'var(--ok)', opacity: .22 });
    if (d.band.mid != null) el('line', { x1: x(d.a), x2: x(d.b), y1: y(d.band.mid), y2: y(d.band.mid), stroke: 'var(--ok)', 'stroke-width': 1, opacity: .8 });
  }
  if (bands.length) {
    const b0 = bands[0];
    el('text', { x: pl + 6, y: y(b0.band.hi) - 5, 'font-size': 11.5, fill: 'var(--ok)', 'font-family': 'var(--mono)' }).textContent = 'Normal for the date';
    const s = b0.band.s;
    $('bandCap').textContent = 'Green band: the middle half of daily flows recorded on each date (' + s.n + ' years of USGS records), shown in feet using the current USGS rating curve. The line inside it is the median.';
  } else $('bandCap').textContent = '';
  // flood lines in range
  let lastLabelY = Infinity;   // labels go top-down from 'major'; keep at least 14 px between them
  for (const k of ['major', 'moderate', 'minor', 'action']) if (cats[k] && cats[k].stage <= hi && cats[k].stage >= lo) {
    el('line', { x1: pl, x2: W - pr, y1: y(cats[k].stage), y2: y(cats[k].stage), stroke: 'var(' + CAT_COLOR[k] + ')', 'stroke-width': 1.5, 'stroke-dasharray': '2 4' });
    const ly = lastLabelY === Infinity ? y(cats[k].stage) - 5 : Math.max(y(cats[k].stage) - 5, lastLabelY + 14);
    lastLabelY = ly;
    el('text', { x: pl + 6, y: ly, 'font-size': 11.5, fill: 'var(' + CAT_COLOR[k] + ')', 'font-family': 'var(--mono)' }).textContent = CAT_NAME[k] + ' ' + cats[k].stage;
  }
  // day ticks (midnight Denver); dates, and every other day when the span is long
  const seen = new Set(), hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric', hourCycle: 'h23' });
  const mdFmt = new Intl.DateTimeFormat('en-US', { timeZone: DEN, month: 'short', day: 'numeric' });
  const every = (t1 - t0) / 864e5 > 10 ? 2 : 1; let nDay = 0;
  for (let t = t0; t <= t1; t += 36e5) {
    const d = fmtDay.format(t);
    if (hourFmt.format(t) === '00' && !seen.has(d)) {
      seen.add(d);
      el('line', { x1: x(t), x2: x(t), y1: pt, y2: H - pb, stroke: 'var(--line)', 'stroke-width': 1 });
      if (nDay++ % every === 0 && x(t) + 46 < W - pr) el('text', { x: x(t) + 4, y: H - 9, 'font-size': 12, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = mdFmt.format(t);
    }
  }
  // area + line, broken wherever readings are missing for more than 45 minutes (e.g. USGS "Eqp" outages)
  const segs = [];
  obs.forEach((p, i) => { if (!i || p[0] - obs[i - 1][0] > 45 * 60e3) segs.push([]); segs[segs.length - 1].push(p); });
  for (const sg of segs) {
    const d = sg.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
    el('path', { d: d + ` L${x(sg[sg.length - 1][0]).toFixed(1)} ${H - pb} L${x(sg[0][0]).toFixed(1)} ${H - pb} Z`, fill: 'var(--water)', opacity: .18 });
    el('path', { d, fill: 'none', stroke: 'var(--water)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
  }
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1][segs[i - 1].length - 1], b2 = segs[i][0];
    if (b2[0] - a[0] < 2 * 36e5) continue;
    const mx = (x(a[0]) + x(b2[0])) / 2;
    el('text', { x: mx, y: H - pb - 6, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = 'no data ' + Math.round((b2[0] - a[0] - 15 * 60e3) / 36e5 * 2) / 2 + ' h';   // span of the missing 15-minute readings
  }
  if (fc.length) {
    const last = obs[obs.length - 1];
    const fpath = 'M' + x(last[0]).toFixed(1) + ' ' + y(last[1]).toFixed(1) + ' ' + fc.filter(p => p[0] > last[0]).map(p => 'L' + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
    el('path', { d: fpath, fill: 'none', stroke: 'var(--fc)', 'stroke-width': 2, 'stroke-dasharray': '6 5' });
    const pk = snap.nws.forecast.peak;
    if (pk.t > last[0]) {
      el('circle', { cx: x(pk.t), cy: y(pk.stage), r: 4.5, fill: 'var(--fc)' });
      const tx = el('text', { x: x(pk.t), y: y(pk.stage) - 10, 'text-anchor': x(pk.t) > W - 120 ? 'end' : 'middle', 'font-size': 12.5, 'font-weight': 600, fill: 'var(--fc)', 'font-family': 'var(--body)' });
      tx.textContent = 'Forecast ' + ft2(pk.stage) + ' ft';
    }
    el('text', { x: x(last[0]) + 6, y: H - pb - 6, 'font-size': 11.5, fill: 'var(--fc)', 'font-family': 'var(--mono)' }).textContent = 'NWS forecast →';
  }
  const pkObs = obs.reduce((m, p) => (p[1] > m[1] ? p : m), obs[0]);
  if (pkObs[1] >= (cats.action ? cats.action.stage : Infinity) && pkObs !== obs[obs.length - 1]) {
    el('circle', { cx: x(pkObs[0]), cy: y(pkObs[1]), r: 4, fill: 'var(--water)' });
    el('text', { x: x(pkObs[0]), y: y(pkObs[1]) - 9, 'text-anchor': x(pkObs[0]) < pl + 70 ? 'start' : 'middle', 'font-size': 12, 'font-weight': 600, fill: 'var(--fg)', 'font-family': 'var(--body)' }).textContent = 'Peak ' + ft2(pkObs[1]) + ' ft · ' + mdFmt.format(pkObs[0]);
  }
  const L = obs[obs.length - 1];
  el('circle', { cx: x(L[0]), cy: y(L[1]), r: 5, fill: 'var(--water)', stroke: 'var(--panel)', 'stroke-width': 2 });
}

// ---------- river canvas ----------
const cv = $('river'), ctx = cv.getContext('2d');
const MIN_FT = 3; let MAX_FT = 18.5;   // grows to fit a forecast or reading above 18.5 ft
let shownFt = null, targetFt = null, flowNow = 800;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
function setRiverTarget() {
  const hi = Math.max(snap && snap.nws && snap.nws.forecast ? snap.nws.forecast.peak.stage : 0, snap && snap.usgs ? snap.usgs.last.stage : 0);
  MAX_FT = Math.max(18.5, Math.ceil(hi + 1));
  if (snap && snap.usgs) { targetFt = snap.usgs.last.stage; flowNow = snap.usgs.last.flow || 800; if (shownFt == null) shownFt = MIN_FT + 0.5; }
  if (reduce.matches) shownFt = targetFt;
  drawRiver(performance.now());
}
const tok = {}; function readTokens() { const cs = getComputedStyle(document.documentElement); for (const k of ['sky1','sky2','ridge','ridge2','town','bank','water','water2','foam','fg','muted','act','minor','mod','major','hist','fc','panel']) tok[k] = cs.getPropertyValue('--' + k).trim(); }
readTokens();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readTokens);
new MutationObserver(readTokens).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// fixed pseudo-random skyline so it doesn't jitter between frames
function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
const r1 = rng(7); const RIDGE = Array.from({ length: 40 }, () => r1());
const r2 = rng(42); const TOWN = Array.from({ length: 26 }, () => ({ w: 0.018 + r2() * 0.03, h: 0.04 + r2() * 0.07, roof: r2() > .5, gap: r2() * 0.012 }));
const r3 = rng(99); const DRIFT = Array.from({ length: 70 }, () => ({ x: r3(), d: r3(), l: 0.02 + r3() * 0.05 }));

function drawRiver(now) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const t = now / 1000;
  const narrow = W < 560;
  const padL = narrow ? 40 : 52, padR = narrow ? 8 : 12, labelW = narrow ? 128 : 210;
  const top = 18, bottom = H - 14;
  const yFt = f => top + (MAX_FT - f) / (MAX_FT - MIN_FT) * (bottom - top);
  // sky
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, tok.sky1); g.addColorStop(1, tok.sky2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // far ridge (San Juans)
  const ridgeBase = yFt(15.5);
  ctx.fillStyle = tok.ridge2; ctx.beginPath(); ctx.moveTo(0, H);
  RIDGE.forEach((v, i) => ctx.lineTo(i / (RIDGE.length - 1) * W, ridgeBase - 30 - v * (H * .16) - Math.sin(i * .7) * 14));
  ctx.lineTo(W, H); ctx.fill();
  ctx.fillStyle = tok.ridge; ctx.beginPath(); ctx.moveTo(0, H);
  RIDGE.forEach((v, i) => ctx.lineTo(i / (RIDGE.length - 1) * W, ridgeBase + 10 - (1 - v) * (H * .08) - Math.cos(i * 1.3) * 8));
  ctx.lineTo(W, H); ctx.fill();
  // town on the bank, with hot-spring steam
  const bankTop = yFt(16.3);
  ctx.fillStyle = tok.town;
  let x = padL + 6; let i = 0;
  while (x < W - labelW - 10 && i < TOWN.length) {
    const b = TOWN[i++], bw = b.w * W, bh = b.h * H;
    ctx.fillRect(x, bankTop - bh, bw, bh + 2);
    if (b.roof) { ctx.beginPath(); ctx.moveTo(x - 2, bankTop - bh); ctx.lineTo(x + bw / 2, bankTop - bh - bw * .35); ctx.lineTo(x + bw + 2, bankTop - bh); ctx.fill(); }
    x += bw + b.gap * W;
  }
  ctx.fillStyle = tok.bank; ctx.fillRect(0, bankTop, W, H - bankTop);
  // steam wisps
  if (!reduce.matches) for (let k = 0; k < 3; k++) {
    const sx = padL + 30 + k * Math.min(70, W * .08), ph = (t * .35 + k * .33) % 1;
    ctx.globalAlpha = (1 - ph) * .35; ctx.fillStyle = tok.foam;
    ctx.beginPath(); ctx.ellipse(sx + Math.sin(t + k) * 6, bankTop - 6 - ph * 50, 6 + ph * 14, 4 + ph * 8, 0, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  }
  // channel: cut the bank with a slightly darker river trench
  ctx.fillStyle = tok.sky2; ctx.globalAlpha = .55; ctx.fillRect(padL, bankTop + 4, W - padL - padR, bottom - bankTop - 4); ctx.globalAlpha = 1;
  // water
  if (shownFt != null && targetFt != null) {
    shownFt += (targetFt - shownFt) * (reduce.matches ? 1 : 0.035);
    if (Math.abs(targetFt - shownFt) < 0.002) shownFt = targetFt;
    const wy = yFt(shownFt);
    const speed = 0.4 + Math.min(flowNow, 10000) / 2500;
    const wg = ctx.createLinearGradient(0, wy, 0, bottom); wg.addColorStop(0, tok.water); wg.addColorStop(1, tok.water2);
    ctx.fillStyle = wg; ctx.beginPath(); ctx.moveTo(padL, bottom);
    for (let px = padL; px <= W - padR; px += 6) {
      const amp = reduce.matches ? 0 : 2.2 + Math.min(flowNow, 9000) / 2500;
      ctx.lineTo(px, wy + Math.sin(px * .035 - t * speed * 2.2) * amp + Math.sin(px * .011 - t * speed) * amp * .6);
    }
    ctx.lineTo(W - padR, bottom); ctx.closePath(); ctx.fill();
    // drifting streaks show the current
    ctx.strokeStyle = tok.foam; ctx.lineWidth = 1.4;
    for (const d of DRIFT) {
      const yy = wy + 8 + d.d * (bottom - wy - 12); if (yy > bottom - 4) continue;
      const span = W - padL - padR;
      const xx = padL + ((d.x + (reduce.matches ? 0 : t * speed * .05 * (0.6 + (1 - d.d)))) % 1) * span;
      ctx.globalAlpha = .25 * (1 - d.d * .7);
      ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(Math.min(xx + d.l * span, W - padR), yy); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // current level tag
    ctx.fillStyle = tok.fg; ctx.font = `600 ${narrow ? 13 : 14}px "IBM Plex Sans", system-ui, sans-serif`; ctx.textBaseline = 'bottom';
    ctx.fillText('Now ' + targetFt.toFixed(2) + ' ft', padL + 10, wy - 8);
  }
  // staff gauge
  ctx.fillStyle = tok.panel; ctx.globalAlpha = .85; ctx.fillRect(0, top - 8, padL - 6, bottom - top + 16); ctx.globalAlpha = 1;
  ctx.strokeStyle = tok.fg; ctx.fillStyle = tok.fg; ctx.lineWidth = 1; ctx.font = `500 11px "IBM Plex Mono", ui-monospace, monospace`; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  for (let f = Math.ceil(MIN_FT); f <= MAX_FT; f++) {
    const yy = yFt(f), major = f % 2 === 0;
    ctx.beginPath(); ctx.moveTo(padL - 6 - (major ? 10 : 5), yy); ctx.lineTo(padL - 6, yy); ctx.stroke();
    if (major) ctx.fillText(f, padL - 19, yy);
  }
  ctx.textAlign = 'left';
  // reference lines with de-overlapped labels
  const refs = refLines().filter(r => r.ft >= MIN_FT && r.ft <= MAX_FT);
  const gap = narrow ? 14 : 16;
  const placed = refs.map(r => ({ r, y: yFt(r.ft), ly: yFt(r.ft) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < placed.length; k++) if (placed[k].ly - placed[k - 1].ly < gap) placed[k].ly = placed[k - 1].ly + gap;
  const over = placed.length ? placed[placed.length - 1].ly - (bottom - 6) : 0;
  if (over > 0) placed.forEach(p => p.ly -= over);
  const lx = W - padR - labelW;
  ctx.font = `500 ${narrow ? 11 : 12}px "IBM Plex Sans", system-ui, sans-serif`;
  for (const p of placed) {
    const col = tok[p.r.c.slice(2)];
    ctx.strokeStyle = col; ctx.lineWidth = p.r.hist ? 1.5 : 2; ctx.setLineDash(p.r.dash ? [7, 6] : p.r.hist ? [1.5, 3.5] : []);
    ctx.beginPath(); ctx.moveTo(padL, p.y); ctx.lineTo(lx - 8, p.y); ctx.lineTo(lx - 2, p.ly); ctx.stroke(); ctx.setLineDash([]);
    const txt = (narrow ? shortLabel(p.r.label) : p.r.label) + ' ' + p.r.ft.toFixed(narrow ? 1 : 2);
    const tw = ctx.measureText(txt).width;
    ctx.fillStyle = tok.panel; ctx.globalAlpha = .82; ctx.fillRect(lx, p.ly - 8, tw + 8, 16); ctx.globalAlpha = 1;
    ctx.fillStyle = col; ctx.textBaseline = 'middle'; ctx.fillText(txt, lx + 4, p.ly);
  }
  if (!snap || !snap.usgs) {
    ctx.fillStyle = tok.fg; ctx.font = '600 15px "IBM Plex Sans", system-ui'; ctx.textAlign = 'center';
    ctx.fillText(mode === 'boot' ? 'Loading gauge…' : 'No gauge reading to draw', W / 2, H / 2); ctx.textAlign = 'left';
  }
}
function shortLabel(s) { return s.replace(' flood', '').replace(' stage', '').replace('NWS forecast peak', 'Forecast').replace(' crest', '').replace('Oct 23 2026', 'Oct 23 ’26').replace('Oct 2025', 'Oct ’25'); }
function loop(now) { drawRiver(now); if (!reduce.matches) requestAnimationFrame(loop); }
if (onPage('river')) { requestAnimationFrame(loop); addEventListener('resize', () => drawRiver(performance.now())); }

// ---------- data: fetched straight from USGS and NWS (both allow browser requests from any site) ----------
const NWS_OBS = 'https://api.water.noaa.gov/nwps/v1/gauges/PSPC2/stageflow/observed';
async function getText(url) {
  let r;
  try { r = await fetch(url, { cache: 'no-store' }); }
  catch (e) { throw new Error('couldn’t reach ' + new URL(url).host + ' (network error)'); }
  if (!r.ok) throw new Error(new URL(url).host + ' answered HTTP ' + r.status + (r.status === 503 ? ' (service temporarily unavailable)' : ''));
  return r.text();
}
// Readings from NWS's copy of the same gauge, used only when USGS is down.
function parseNwsObserved(j, days) {
  const mult = (j.secondaryUnits || '').toLowerCase() === 'kcfs' ? 1000 : 1;
  const pts = (j.data || []).filter(d => d.primary > -999).map(d => [Date.parse(d.validTime), d.primary, d.secondary > -999 ? Math.round(d.secondary * mult) : null]);
  if (!pts.length) throw new Error('NWS returned no readings');
  pts.sort((a, b) => a[0] - b[0]);
  const last = pts[pts.length - 1], from = last[0] - days * 864e5;
  const series = pts.filter(p => p[0] >= from);
  return { series, last: { t: last[0], stage: last[1], flow: last[2], qual: '' }, source: 'nws' };
}

// Only the River page's chart needs 14 days of 15-minute readings; every other page needs the latest few, so it asks USGS
// for 2 days (a much smaller, faster reply).
const USGS_URL = onPage('spark') ? SRC.usgs : SRC.usgs.replace('period=P14D', 'period=P2D');
// The last check is saved on this device and shown the moment a page opens, then replaced when fresh readings arrive.
const SNAP_KEY = 'prs-snap-' + (onPage('spark') ? '14d' : '2d');
function saveSnap(x) { try { localStorage.setItem(SNAP_KEY, JSON.stringify(x)); } catch (e) { /* storage full or blocked: fine */ } }
function loadSnap() {
  try {
    const x = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null');
    const at = x && Math.max(x.usgs ? x.usgs.fetchedAt : 0, x.nws ? x.nws.fetchedAt : 0);
    return at && Date.now() - at < 6 * 36e5 ? x : null;   // older than 6 hours isn't worth showing
  } catch (e) { return null; }
}

async function liveRefresh(manual) {
  if (busy) return;
  const before = snap && snap.usgs ? snap.usgs.last.t : null;
  busy = true; renderMode(); if (manual) feedback('Fetching from USGS and NWS…');
  const next = Object.assign({}, snap || {});
  const errs = {};
  // start all three requests at once; they don't depend on each other
  const pUsgs = getText(USGS_URL), pGauge = getText(SRC.gauge), pFc = getText(SRC.fcst);
  for (const p of [pUsgs, pGauge, pFc]) p.catch(() => {});   // handled below; avoids "unhandled rejection" noise
  try {
    next.usgs = Object.assign({ fetchedAt: Date.now(), source: 'usgs' }, parseUsgsRdb(await pUsgs));
  } catch (e) {
    try {
      const obs = parseNwsObserved(JSON.parse(await getText(NWS_OBS)), 14);
      next.usgs = Object.assign({ fetchedAt: Date.now() }, obs);
      errs.usgs = (e.message || String(e)) + '. Showing NWS’s copy of the same gauge instead.';
    } catch (e2) { errs.usgs = (e.message || String(e)) + '; the NWS backup failed too (' + (e2.message || e2) + ').'; }
  }
  try {
    let gauge; try { gauge = JSON.parse(await pGauge); } catch (e) { throw new Error(e.message && e.message.includes('HTTP') ? e.message : 'NWS gauge reply wasn’t usable'); }
    if (gauge.code && gauge.message) throw new Error('NWS said: ' + gauge.message);
    let fc = null, fErr = null;
    try { fc = JSON.parse(await pFc); if (fc.code && fc.message) { fErr = fc.message; fc = null; } }
    catch (e) { fErr = e.message || String(e); }
    next.nws = Object.assign({ fetchedAt: Date.now() }, parseNws(gauge, fc));
    if (fErr) errs.forecast = 'NWS forecast unavailable: ' + fErr;
  } catch (e) { errs.nws = e.message || String(e); }
  busy = false;
  errors = errs;
  if (next.usgs || next.nws) { snap = next; mode = 'live'; saveSnap(next); } else if (mode !== 'saved') mode = 'none';
  render();
  const got = next.usgs;
  if (!got) feedback('Couldn’t get readings right now; see the red notes below. Press Refresh to try again.');
  else if (got.last.t === before) feedback('Checked ' + fmtClock.format(Date.now()) + ': no new reading yet. New readings arrive about once an hour.');
  else feedback('Updated ' + fmtClock.format(Date.now()) + ': newest reading is from ' + fmtClock.format(got.last.t) + (got.source === 'nws' ? ' (from NWS; USGS is down).' : '.'));
}


// ---------- flood map ----------
const FM = (() => {
  const cv = $('fmap'), ctx = cv.getContext('2d');
  const range = $('fmRange'), out = $('fmOut'), chipsEl = $('fmChips'), statsEl = $('fmStats'), msgEl = $('fmMsg');
  let L = null, S = null, Wd = 0, Ht = 0, res = 2;
  let fidx = null;        // Uint8 per cell: 0 dry, 1..N first-wet stage index + 1 (N = number of stages), 255 outside
  let shade = null;       // Uint8 per cell
  let order = null, start = null;   // wet cells sorted by first-wet index; start[k] = first position of index k
  let off = null, offCtx = null, img = null;
  let k = 23, kDrawn = -1, chosen = 'now', userMoved = false, ready = false, failed = false;
  let view = { s: 0.3, tx: 0, ty: 0 };
  let probe = null;       // {x,y (grid px), lo, hi, wM, k}
  const RAMP = [];        // depth step (0.1 ft) -> [r,g,b]
  for (let d = 0; d <= 60; d++) { const t = d / 60; RAMP.push([159 + (31 - 159) * t, 211 + (95 - 211) * t, 234 + (153 - 234) * t]); }

  const ft = v => v.toFixed(1);
  const stageAt = i => S[i];
  const idxOf = st => { let b = 0; for (let i = 1; i < S.length; i++) if (Math.abs(S[i] - st) < Math.abs(S[b] - st)) b = i; return b; };   // nearest level: 0.1 ft steps to 18.5, then 0.5 ft

  async function decodeGray(url) {
    const r = await fetch(url); if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, bmp.width, bmp.height).data, g = new Uint8Array(bmp.width * bmp.height);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j];
    return { g, w: bmp.width, h: bmp.height };
  }

  // Phones (iPhone Safari especially) can't hold a canvas this big; test before using the full 2 m map.
  function canHold(w, h) {
    try {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); if (!x) return false;
      x.fillStyle = '#fff'; x.fillRect(w - 1, h - 1, 1, 1);
      const ok = x.getImageData(w - 1, h - 1, 1, 1).data[3] === 255;
      c.width = c.height = 0; return ok;
    } catch (e) { return false; }
  }
  let light = false;
  async function layers(lj, lite) {   // decode one version of the map (full or the lighter 6 m one) and check its size
    const alt = lj.meta.alt;
    const want = lite ? { res: alt.res, w: alt.w, h: alt.h, water: alt.water, shade: alt.shade } : { res: lj.meta.res, w: lj.meta.w, h: lj.meta.h, water: 'map/water.png', shade: 'map/shade.jpg' };
    const [wa, sh] = await Promise.all([decodeGray(want.water), decodeGray(want.shade)]);
    if (wa.w !== want.w || wa.h !== want.h || sh.w !== wa.w || sh.h !== wa.h)
      throw new Error('map layers have mismatched sizes: got ' + wa.w + '×' + wa.h + ' and ' + sh.w + '×' + sh.h + ', expected ' + want.w + '×' + want.h);
    return { want, wa, sh };
  }
  async function load() {
    try {
      const lj = await fetch('map/layers.json').then(r => { if (!r.ok) throw new Error('layers HTTP ' + r.status); return r.json(); });
      const alt = lj.meta.alt;
      light = !!alt && !canHold(lj.meta.w, lj.meta.h);
      let got;
      try { got = await layers(lj, light); }
      catch (e) {
        // Some phones say they can hold the full map, then shrink the big image while decoding it. Fall back to the lighter map.
        if (light || !alt) throw e;
        light = true; got = await layers(lj, true);
      }
      const { want, wa, sh } = got;
      L = lj; S = L.meta.stages; res = want.res; Wd = wa.w; Ht = wa.h;
      fidx = wa.g; shade = sh.g;
      // counting sort of wet cells by first-wet index
      const cnt = new Uint32Array(S.length + 1);
      for (let i = 0; i < fidx.length; i++) { const v = fidx[i]; if (v >= 1 && v <= S.length) cnt[v - 1]++; }
      start = new Uint32Array(S.length + 1); for (let i = 0; i < S.length; i++) start[i + 1] = start[i] + cnt[i];
      order = new Uint32Array(start[S.length]); const pos = start.slice(0, S.length);
      for (let i = 0; i < fidx.length; i++) { const v = fidx[i]; if (v >= 1 && v <= S.length) order[pos[v - 1]++] = i; }
      off = document.createElement('canvas'); off.width = Wd; off.height = Ht; offCtx = off.getContext('2d');
      img = offCtx.createImageData(Wd, Ht); const d = img.data;
      for (let i = 0, j = 0; i < shade.length; i++, j += 4) {
        const v = fidx[i] === 255 ? 0 : shade[i];
        d[j] = v * 0.93 + 8; d[j + 1] = v * 0.93 + 10; d[j + 2] = v * 0.9 + 12; d[j + 3] = fidx[i] === 255 ? 70 : 255;
      }
      window.__fm = { counts: Array.from(cnt), wetTotal: order.length, w: Wd, h: Ht, stages: S, light };
      ready = true; range.disabled = false; msgEl.textContent = 'Click the river to measure its width at the level shown.' + (light ? ' (Lighter 6 m map on this device.)' : '');
      buildChips(); fit('town'); onData(true);
    } catch (e) {
      failed = true; msgEl.textContent = 'The map layers didn’t load (' + (e.message || e) + '). The rest of the page still works.';
      statsEl.textContent = 'Map unavailable.';
    }
  }

  function paintWater() {
    if (!ready || k === kDrawn) return;
    const d = img.data;
    // restore cells that were wet before but are dry now
    if (kDrawn > k) for (let p = start[k + 1]; p < start[kDrawn + 1]; p++) {
      const i = order[p], j = i * 4, v = shade[i]; d[j] = v * 0.93 + 8; d[j + 1] = v * 0.93 + 10; d[j + 2] = v * 0.9 + 12;
    }
    const end = start[k + 1], Sk = S[k];
    for (let p = 0; p < end; p++) {
      const i = order[p], j = i * 4, dep = Math.min(60, Math.round((Sk - S[fidx[i] - 1]) * 10)), c = RAMP[dep], v = shade[i] / 255;
      const lit = 0.72 + 0.28 * v;
      d[j] = c[0] * lit; d[j + 1] = c[1] * lit; d[j + 2] = c[2] * lit;
    }
    offCtx.putImageData(img, 0, 0); kDrawn = k;
  }

  function sizeCanvas() {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    return dpr;
  }
  function fit(which) {
    if (!ready) return;
    const w = cv.clientWidth, h = cv.clientHeight;
    let x0 = 0, y0 = 0, x1 = Wd, y1 = Ht;
    if (which === 'town') { const g = L.meta.places.find(p => p.n === 'USGS gauge'); const cx = (g.x + 500) / res, cy = (g.y - 240) / res, half = 1300 / res; x0 = cx - half; x1 = cx + half; y0 = cy - half * h / w; y1 = cy + half * h / w; }   // offsets in metres (500 m east, 240 m north of the gauge), so any map resolution frames the same spot
    else { y0 = -0.02 * Ht; y1 = 1.08 * Ht; }   // whole reach: a little room below so the end label clears the help text
    const s = Math.min(w / (x1 - x0), h / (y1 - y0));
    view = { s, tx: w / 2 - s * (x0 + x1) / 2, ty: h / 2 - s * (y0 + y1) / 2 }; draw();
  }

  function draw() {
    const dpr = sizeCanvas(); const w = cv.clientWidth, h = cv.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#1d2326'; ctx.fillRect(0, 0, w, h);
    if (!ready) return;
    paintWater();
    const { s, tx, ty } = view;
    ctx.save(); ctx.translate(tx, ty); ctx.scale(s, s);
    ctx.imageSmoothingEnabled = s < 1.5; ctx.drawImage(off, 0, 0);
    const lw = 1 / s, mpp = 1 / res;   // layers are in metres; grid px = metres / res
    ctx.scale(mpp, mpp);
    // roads
    if (s > 0.18) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.4 * lw * res; ctx.lineJoin = 'round';
      ctx.beginPath(); for (const r of L.roads) { r.p.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); } ctx.stroke();
    }
    // buildings
    const st = stageAt(k);
    ctx.lineWidth = Math.max(1, 1.2 * lw * res);
    for (const b of L.buildings) {
      ctx.beginPath(); b.p.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath();
      if (b.f != null && b.f <= st) { ctx.fillStyle = '#e0533d'; ctx.fill(); ctx.strokeStyle = '#7d1d12'; ctx.stroke(); }
      else { ctx.strokeStyle = '#26303a'; ctx.stroke(); }
    }
    // probe line
    if (probe) {
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3 * lw * res; ctx.beginPath();
      ctx.moveTo(probe.ax, probe.ay); ctx.lineTo(probe.bx, probe.by); ctx.stroke();
      for (const [x, y] of [[probe.ax, probe.ay], [probe.bx, probe.by]]) { ctx.beginPath(); ctx.arc(x, y, 4 * lw * res, 0, 7); ctx.fillStyle = '#ffd23f'; ctx.fill(); }
    }
    ctx.restore();
    // place labels (screen space)
    ctx.font = '600 12.5px "IBM Plex Sans", system-ui, sans-serif'; ctx.textBaseline = 'middle';
    for (const p of L.meta.places) {
      const X = tx + s * p.x / res, Y = ty + s * p.y / res; if (X < -50 || Y < -20 || X > w + 50 || Y > h + 20) continue;
      ctx.beginPath(); ctx.arc(X, Y, 4.5, 0, 7); ctx.fillStyle = '#ffd23f'; ctx.fill(); ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.stroke();
      const tw = ctx.measureText(p.n).width; ctx.fillStyle = 'rgba(17,22,24,.78)'; ctx.fillRect(X + 8, Y - 10, tw + 10, 20);
      ctx.fillStyle = '#fff'; ctx.fillText(p.n, X + 13, Y);
    }
    // scale bar
    const target = 120 / s * res; const nice = [50, 100, 200, 250, 500, 1000, 2000].find(v => v >= target) || 2000;
    const px = nice / res * s; ctx.fillStyle = 'rgba(17,22,24,.78)'; ctx.fillRect(10, 10, px + 20, 30);
    ctx.fillStyle = '#fff'; ctx.fillRect(20, 30, px, 3); ctx.font = '500 11.5px "IBM Plex Mono", monospace';
    ctx.fillText(nice >= 1000 ? (nice / 1000) + ' km' : nice + ' m (' + Math.round(nice / 0.3048) + ' ft)', 20, 20);
  }

  // width across the river through a transect point, from the 2 m grid (same rule as river_width.py)
  function widthAt(t, kk) {
    const n = Math.round(500 / res), half = n;
    const cx = t.x / res, cy = t.y / res, nx = t.nx, ny = t.ny;
    const wet = new Array(2 * n + 1);
    for (let i = -n; i <= n; i++) {
      const c = Math.floor(cx + nx * i), r = Math.floor(cy + ny * i);
      const v = (r >= 0 && r < Ht && c >= 0 && c < Wd) ? fidx[r * Wd + c] : 0;
      wet[i + n] = v >= 1 && v <= S.length && v - 1 <= kk;
    }
    let mid = half;
    if (!wet[mid]) { let best = -1; for (let j = Math.max(mid - 8, 0); j <= mid + 8; j++) if (wet[j] && (best < 0 || Math.abs(j - mid) < Math.abs(best - mid))) best = j; if (best < 0) return null; mid = best; }
    let lo = mid, hi = mid; while (lo - 1 >= 0 && wet[lo - 1]) lo--; while (hi + 1 < wet.length && wet[hi + 1]) hi++;
    return { wM: (hi - lo + 1) * res, a: lo - n, b: hi - n };
  }

  function setProbe(t) {
    const r = widthAt(t, k);
    if (!r) { probe = null; msgEl.textContent = 'No water there at ' + ft(stageAt(k)) + ' ft.'; draw(); return; }
    probe = { t, ax: t.x + t.nx * r.a * res, ay: t.y + t.ny * r.a * res, bx: t.x + t.nx * (r.b + 1) * res, by: t.y + t.ny * (r.b + 1) * res };
    const mi = (t.s / 1609.34).toFixed(1), wM = Math.abs(t.w[k]);   // the model's own 2 m width; the drawn line is recomputed here
    msgEl.textContent = 'Width here at ' + ft(stageAt(k)) + ' ft: ' + Math.round(wM / 0.3048) + ' ft (' + Math.round(wM) + ' m) · ' + mi + ' river miles below San Juan River Village';
    draw();
  }

  function setK(newK, why, wanted) {
    k = newK; range.value = stageAt(k).toFixed(1); out.textContent = ft(stageAt(k)) + ' ft';
    // the model has 0.1 ft steps up to 18.5 ft and 0.5 ft steps above; say so when a level gets rounded
    const snapEl = $('fmSnap');
    snapEl.textContent = wanted != null && Math.abs(wanted - stageAt(k)) >= 0.05 ? 'Showing ' + ft(stageAt(k)) + ' ft, the nearest computed level to ' + wanted.toFixed(2) + ' ft' : '';
    if (why !== 'chip') chosen = null;
    renderStats(); markChips(); if (probe) setProbe(probe.t); else draw();
  }

  function renderStats() {
    if (!ready) return;
    const st = stageAt(k), n = L.buildings.filter(b => b.f != null && b.f <= st).length;
    const g = L.meta.places.find(p => p.n === 'USGS gauge');
    const t = L.transects.reduce((m, t) => Math.hypot(t.x - g.x, t.y - g.y) < Math.hypot(m.x - g.x, m.y - g.y) ? t : m);
    const w = Math.abs(t.w[k]);
    const wet = start[k + 1] * res * res / 4046.86;
    statsEl.innerHTML = '';
    const add = (label, val) => { const sp = document.createElement('span'); sp.append(label + ' '); const b = document.createElement('b'); b.textContent = val; sp.append(b); statsEl.append(sp); };
    add('Buildings with water at their walls:', n + ' of ' + L.buildings.length);
    add('Width at the gauge:', Math.round(w / 0.3048) + ' ft');
    add('Area under water:', Math.round(wet) + ' acres');
    const live = liveStage();
    if (live != null && live < S[0]) add('Now:', live.toFixed(2) + ' ft (below the map’s 4 ft floor, shown at 4 ft)');
    if (st > L.meta.record_ft) { const sp = document.createElement('span'); sp.className = 'fm-whatif'; sp.textContent = 'What-if: higher than any recorded flood here (1911 was about ' + L.meta.record_ft + ' ft).'; statsEl.append(sp); }
    if (L.meta.edge_stage != null && st >= L.meta.edge_stage) { const sp = document.createElement('span'); sp.className = 'fm-whatif'; sp.textContent = 'Water reaches the edge of the mapped strip at this level, so it would spread further than shown.'; statsEl.append(sp); }
  }

  function liveStage() { return snap && snap.usgs ? snap.usgs.last.stage : null; }
  function chipDefs() {
    const n = snap && snap.nws, defs = [];
    const live = liveStage();
    defs.push({ id: 'now', label: live != null ? 'Now ' + live.toFixed(2) : 'Now', st: live, c: '--water' });
    if (n) {
      if (n.forecast) defs.push({ id: 'fc', label: 'Forecast peak ' + n.forecast.peak.stage.toFixed(2), st: n.forecast.peak.stage, c: '--fc' });
      for (const key of ['action', 'minor', 'moderate', 'major']) if (n.cats[key]) defs.push({ id: key, label: CAT_NAME[key] + ' ' + n.cats[key].stage, st: n.cats[key].stage, c: CAT_COLOR[key] });
      for (const c of n.crests) defs.push({ id: 'cr' + c.stage, label: c.label + ' ' + c.stage, st: c.stage, c: '--hist' });
    }
    for (const w of [20, 25, 30]) defs.push({ id: 'w' + w, label: 'What if ' + w + ' ft', st: w, c: '--major' });
    return defs;
  }
  function buildChips() {
    chipsEl.innerHTML = '';
    for (const d of chipDefs()) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = d.label; b.dataset.id = d.id;
      b.style.setProperty('--c', 'var(' + d.c + ')'); b.disabled = d.st == null;
      b.addEventListener('click', () => { chosen = d.id; userMoved = d.id !== 'now'; setK(idxOf(d.st), 'chip', d.st); });
      chipsEl.append(b);
    }
    markChips();
  }
  function markChips() { for (const b of chipsEl.children) b.setAttribute('aria-pressed', String(b.dataset.id === chosen)); }

  function onData(first) {
    if (!ready) return;
    buildChips();
    const live = liveStage();
    const pk = snap && snap.nws && snap.nws.forecast ? snap.nws.forecast.peak.stage : null;
    if (!userMoved && live != null) { chosen = 'now'; setK(idxOf(live), 'chip', live); }
    else if (chosen === 'fc' && pk != null) setK(idxOf(pk), 'chip', pk);   // follow a new NWS forecast
    else if (first) setK(k, 'init');
    else renderStats();
  }

  // interaction
  let drag = null;
  cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', e => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; cv.classList.add('drag'); }
    if (drag.moved) { view.tx = drag.tx + dx; view.ty = drag.ty + dy; requestAnimationFrame(draw); }
  });
  cv.addEventListener('pointerup', e => {
    cv.classList.remove('drag'); const d = drag; drag = null; if (!d || d.moved || !ready) return;
    const rct = cv.getBoundingClientRect(), gx = (e.clientX - rct.left - view.tx) / view.s, gy = (e.clientY - rct.top - view.ty) / view.s;
    const mx = gx * res, my = gy * res;
    const t = L.transects.reduce((m, t) => Math.hypot(t.x - mx, t.y - my) < Math.hypot(m.x - mx, m.y - my) ? t : m);
    if (Math.hypot(t.x - mx, t.y - my) > 450) { probe = null; msgEl.textContent = 'Click closer to the river to measure it.'; draw(); return; }
    setProbe(t);
  });
  function zoomAt(f, cx, cy) { const s2 = Math.max(0.05, Math.min(8, view.s * f)); const r = s2 / view.s; view.tx = cx - (cx - view.tx) * r; view.ty = cy - (cy - view.ty) * r; view.s = s2; draw(); }
  cv.addEventListener('wheel', e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  $('fmIn').addEventListener('click', () => zoomAt(1.5, cv.clientWidth / 2, cv.clientHeight / 2));
  $('fmOutZ').addEventListener('click', () => zoomAt(1 / 1.5, cv.clientWidth / 2, cv.clientHeight / 2));
  $('fmTown').addEventListener('click', () => fit('town'));
  $('fmAll').addEventListener('click', () => fit('all'));
  let rq = 0;
  range.addEventListener('input', () => { userMoved = true; const v = parseFloat(range.value); cancelAnimationFrame(rq); rq = requestAnimationFrame(() => setK(idxOf(v), 'slider', v)); });
  addEventListener('resize', () => requestAnimationFrame(draw));

  if (onPage('fmap')) load();
  return { onData: () => onData(false), widthAt: (i, kk) => widthAt(L.transects[i], kk), stageIndex: () => k, ready: () => ready, view: () => ({ ...view, res }) };
})();

// ---------- "normal for the date" (USGS daily statistics) and Wolf Creek snowpack (NRCS SNOTEL) ----------
// Both change at most once a day, so they load once per visit and again every 6 hours if the page stays open.
const SRC_EXTRA = {
  daily: (b, e) => 'https://waterservices.usgs.gov/nwis/dv/?sites=09342500&parameterCd=00060&statCd=00003&startDT=' + b + '&endDT=' + e + '&format=rdb',
  stats: 'https://waterservices.usgs.gov/nwis/stat/?format=rdb&sites=09342500&statReportType=daily&statTypeCd=all&parameterCd=00060',
  rating: 'https://waterdata.usgs.gov/nwisweb/get_ratings?site_no=09342500&file_type=exsa',
  snotel: (b, e) => 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=874:CO:SNTL&elements=WTEQ,SNWD&duration=DAILY&beginDate=' + b + '&endDate=' + e + '&centralTendencyType=MEDIAN'
};
const fmtMD = new Intl.DateTimeFormat('en-US', { timeZone: DEN, month: 'numeric', day: 'numeric' });
const fmtMon = new Intl.DateTimeFormat('en-US', { timeZone: DEN, month: 'short', day: 'numeric' });
const mdKey = t => fmtMD.format(t).replace('/', '-');          // Denver calendar day -> "11-8"

// USGS daily statistics (daily-mean flow, cfs) -> { "11-8": {p10,p25,p50,p75,p90,min,max,minYr,maxYr,n} }
// min/max years are WATER years (Oct 1 - Sep 30), so Oct-Dec dates fall in the calendar year before.
function parseUsgsStats(text) {
  const rows = text.split('\n').filter(l => l && !l.startsWith('#'));
  if (rows.length < 3) throw new Error('USGS statistics had no rows');
  const h = rows[0].split('\t'), ix = k => h.indexOf(k);
  const need = ['month_nu', 'day_nu', 'count_nu', 'max_va_yr', 'max_va', 'min_va_yr', 'min_va', 'p10_va', 'p25_va', 'p50_va', 'p75_va', 'p90_va'];
  if (need.some(k => ix(k) < 0)) throw new Error('USGS statistics table is missing a column');
  const out = {};
  for (const line of rows.slice(2)) {
    const c = line.split('\t'), num = k => parseFloat(c[ix(k)]);
    const m = +c[ix('month_nu')], d = +c[ix('day_nu')];
    const calYr = wy => (m >= 10 ? wy - 1 : wy);
    const r = { p10: num('p10_va'), p25: num('p25_va'), p50: num('p50_va'), p75: num('p75_va'), p90: num('p90_va'), min: num('min_va'), max: num('max_va'), minYr: calYr(+c[ix('min_va_yr')]), maxYr: calYr(+c[ix('max_va_yr')]), n: +c[ix('count_nu')] };
    if ([r.p25, r.p50, r.p75].every(isFinite)) out[m + '-' + d] = r;
  }
  if (!Object.keys(out).length) throw new Error('USGS statistics had no usable days');
  return out;
}

// USGS expanded shift-adjusted rating: gauge height (ft) -> flow (cfs), 0.01 ft steps. The same table USGS uses
// to turn the live gauge height into flow, so it converts normal flows into the feet shown on the chart.
function parseRating(text) {
  const rows = text.split('\n').filter(l => l && !l.startsWith('#'));
  const h = rows[0] ? rows[0].split('\t') : [];
  const iH = h.indexOf('INDEP'), iQ = h.indexOf('DEP');
  if (iH < 0 || iQ < 0) throw new Error('USGS rating table not recognised');
  const R = rows.slice(2).map(l => l.split('\t')).map(c => [parseFloat(c[iH]), parseFloat(c[iQ])]).filter(p => isFinite(p[0]) && isFinite(p[1]));
  if (R.length < 50) throw new Error('USGS rating table too short');
  return R;
}
function flowToStage(R, q) {
  if (!(q >= R[0][1]) || q > R[R.length - 1][1]) return null;   // outside the table: don't guess
  for (let i = 1; i < R.length; i++) if (R[i][1] >= q) {
    const [h0, q0] = R[i - 1], [h1, q1] = R[i];
    return q1 === q0 ? h0 : h0 + (q - q0) / (q1 - q0) * (h1 - h0);
  }
  return null;
}
// Band for one Denver day in feet, or null.
function bandFor(t) {
  if (!norm.stats || !norm.rating) return null;
  const s = norm.stats[mdKey(t)] || (mdKey(t) === '2-29' ? norm.stats['2-28'] : null);
  if (!s) return null;
  const lo = flowToStage(norm.rating, s.p25), mid = flowToStage(norm.rating, s.p50), hi = flowToStage(norm.rating, s.p75);
  return lo == null || hi == null ? null : { lo, mid, hi, s };
}
// One line for the Flow card.
function flowNormalLines(t, q) {
  const s = norm.stats && (norm.stats[mdKey(t)] || (mdKey(t) === '2-29' ? norm.stats['2-28'] : null));
  if (!s || q == null) return [];
  const day = fmtMon.format(t), lines = ['Normal for ' + day + ': ' + cfs(s.p25) + '–' + cfs(s.p75) + ' cfs'];
  if (q > s.max) lines.push('Higher than any ' + day + ' daily average in ' + s.n + ' years of records (' + cfs(s.max) + ' cfs, ' + s.maxYr + ')');
  else if (q < s.min) lines.push('Lower than any ' + day + ' daily average in ' + s.n + ' years of records (' + cfs(s.min) + ' cfs, ' + s.minYr + ')');
  else lines.push(q > s.p90 ? 'Well above normal for the date' : q > s.p75 ? 'Above normal for the date' : q < s.p10 ? 'Well below normal for the date' : q < s.p25 ? 'Below normal for the date' : 'Within the normal range');
  return lines;
}

// SNOTEL: water-year start containing date string "YYYY-MM-DD"
function wyStart(iso) { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return (m >= 10 ? y : y - 1) + '-10-01'; }
// Median snow depth (in) by calendar day, Jan 1 - Dec 31 incl. Feb 29. NRCS publishes no normal for depth, so this was
// computed from Wolf Creek Summit's daily SNWD record, water years 1998-2026 (29 seasons), on Nov 8 2026.
const SNWD_MEDIAN = [
  [47,46,47,51,47,54,55,53,48,50,53,54,52,53,53,51,53,56,55,55,55,54,54,53,60,62,59,61,59,59,60],
  [59,58,64,64,63,64,70,68,71,68,67,68,66,68,71,69,70,71,69,70,69,68,71,70,73,72,70,69,68],
  [73,72,71,71,76,78,82,80,79,78,77,77,76,80,80,77,77,81,82,81,79,78,78,78,77,78,78,79,80,80,79],
  [79,79,78,78,77,78,77,78,77,76,75,79,78,75,72,74,76,73,71,73,72,69,69,69,69,68,69,67,66,65],
  [64,64,62,65,59,60,58,58,56,61,58,60,58,57,54,52,53,50,49,48,46,43,44,42,40,38,34,32,33,31,30],
  [30,25,22,21,19,22,20,17,12,9,4,2,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
  Array(31).fill(0), Array(31).fill(0), Array(30).fill(0),
  [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,1,2,3,3,3,3,2,4,5,6,6,6,8,8,8],
  [8,8,7,11,12,11,12,12,14,13,12,13,12,12,13,14,18,17,18,20,22,23,22,22,21,23,24,25,26,27],
  [26,29,29,30,29,27,30,30,34,33,33,33,34,33,37,40,39,38,39,39,39,40,41,41,45,44,46,47,46,45,47]
];
const AVG_YEARS = 5;   // the "last 5 seasons" average line
// Day-of-season average over the last AVG_YEARS complete seasons -> { "MM-DD": mean }, skipping days with < 3 seasons (e.g. Feb 29)
function seasonAvg(values, cur0) {
  const from = (+cur0.slice(0, 4) - AVG_YEARS) + '-10-01', by = {};
  for (const p of values) if (typeof p.value === 'number' && p.value >= 0 && p.date >= from && p.date < cur0) (by[p.date.slice(5)] ||= []).push(p.value);
  const out = {};
  for (const k in by) if (by[k].length >= 3) out[k] = by[k].reduce((a, b) => a + b, 0) / by[k].length;
  return out;
}
function parseSnotel(j, todayIso) {
  const els = (j && j[0] && j[0].data) || [];
  const W = els.find(e => e.stationElement && e.stationElement.elementCode === 'WTEQ') || els[0];
  const D = els.find(e => e.stationElement && e.stationElement.elementCode === 'SNWD');
  const v = W && W.values;
  if (!Array.isArray(v) || !v.length) throw new Error('SNOTEL returned no values');
  const tct = W.timingCentralTendencies || {};
  const cur0 = wyStart(todayIso), prev0 = (+cur0.slice(0, 4) - 1) + '-10-01';
  const median = {}, cur = [], prev = [];
  for (const p of v) {
    if (typeof p.median === 'number') median[p.date.slice(5)] = p.median;
    if (typeof p.value !== 'number') continue;
    if (p.date >= cur0) cur.push([p.date, p.value]); else if (p.date >= prev0) prev.push([p.date, p.value]);
  }
  const last = cur.length ? cur[cur.length - 1] : null;
  const lastMed = last ? median[last[0].slice(5)] : null;
  const lastYr = last ? prev.find(p => p[0].slice(5) === last[0].slice(5)) : null;
  let depth = null;
  if (D && Array.isArray(D.values) && last) {
    const dv = D.values.filter(p => typeof p.value === 'number' && p.value >= 0);
    const now = dv.filter(p => p.date >= cur0).pop();
    if (now) {
      const ly = dv.find(p => p.date === (+now.date.slice(0, 4) - 1) + now.date.slice(4));
      const m = +now.date.slice(5, 7), d = +now.date.slice(8, 10);
      depth = { date: now.date, value: now.value, lastYr: ly ? ly.value : null, normal: SNWD_MEDIAN[m - 1][d - 1], avg: seasonAvg(D.values, cur0),
        cur: dv.filter(p => p.date >= cur0).map(p => [p.date, p.value]), prev: dv.filter(p => p.date >= prev0 && p.date < cur0).map(p => [p.date, p.value]) };
    }
  }
  const avgFrom = +cur0.slice(0, 4) - AVG_YEARS + 1;   // seasons are named by the year they end
  return { cur0, cur, prev, median, last, depth, avg: seasonAvg(v, cur0), avgLabel: avgFrom + '–' + (avgFrom + AVG_YEARS - 1), lastMed: typeof lastMed === 'number' ? lastMed : null, lastYr: lastYr ? lastYr[1] : null,
    peak: tct.medianPeak || null, meltout: tct.medianMeltout || null };
}

const norm = { stats: null, rating: null, snow: null, err: {}, at: 0 };
async function loadExtras() {
  norm.at = Date.now();
  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(Date.now());
  const jobs = [
    getText(SRC_EXTRA.stats).then(t => { norm.stats = parseUsgsStats(t); delete norm.err.stats; }).catch(e => { norm.err.stats = e.message || String(e); }),
    getText(SRC_EXTRA.rating).then(t => { norm.rating = parseRating(t); delete norm.err.rating; }).catch(e => { norm.err.rating = e.message || String(e); }),
    getText(SRC_EXTRA.snotel((+wyStart(todayIso).slice(0, 4) - AVG_YEARS) + '-10-01', todayIso))
      .then(t => { norm.snow = parseSnotel(JSON.parse(t), todayIso); delete norm.err.snow; }).catch(e => { norm.err.snow = e.message || String(e); }),
    getText(SRC_EXTRA.daily((+wyStart(todayIso).slice(0, 4) - AVG_YEARS) + '-10-01', todayIso))
      .then(t => { norm.daily = parseDaily(t, todayIso); delete norm.err.daily; }).catch(e => { norm.err.daily = e.message || String(e); })
  ];
  await Promise.all(jobs);
  render(); renderSnow(); renderFlowSeason();
}

// ---------- snowpack card ----------
// One season chart (Oct 1 - Jul 31): this season, last season, normal curve and a marked normal peak.
function seasonChart(svg, y0, cur, prev, normal, peak, unit, avg) {
  const NS = 'http://www.w3.org/2000/svg'; svg.innerHTML = '';
  const W = 900, H = 200, pl = 44, pr = 14, pt = 14, pb = 26;
  const base = Date.UTC(y0, 9, 1), end = Date.UTC(y0 + 1, 6, 31);
  const x = t => pl + (t - base) / (end - base) * (W - pl - pr);
  avg = avg || [];
  const top = Math.max(10, ...normal.map(p => p[1]), ...prev.map(p => p[1]), ...cur.map(p => p[1]), ...avg.map(p => p[1]));
  const step = top > 50 ? 20 : 10, hi = Math.ceil(top * 1.12 / step) * step;   // headroom for the peak label
  const y = v => pt + (hi - v) / hi * (H - pt - pb);
  const el = (tag, a) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
  for (let v = 0; v <= hi; v += step) {
    el('line', { x1: pl, x2: W - pr, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 });
    el('text', { x: pl - 8, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = v;
  }
  for (let m = 0; m < 10; m++) {
    const t = Date.UTC(y0, 9 + m, 1);
    el('line', { x1: x(t), x2: x(t), y1: pt, y2: H - pb, stroke: 'var(--line)', 'stroke-width': 1 });
    el('text', { x: x(t) + 4, y: H - 8, 'font-size': 12, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(t);
  }
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
  if (normal.length) {
    el('path', { d: path(normal) + ` L${x(normal[normal.length - 1][0]).toFixed(1)} ${y(0)} L${x(normal[0][0]).toFixed(1)} ${y(0)} Z`, fill: 'var(--hist)', opacity: .14 });
    el('path', { d: path(normal), fill: 'none', stroke: 'var(--hist)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' });
  }
  if (prev.length) el('path', { d: path(prev), fill: 'none', stroke: 'var(--muted)', 'stroke-width': 1.25, opacity: .7 });
  if (avg.length) el('path', { d: path(avg), fill: 'none', stroke: 'var(--act)', 'stroke-width': 1.75, 'stroke-linejoin': 'round' });
  if (cur.length) {
    el('path', { d: path(cur), fill: 'none', stroke: 'var(--water)', 'stroke-width': 2.75, 'stroke-linejoin': 'round' });
    const L = cur[cur.length - 1];
    el('circle', { cx: x(L[0]), cy: y(L[1]), r: 4.5, fill: 'var(--water)', stroke: 'var(--panel)', 'stroke-width': 2 });
  }
  if (peak) {
    el('circle', { cx: x(peak[0]), cy: y(peak[1]), r: 3.5, fill: 'var(--hist)' });
    el('text', { x: x(peak[0]), y: y(peak[1]) - 9, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--hist)', 'font-family': 'var(--body)' }).textContent = 'Normal peak ' + (unit === 1 ? peak[1].toFixed(1) : Math.round(peak[1])) + ' in · ' + new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(peak[0]);
  }
}

// ---------- Pagosa weather: Claude's call (written every ~3 h by a GitHub Action) + live NWS 7-day ----------
const WX = {
  ai: 'https://raw.githubusercontent.com/elwood67/san-juan-river/main/ai-forecast.json',   // raw copy: updates without a Pages rebuild
  aiLocal: 'ai-forecast.json',
  fc: 'https://api.weather.gov/gridpoints/GJT/142,16/forecast',
  alerts: 'https://api.weather.gov/alerts/active?point=37.2694,-107.0098',
  page: 'https://forecast.weather.gov/MapClick.php?lat=37.2694&lon=-107.0098',
  maxAgeH: 14,  // runs at 5 am, noon and 6 pm; the overnight gap is 11 hours. Older than this = late
  hideAgeH: 36   // GitHub sometimes skips scheduled runs; keep showing a late forecast, clearly marked, for up to a day and a half
};
const wxEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inch = v => v == null || !isFinite(v) ? '–' : String(+(+v).toFixed(1));
async function wxJson(u) { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }

let wxAiData = null;   // latest fresh "Claude's call", also used by the powder board's Wolf Creek weather panel
function renderWxAi(a) {
  const age = a && a.generated ? (Date.now() - Date.parse(a.generated)) / 36e5 : Infinity;
  const box = $('wxAi'), ok = a && a.snow && age <= WX.hideAgeH, late = age > WX.maxAgeH;
  box.hidden = !ok;
  wxAiData = ok ? a : null;
  HOME.wx(ok ? a : null, late);
  if (!ok) return;
  $('wxHead').textContent = a.headline;
  box.classList.toggle('wx-late', late);
  $('wxLate').hidden = !late;
  if (late) $('wxLate').textContent = 'This forecast is from ' + new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(Date.parse(a.generated)).replace(/ (AM|PM)$/, s => s.toLowerCase()) +
    ', about ' + Math.round(age) + ' hours ago. The newer update is running late, so check the NWS forecast below too.';
  const g = Date.parse(a.generated), den = t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t);
  $('wxUpd').textContent = ' · updated ' + (den(g) === den(Date.now()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short' }).format(g) + ' ') +
    new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric', minute: '2-digit' }).format(g).toLowerCase();
  const tile = (k, s) => '<div class="wx-tile"><div class="k">' + k + '</div><div class="v">' + inch(s.best) + '<small>in</small></div><div class="r">' +
    (s.high > 0 ? 'range ' + inch(s.low) + '–' + inch(s.high) + ' in' : 'no snow expected') + '</div></div>';
  const conf = c => '<div class="wx-tile"><div class="k">Confidence</div><div class="v" style="text-transform:capitalize">' + wxEsc(c) + '</div><div class="r">Claude\'s own rating</div></div>';
  $('wxSnow').innerHTML = tile('Next 24 h in town', a.snow.next24) + tile('Next 48 h', a.snow.next48) + conf(a.confidence);
  const w = a.wolf_creek && a.wolf_creek.snow ? a.wolf_creek : null;
  $('wxWc').hidden = !w;
  if (w) {
    $('wxWcHead').textContent = w.headline;
    $('wxWcSnow').innerHTML = tile('Next 24 h at the ski area', w.snow.next24) + tile('Next 48 h', w.snow.next48) + conf(w.confidence);
    $('wxWcSum').textContent = w.summary || '';
  }
  $('wxWhy').innerHTML = (a.why || []).map(w => '<li>' + wxEsc(w) + '</li>').join('');
  $('wxSum').textContent = a.summary || '';
  $('wxWatch').textContent = a.watch_for || '';
  // what Claude saw on the radar and satellite pictures it was given this run
  if (a.radar && a.radar_images) { $('wxRadar').innerHTML = '<b>On radar:</b> ' + wxEsc(a.radar); $('wxRadar').hidden = false; } else $('wxRadar').hidden = true;
  $('wxCmp').innerHTML = '<tr class="me"><td class="pb-name">Claude (best guess)</td><td>' + inch(a.snow.next24.best) + '″</td><td>' + inch(a.snow.next48.best) + '″</td></tr>' +
    Object.entries(a.sources || {}).map(([k, v]) => '<tr><td class="pb-name">' + wxEsc(k) + '</td><td>' + inch(v.snow24) + '″</td><td>' + inch(v.snow48) + '″</td></tr>').join('') +
    (w ? '<tr><th style="text-align:left;padding-top:14px">Snow at Wolf Creek</th><th></th><th></th></tr><tr class="me"><td class="pb-name">Claude (best guess)</td><td>' + inch(w.snow.next24.best) + '″</td><td>' + inch(w.snow.next48.best) + '″</td></tr>' +
      Object.entries(w.sources || {}).map(([k, v]) => '<tr><td class="pb-name">' + wxEsc(k) + '</td><td>' + inch(v.snow24) + '″</td><td>' + inch(v.snow48) + '″</td></tr>').join('') : '');
  const n = a.now || {};
  $('wxAiCap').textContent = "Claude's own estimate (AI" + (a.model ? ', ' + a.model : '') + '), made ' + fmtTime.format(Date.parse(a.generated)) +
    ' from live station readings in Pagosa and upwind towns, the NWS forecast and four computer models' + (w ? ', plus the Wolf Creek Summit snow station for the ski area' : '') + '; it updates three times a day (about 5 am, noon and 6 pm). ' +
    (n.temp_f != null ? 'Pagosa airport then: ' + n.temp_f + '°F, dewpoint ' + n.dewpoint_f + '°F. ' : '') +
    'It is an estimate and can be wrong. The National Weather Service forecast below is the official one.';
}

function renderWxAlerts(al) {
  const f = (al && al.features) || [];
  HOME.alerts(f);
  $('wxAlerts').innerHTML = f.map(x => { const ev = x.properties.event || '', hl = x.properties.headline || '';
    return '<div class="wx-alert"><b>' + wxEsc(ev) + '</b> ' + wxEsc(hl.startsWith(ev) ? hl.slice(ev.length).trim() : hl) +
    ' <a href="' + WX.page + '" target="_blank" rel="noopener">Details</a></div>'; }).join('');
}

// NWS 12-hour periods -> up to 7 day tiles (day paired with the night after it); used by the Pagosa card and the powder board
function wxDayTiles(P, wind) {
  const pop = p => (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value) || 0, days = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    if (p.isDaytime) { const n = P[i + 1] && !P[i + 1].isDaytime ? P[++i] : null; days.push({ name: p.name, hi: p.temperature, lo: n && n.temperature, txt: p.shortForecast, pop: Math.max(pop(p), n ? pop(n) : 0), w: p.windSpeed }); }
    else days.push({ name: p.name, hi: null, lo: p.temperature, txt: p.shortForecast, pop: pop(p), w: p.windSpeed });
  }
  return days.slice(0, 7).map(d => '<div class="wx-day"><div class="n">' + wxEsc(d.name) + '</div><div class="t">' +
    (d.hi != null ? d.hi + '°' : '') + (d.lo != null ? '<span>' + (d.hi != null ? ' / ' : 'low ') + d.lo + '°</span>' : '') + '</div><div>' + wxEsc(d.txt) + '</div>' +
    (d.pop >= 10 ? '<div class="p">' + d.pop + '% chance</div>' : '') + (wind && d.w ? '<div class="w">Wind ' + wxEsc(d.w) + '</div>' : '') + '</div>').join('');
}

function renderWxNws(fc, err) {
  const P = fc && fc.properties && fc.properties.periods;
  if (!P || !P.length) { $('wxDays').innerHTML = '<div class="pb-dim">Couldn\'t load the NWS forecast' + (err ? ' (' + wxEsc(err) + ')' : '') + '. <a href="' + WX.page + '" target="_blank" rel="noopener">Open it on weather.gov</a>.</div>'; return; }
  $('wxDays').innerHTML = wxDayTiles(P);
  $('wxDet').innerHTML = P.map(p => '<p><b>' + wxEsc(p.name) + ':</b> ' + wxEsc(p.detailedForecast) + '</p>').join('');
  const up = fc.properties.updateTime || fc.properties.updated;
  $('wxCap').innerHTML = 'National Weather Service forecast for Pagosa Springs' + (up ? ', updated ' + fmtTime.format(Date.parse(up)) : '') +
    '. <a href="' + WX.page + '" target="_blank" rel="noopener">Full forecast on weather.gov</a>.';
}

// ---------- Measured snow: CoCoRaHS volunteer reports via ACIS (data.rcc-acis.org) ----------
const OBS = { url: 'https://data.rcc-acis.org/MultiStnData', bbox: '-107.15,37.15,-106.9,37.35', home: [-107.0098, 37.2694], days: 7 };
// 'T' (trace) is kept as a tiny number so it sorts between 0 and 0.1; 'M' (missing) is dropped
const obsVal = v => v === 'T' ? 0.001 : v === 'M' || v == null ? null : (isFinite(parseFloat(v)) ? parseFloat(v) : null);
const obsTxt = (v, unit) => v == null ? '–' : v === 0 ? '0' : v < 0.05 ? 'trace' : (+v.toFixed(1)) + unit;
const median = a => { const b = a.slice().sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : null; };
function obsMiles(ll) {     // distance and compass direction from downtown
  const [x0, y0] = OBS.home, dx = (ll[0] - x0) * 69.17 * Math.cos(y0 * Math.PI / 180), dy = (ll[1] - y0) * 69.17;
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return { mi: Math.hypot(dx, dy), dir: dirs[Math.round(((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360 / 22.5) % 16] };
}
function summarizeObs(j, dates) {
  // use the station's own name ("PAGOSA SPRINGS 1.6 SSW") for where it is; compute only if the name doesn't say
  const where = d => { const m = /([\d.]+) ([NSEW]{1,3})$/.exec(d.meta.name || ''); return m ? { mi: +m[1], dir: m[2] } : obsMiles(d.meta.ll); };
  const st = (j.data || []).map(d => ({ name: d.meta.name, elev: d.meta.elev, where: where(d), snow: d.data.map(x => obsVal(x[0])), depth: d.data.map(x => obsVal(x[1])) }));
  const days = dates.map((date, i) => {
    const sn = st.map(s => s.snow[i]).filter(v => v != null), dp = st.map(s => s.depth[i]).filter(v => v != null);
    return { date, n: sn.length, med: median(sn), lo: sn.length ? Math.min(...sn) : null, hi: sn.length ? Math.max(...sn) : null, depth: median(dp) };
  });
  return { st, days };
}
function renderObs(o) {
  const last = o.days.length - 1;
  $('wxObs').hidden = !o.days.some(d => d.n);
  $('wxObsDays').innerHTML = o.days.slice().reverse().map((d, k) => '<tr' + (k === 0 ? ' class="today"' : '') + '><td>' +
    fmtMon.format(Date.parse(d.date + 'T12:00:00Z')) + '</td><td>' + (d.n || 'none yet') + '</td><td>' + (d.n ? obsTxt(d.med, '″') : '–') + '</td><td>' +
    (d.n ? (d.lo === d.hi ? obsTxt(d.lo, '″') : obsTxt(d.lo, '') + '–' + obsTxt(d.hi, '″')) : '–') + '</td><td>' + obsTxt(d.depth, '″') + '</td></tr>').join('');
  const today = o.st.filter(s => s.snow[last] != null || s.depth[last] != null).sort((a, b) => a.where.mi - b.where.mi);
  $('wxObsTodayH').textContent = 'Each report this morning (' + today.length + ')';
  $('wxObsToday').innerHTML = today.map(s => '<tr><td>' + s.where.mi.toFixed(1) + ' mi ' + s.where.dir + '</td><td>' + Number(s.elev).toLocaleString('en-US') + ' ft</td><td>' +
    obsTxt(s.snow[last], '″') + '</td><td>' + obsTxt(s.depth[last], '″') + '</td></tr>').join('') || '<tr><td colspan="4">No reports in yet this morning.</td></tr>';
  $('wxObsCap').innerHTML = '"Typical" is the middle report. Trace means less than a tenth of an inch. Most observers report around 7 am, so today\'s numbers fill in during the morning. ' +
    'Reports from <a href="https://www.cocorahs.org/" target="_blank" rel="noopener">CoCoRaHS</a> volunteers, via <a href="https://www.rcc-acis.org/" target="_blank" rel="noopener">ACIS</a>.';
}
async function loadObs() {
  const den = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }), today = den.format(Date.now());
  const dates = []; for (let i = OBS.days - 1; i >= 0; i--) dates.push(den.format(Date.parse(today + 'T12:00:00Z') - i * 864e5));
  const r = await fetch(OBS.url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bbox: OBS.bbox, elems: [{ name: 'snow' }, { name: 'snwd' }], sdate: dates[0], edate: today, meta: 'name,elev,ll' }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  renderObs(summarizeObs(await r.json(), dates));
}

// Phone menu: one swipeable row. Keep the current page in view and fade the right edge while more pills are off-screen.
(function () {
  const nav = document.querySelector('.pnav'); if (!nav) return;
  const cur = nav.querySelector('[aria-current="page"]');
  const upd = () => nav.classList.toggle('more', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
  if (cur && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, cur.offsetLeft - nav.offsetLeft - 16);
  nav.addEventListener('scroll', upd, { passive: true }); addEventListener('resize', upd); upd();
})();

// "What's good today": Claude's picks from the visitor center's activity list, written with each forecast run
function renderPicks(a) {
  const P = a && Array.isArray(a.picks) ? a.picks : null;
  const age = a && a.generated ? (Date.now() - Date.parse(a.generated)) / 36e5 : Infinity;
  const show = !!(P && P.length && age <= WX.maxAgeH);   // late picks could be for yesterday's weather, so hide them
  todayPicks = show ? P.map(p => p.activity) : [];
  $('tdPicks').hidden = !show;
  $('tdH').textContent = show ? "What's good today in Pagosa" : 'In season in Pagosa';
  renderSeason();
  if (!show) return;
  $('tdUpd').textContent = $('wxUpd').textContent || '';
  const nP = P.length;   // even rows on wide screens: 4→4, 5→5, 6→3+3, 7→4+3, 8→4+4
  $('tdGrid').style.setProperty('--cols', nP <= 5 ? nP : nP === 6 ? 3 : 4);
  $('tdGrid').innerHTML = P.map(p => '<div class="td-pick"><div class="n">' + wxEsc(p.activity) + '</div><div class="w">' + wxEsc(p.why) + '</div>' +
    (/^https:\/\/www\.visitpagosasprings\.com\//.test(p.link || '') ? '<a href="' + wxEsc(p.link) + '" target="_blank" rel="noopener">Find places ↗</a>' : '') + '</div>').join('');
}

/* "Also in season": every visitor-center activity that usually runs this month (a fixed calendar checked against operators'
   own schedules, not an AI pick). Floating / Tubing also needs the river under 400 cfs, the visitor center's own tubing guidance. */
const VP_LINK = 'https://www.visitpagosasprings.com/index.php?section=things-to-do-activities&season=&subcategory_id=';
const ALL_YEAR = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], WINTER = [12, 1, 2, 3], WARM = [5, 6, 7, 8, 9, 10];
const SEASON = {
  'Skiing / Snowboarding': [37, [11, 12, 1, 2, 3, 4]], 'Cross Country Skiing': [32, WINTER], 'Snowshoeing': [39, WINTER],
  'Snowmobiling': [38, WINTER], 'Sledding / Tubing': [35, WINTER], 'Fat Biking': [133, WINTER], 'Ice Fishing': [33, [1, 2]],
  'Hiking': [18, WARM], 'Golf': [17, WARM], 'Camping & Backpacking': [11, WARM], 'Horseback Riding': [19, WARM],
  'Rock Climbing': [124, WARM], 'Boating': [10, WARM], 'Biking': [9, [4, 5, 6, 7, 8, 9, 10]], 'Disc Golf': [12, [4, 5, 6, 7, 8, 9, 10]],
  'Skateboarding': [140, [4, 5, 6, 7, 8, 9, 10]], 'ATVs & Jeeps': [8, [6, 7, 8, 9, 10]], 'Rafting & Kayaking': [28, [5, 6, 7]],
  'Floating / Tubing': [16, [6, 7, 8, 9], 'flow400'], 'Paddle Boarding': [27, [6, 7, 8, 9]], 'Fall Foliage': [13, [9, 10]],
  'Hot Springs': [21, ALL_YEAR], 'Hot Air Balloons': [20, ALL_YEAR], 'Historic Trains': [102, ALL_YEAR], 'Dog Sled Tours': [132, ALL_YEAR],
  'Sleigh & Wagon Rides': [36, ALL_YEAR], 'Fishing': [15, ALL_YEAR], 'Galleries': [58, ALL_YEAR], 'Art Experiences': [126, ALL_YEAR],
  'Cultural Experiences': [101, ALL_YEAR], 'Theatre': [99, ALL_YEAR], 'Escape Room': [141, ALL_YEAR], 'Photography': [106, ALL_YEAR],
  'Scenic Drives': [25, ALL_YEAR], 'Wildlife Viewing': [29, ALL_YEAR], 'City Parks': [134, ALL_YEAR], 'Running': [24, ALL_YEAR],
  'Outfitters & Guides': [139, ALL_YEAR], 'Yurt': [30, ALL_YEAR],
};
// Featured local businesses: shown first in the row with a "Featured" tag. Added by Dave; never chosen by Claude.
const FEATURED = [
  { name: 'Riff Raff Brewing', url: 'https://www.riffraffbrewing.com/' },
];
let todayPicks = [], seasonOpen = false;
function inSeason(month, flow) {
  return Object.entries(SEASON).filter(([n, [id, months, rule]]) =>
    months.includes(month) && !(rule === 'flow400' && !(flow != null && flow < 400)));
}
function renderSeason() {
  if (!onPage('today')) return;
  const month = Number(new Intl.DateTimeFormat('en-US', { timeZone: DEN, month: 'numeric' }).format(Date.now()));
  const flow = snap && snap.usgs && snap.usgs.last ? snap.usgs.last.flow : null;
  const list = inSeason(month, flow).filter(([n]) => !todayPicks.includes(n))
    .sort((a, b) => (a[1][1].length === 12) - (b[1][1].length === 12) || a[0].localeCompare(b[0]));   // seasonal ones first, then all-year
  $('tdSeason').hidden = !list.length && !FEATURED.length;
  const chips = FEATURED.filter(f => /^https:\/\//.test(f.url)).map(f => '<a class="td-chip td-feat" href="' + wxEsc(f.url) + '" target="_blank" rel="noopener">' +
    wxEsc(f.name) + ' <small>Featured</small></a>').concat(list.map(([n, [id, months, rule]]) => '<a class="td-chip" href="' + VP_LINK + id + '" target="_blank" rel="noopener">' + wxEsc(n) +
    (rule === 'flow400' ? ' <small>(river ' + cfs(flow) + ' cfs)</small>' : '') + '</a>'));
  const SHOW = 8, extra = chips.length - SHOW;   // the first 8 (Featured first, then seasonal ones), the rest behind "More"
  $('tdChips').innerHTML = extra > 1 && !seasonOpen
    ? chips.slice(0, SHOW).join('') + '<button type="button" class="td-morebtn" id="tdMore">+ ' + extra + ' more</button>'
    : chips.join('') + (extra > 1 ? '<button type="button" class="td-morebtn" id="tdMore">Show fewer</button>' : '');
  const mb = document.getElementById('tdMore');
  if (mb) mb.addEventListener('click', () => { seasonOpen = !seasonOpen; renderSeason(); });
  $('today').hidden = !list.length && !FEATURED.length && $('tdPicks').hidden;
}

/* Click counts for the Today card's outgoing links, as GoatCounter events (no cookies, nothing personal), e.g.
   "click/featured/riff-raff-brewing", "click/season/snowmobiling", "click/pick/hot-springs". */
const slug = t => String(t).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
if (onPage('today')) $('today').addEventListener('click', e => {
  const a = e.target.closest('a[href^="http"]'); if (!a) return;
  const kind = a.classList.contains('td-feat') ? 'featured' : a.classList.contains('td-chip') ? 'season' : a.closest('.td-pick') ? 'pick' : 'other';
  const name = kind === 'pick' ? a.closest('.td-pick').querySelector('.n').textContent : a.childNodes[0].textContent;
  try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'click/' + kind + '/' + slug(name), title: name.trim(), event: true }); } catch (err) { /* counting never blocks the link */ }
});

/* Pagosa news on Home: headlines and links from news.json, saved by scripts/news.py with each forecast run.
   Only titles, links, source and date; every headline opens the story on the source's own site. */
if (onPage('homeNews')) (function () {
  const URLS = ['https://raw.githubusercontent.com/elwood67/san-juan-river/main/news.json', 'news.json'];
  const SHOW = 6, MAX = 12, FRESH_D = 14;
  let items = [], open = false;
  const dayKey = t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t);
  function when(t) {
    const k = dayKey(t), today = dayKey(Date.now()), yest = dayKey(Date.now() - 864e5);
    if (k === today) return 'Today';
    if (k === yest) return 'Yesterday';
    return new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short', month: 'short', day: 'numeric' }).format(t);
  }
  function render() {
    const list = items.slice(0, open ? MAX : SHOW);
    $('hmNews').innerHTML = list.map(i => '<li><a href="' + wxEsc(i.url) + '" target="_blank" rel="noopener" data-src="' + wxEsc(i.key || '') + '">' + wxEsc(i.title) +
      '</a><div class="hn-meta"><span class="hn-src">' + wxEsc(i.source) + '</span> · ' + when(Date.parse(i.date)) + '</div></li>').join('');
    const more = $('hmNewsMore'), extra = Math.min(items.length, MAX) - SHOW;
    more.hidden = extra <= 0;
    more.textContent = open ? 'Show fewer' : '+ ' + extra + ' more';
    more.setAttribute('aria-expanded', String(open));
  }
  $('hmNewsMore').addEventListener('click', () => { open = !open; render(); });
  $('hmNews').addEventListener('click', e => {
    const a = e.target.closest('a[href^="http"]'); if (!a) return;
    try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'click/news/' + (a.dataset.src || 'other') + '/' + slug(a.textContent).slice(0, 60), title: a.textContent.trim(), event: true }); } catch (err) { /* counting never blocks the link */ }
  });
  (async () => {
    for (const u of URLS) {
      try {
        const j = JSON.parse(await getText(u + '?t=' + Math.floor(Date.now() / 6e5)));
        if (!j || !Array.isArray(j.items) || !(Date.now() - Date.parse(j.checked) < 3 * 864e5)) continue;   // a file over 3 days old means the reader stopped
        const cut = Date.now() - FRESH_D * 864e5;
        items = j.items.filter(i => i && i.title && /^https?:\/\//.test(i.url) && Date.parse(i.date) >= cut && Date.parse(i.date) <= Date.now() + 36e5)
          .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
        if (!items.length) break;
        const names = [...new Set((j.sources || []).filter(s => s.ok !== false || items.some(i => i.key === s.key)).map(s => s.name))];
        if (names.length) $('hmNewsCap').textContent = 'Headlines from ' + new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(names) + '. Each one opens the full story on its own site.';
        render(); $('homeNews').hidden = false; return;
      } catch (e) { /* next source */ }
    }
    $('homeNews').hidden = true;   // nothing fresh: hide the copy scripts/home_static.py wrote into the page
  })();
})();

function renderOtd(a) {
  const o = a && a.on_this_day, today = new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(Date.now());
  const show = !!(o && o.text && o.date === today);   // only on the day it was written for
  $('wxOtd').hidden = !show;
  if (!show) return;
  $('wxOtdH').textContent = 'On this day in Pagosa · ' + (o.label || '');
  $('wxOtdText').textContent = o.text;
}

// ---------- "Right now" (Stevens Field airport, KPSO) and the hour-by-hour forecast ----------
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = deg => COMPASS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
const hmLower = t => new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric', minute: '2-digit' }).format(t).toLowerCase();
// sunrise and sunset today: when the sun's center crosses -0.833 degrees (standard refraction), found minute by minute
function sunTimes(now) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(now);
  const t0 = [-7, -6].map(h => Date.parse(day + 'T00:00:00' + (h === -7 ? '-07:00' : '-06:00'))).find(t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t) === day && new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: '2-digit', hourCycle: 'h23' }).format(t) === '00');
  let rise = null, set = null, a0 = SKY.sunAlt(t0) + 0.833;
  for (let m = 1; m <= 1440; m++) {
    const t = t0 + m * 6e4, a1 = SKY.sunAlt(t) + 0.833;
    if ((a0 <= 0) !== (a1 <= 0)) { const x = t - 6e4 + 6e4 * a0 / (a0 - a1); if (a1 > 0) rise = x; else set = x; }   // interpolate within the minute
    a0 = a1;
  }
  const r = x => x == null ? null : Math.round(x / 6e4) * 6e4;   // nearest minute, as almanacs give it
  return { rise: r(rise), set: r(set) };
}
function renderNow(p) {
  if (!onPage('wxNow')) return;
  const box = $('wxNow'), V = q => q && typeof q.value === 'number' ? q.value : null;
  const c = V(p && p.temperature);
  if (!p || c == null) { box.hidden = true; return; }
  const F = x => Math.round(x * 9 / 5 + 32), mph = k => Math.round(k / 1.609);
  const feel = V(p.windChill) ?? V(p.heatIndex), ws = V(p.windSpeed), wg = V(p.windGust), wd = V(p.windDirection), rh = V(p.relativeHumidity), dp = V(p.dewpoint), vis = V(p.visibility);
  const desc = SKY.describe(SKY.parseMetar(p.rawMessage));
  const wind = ws == null ? '–' : ws < 2 ? 'Calm' : (wd != null ? compass(wd) + ' ' : '') + mph(ws) + ' mph' + (wg != null && mph(wg) > mph(ws) + 4 ? ', gusts ' + mph(wg) : '');
  const sun = sunTimes(Date.now()), at = Date.parse(p.timestamp);
  const item = (k, v) => '<div><span>' + k + '</span><b>' + v + '</b></div>';
  box.innerHTML = '<div class="eyebrow">Right now in Pagosa</div><div class="wn-main"><div class="wn-t">' + F(c) + '°</div><div><div class="wn-d">' + wxEsc(desc) + '</div>' +
    (feel != null && Math.abs(F(feel) - F(c)) >= 2 ? '<div class="wn-f">Feels like ' + F(feel) + '°</div>' : '') + '</div></div>' +
    '<div class="wn-grid">' + item('Wind', wind) + (rh != null ? item('Humidity', Math.round(rh) + '%') : '') + (dp != null ? item('Dew point', F(dp) + '°') : '') +
    (vis != null ? item('Visibility', Math.min(10, Math.round(vis / 1609)) + (vis >= 16000 ? '+' : '') + ' mi') : '') +
    (sun.rise ? item('Sunrise', hmLower(sun.rise)) : '') + (sun.set ? item('Sunset', hmLower(sun.set)) : '') + '</div>' +
    '<p class="cap">Stevens Field airport (KPSO), reported ' + hmLower(at) + '. The airport sits about 500 ft above downtown.</p>';
  box.hidden = false;
}
document.addEventListener('kpso', e => renderNow(e.detail));
function hrIcon(p) {
  const f = p.shortForecast || '';
  if (/thunder/i.test(f)) return '⛈️';
  if (/snow|flurr|sleet|blizzard/i.test(f)) return '🌨️';
  if (/rain|shower|drizzle/i.test(f)) return '🌧️';
  if (/fog|haze|smoke/i.test(f)) return '🌫️';
  if (/mostly cloudy|cloudy|overcast/i.test(f) && !/partly|mostly sunny|mostly clear/i.test(f)) return '☁️';
  if (/partly|mostly sunny|mostly clear/i.test(f)) return p.isDaytime ? '⛅' : '☁️';
  return p.isDaytime ? '☀️' : '🌙';
}
function renderHourly(j) {
  const P = (j && j.properties && j.properties.periods || []).filter(p => Date.parse(p.endTime) > Date.now()).slice(0, 24);
  if (!P.length) { $('wxHourly').hidden = true; return; }
  const dayOf = t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t);
  const hr = t => new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric' }).format(t).toLowerCase().replace(' ', '');
  const wk = t => new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short' }).format(t);
  let lastDay = dayOf(Date.now());
  $('wxHrRow').innerHTML = P.map((p, i) => {
    const t = Date.parse(p.startTime), d = dayOf(t), newDay = d !== lastDay; lastDay = d;
    const pop = p.probabilityOfPrecipitation && typeof p.probabilityOfPrecipitation.value === 'number' ? p.probabilityOfPrecipitation.value : 0;
    const wind = (p.windSpeed || '').replace(/ mph/, '');
    return '<div class="hr-c' + (newDay ? ' hr-day' : '') + '" role="listitem" title="' + wxEsc(p.shortForecast) + '">' +
      (newDay ? '<span class="hr-wk">' + wk(t) + '</span>' : '') +
      '<span class="hr-h">' + (i === 0 ? 'Now' : hr(t)) + '</span><span class="hr-i" aria-label="' + wxEsc(p.shortForecast) + '">' + hrIcon(p) + '</span>' +
      '<span class="hr-t">' + p.temperature + '°</span>' +
      '<span class="hr-p' + (pop >= 30 ? ' hi' : '') + '">' + (pop >= 10 ? pop + '%' : '') + '</span>' +
      '<span class="hr-w">' + wxEsc((p.windDirection || '') + ' ' + wind) + '</span></div>';
  }).join('');
  const up = j.properties.updateTime || j.properties.updated;
  $('wxHrCap').textContent = 'National Weather Service hourly forecast for downtown\'s grid square' + (up ? ', updated ' + hmLower(Date.parse(up)) : '') + '. Percent is the chance of rain or snow that hour; wind in mph. Swipe for more.';
  $('wxHourly').hidden = false;
}

// Claude's track record: town snow calls graded against the volunteers' measurements (scripts/scorecard.py)
function renderScore(j) {
  const S = j && j.summary, c = S && S.Claude, D = (j && j.days) || [];
  if (!c || !c.days) { $('wxScore').hidden = true; return; }
  const md = d => fmtMon.format(Date.parse(d + 'T12:00:00Z')), inch = v => v == null ? '–' : (v > 0 && v < 0.1 ? 'trace' : (Math.round(v * 10) / 10) + '″');
  const since = D.length ? md(D[0].date) : '';
  let body;
  if (!c.snow_days) {
    body = '<p><b>' + c.days + ' morning' + (c.days === 1 ? '' : 's') + ' graded since ' + since + ', all dry, and Claude called every one of them dry.</b> ' +
      'Dry days are the easy part; the real test is snow days, and this fills in with the next storm.</p>';
  } else {
    const order = Object.entries(S).filter(([, v]) => v.snow_days).sort((a, b) => b[1].close / b[1].snow_days - a[1].close / a[1].snow_days || a[1].avg_miss - b[1].avg_miss);
    body = '<p><b>Claude was within an inch on ' + c.close + ' of ' + c.snow_days + ' snow day' + (c.snow_days === 1 ? '' : 's') + '</b> since ' + since +
      (c.avg_miss != null ? ', off by ' + c.avg_miss + '″ on average' : '') + '. Every forecaster, same days:</p>' +
      '<div class="pb-wrap"><table class="pb"><thead><tr><th style="text-align:left">Forecaster</th><th>Within 1″</th><th>Avg miss</th><th>Dry days</th></tr></thead><tbody>' +
      order.map(([k, v]) => '<tr' + (k === 'Claude' ? ' class="me"' : '') + '><td class="pb-name">' + wxEsc(k) + '</td><td>' + v.close + ' of ' + v.snow_days + '</td><td>' +
        (v.avg_miss != null ? v.avg_miss + '″' : '–') + '</td><td>' + v.dry_days + '</td></tr>').join('') + '</tbody></table></div>';
  }
  const recent = D.slice(-10).reverse();
  body += '<details><summary>Each morning</summary><div class="pb-wrap"><table class="pb"><thead><tr><th style="text-align:left">Morning of</th><th>Measured</th><th>Claude</th><th>NWS</th></tr></thead><tbody>' +
    recent.map(d => '<tr><td class="pb-name">' + md(d.date) + '</td><td>' + inch(d.measured) + '</td><td>' + inch(d.calls.Claude) + '</td><td>' + inch(d.calls.NWS) + '</td></tr>').join('') +
    '</tbody></table></div></details>' +
    '<p class="cap">Each morning\'s new snow is the middle of the volunteer reports around town (at least ' + ((j.rules && j.rules.min_reports) || 3) + '), for the 24 hours to about 7 am, ' +
    'graded against the 24-hour call made at about 4:45 am the morning before. A snow day is one where either was half an inch or more; "within 1″" means the call was within an inch of what fell.</p>';
  $('wxScore').innerHTML = '<div class="eyebrow">Claude\'s track record · snow in town</div>' + body;
  $('wxScore').hidden = false;
}

async function loadWx() {
  loadObs().catch(() => { $('wxObs').hidden = true; });
  const bust = '?t=' + Math.floor(Date.now() / 3e5);
  if (onPage('wxHourly')) wxJson(WX.fc + '/hourly').then(renderHourly, () => { $('wxHourly').hidden = true; });
  if (onPage('wxScore')) wxJson(WX.ai.replace('ai-forecast.json', 'scorecard.json') + bust).then(renderScore, () => { $('wxScore').hidden = true; });
  const [ai, fc, al] = await Promise.allSettled([wxJson(WX.ai + bust).catch(() => wxJson(WX.aiLocal + bust)), wxJson(WX.fc), wxJson(WX.alerts)]);
  renderWxAlerts(al.status === 'fulfilled' ? al.value : null);
  renderWxNws(fc.status === 'fulfilled' ? fc.value : null, fc.status === 'rejected' ? (fc.reason && fc.reason.message) : '');
  renderWxAi(ai.status === 'fulfilled' ? ai.value : null);
  renderOtd(ai.status === 'fulfilled' ? ai.value : null);
  renderPicks(ai.status === 'fulfilled' ? ai.value : null);
}

// USGS daily mean flow (cfs) -> this season, last season, and the per-day median of the last AVG_YEARS complete seasons
function parseDaily(text, todayIso) {
  const rows = text.split('\n').filter(l => l && !l.startsWith('#'));
  if (rows.length < 3) throw new Error('USGS daily values had no rows');
  const h = rows[0].split('\t'), iD = h.indexOf('datetime'), iQ = h.findIndex(c => /_00060_00003$/.test(c));
  if (iD < 0 || iQ < 0) throw new Error('USGS daily table not recognised');
  const vals = [];
  for (const l of rows.slice(2)) { const c = l.split('\t'), q = parseFloat(c[iQ]); if (/^\d{4}-\d\d-\d\d$/.test(c[iD]) && isFinite(q) && q >= 0) vals.push([c[iD], q]); }
  const cur0 = wyStart(todayIso), prev0 = (+cur0.slice(0, 4) - 1) + '-10-01', from = (+cur0.slice(0, 4) - AVG_YEARS) + '-10-01';
  const by = {};
  for (const [d, q] of vals) if (d >= from && d < cur0) (by[d.slice(5)] ||= []).push(q);
  const mid = {};
  for (const k in by) if (by[k].length >= 3) { const a = by[k].slice().sort((x, y) => x - y), n = a.length; mid[k] = n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2; }
  const avgFrom = +cur0.slice(0, 4) - AVG_YEARS + 1;
  return { cur0, cur: vals.filter(v => v[0] >= cur0), prev: vals.filter(v => v[0] >= prev0 && v[0] < cur0), mid, midLabel: avgFrom + '–' + (avgFrom + AVG_YEARS - 1) };
}

// Water-year flow chart (Oct 1 - Sep 30) on a log scale: normal band (middle half of all years), median, this/last season, 5-season median
function flowChart(svg, y0, cur, prev, mid, band) {
  const NS = 'http://www.w3.org/2000/svg'; svg.innerHTML = '';
  const W = 900, H = 200, pl = 50, pr = 14, pt = 12, pb = 26;
  const base = Date.UTC(y0, 9, 1), end = Date.UTC(y0 + 1, 8, 30);
  const x = t => pl + (t - base) / (end - base) * (W - pl - pr);
  const all = cur.concat(prev, mid, band.map(b => [b[0], b[2]]), band.map(b => [b[0], b[1]])).map(p => p[1]).filter(v => v > 0);
  const lo = Math.pow(10, Math.floor(Math.log10(Math.max(1, Math.min(...all))))), hi = Math.pow(10, Math.ceil(Math.log10(Math.max(...all) * 1.15)));
  const y = v => pt + (Math.log10(hi) - Math.log10(Math.max(v, lo))) / (Math.log10(hi) - Math.log10(lo)) * (H - pt - pb);
  const el = (tag, a) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
  for (let d = lo; d <= hi; d *= 10) for (const m of [1, 3]) {
    const v = d * m; if (v > hi) break;
    el('line', { x1: pl, x2: W - pr, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 });
    el('text', { x: pl - 8, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = v >= 1000 ? (v / 1000) + 'k' : v;
  }
  for (let m = 0; m < 12; m++) {
    const t = Date.UTC(y0, 9 + m, 1);
    el('line', { x1: x(t), x2: x(t), y1: pt, y2: H - pb, stroke: 'var(--line)', 'stroke-width': 1 });
    el('text', { x: x(t) + 3, y: H - 8, 'font-size': 12, fill: 'var(--muted)', 'font-family': 'var(--mono)' }).textContent = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(t).slice(0, 3);
  }
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join(' ');
  if (band.length) {
    el('path', { d: path(band.map(b => [b[0], b[2]])) + ' ' + band.slice().reverse().map(b => 'L' + x(b[0]).toFixed(1) + ' ' + y(b[1]).toFixed(1)).join(' ') + ' Z', fill: 'var(--ok)', opacity: .2 });
    el('path', { d: path(band.map(b => [b[0], b[3]])), fill: 'none', stroke: 'var(--ok)', 'stroke-width': 1.25, 'stroke-dasharray': '5 4' });
  }
  if (prev.length) el('path', { d: path(prev), fill: 'none', stroke: 'var(--muted)', 'stroke-width': 1.25, opacity: .7 });
  if (mid.length) el('path', { d: path(mid), fill: 'none', stroke: 'var(--act)', 'stroke-width': 1.75, 'stroke-linejoin': 'round' });
  if (cur.length) {
    el('path', { d: path(cur), fill: 'none', stroke: 'var(--water)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
    const L = cur[cur.length - 1];
    el('circle', { cx: x(L[0]), cy: y(L[1]), r: 4.5, fill: 'var(--water)', stroke: 'var(--panel)', 'stroke-width': 2 });
  }
}

function renderFlowSeason() {
  const F = norm.daily, S = norm.stats;
  $('flowBox').hidden = !F || !F.cur.length;
  if (!F || !F.cur.length) return;
  const y0 = +F.cur0.slice(0, 4), end = Date.UTC(y0 + 1, 8, 30);
  const dayOf = md => Date.UTC(y0 + (+md.slice(0, 2) >= 10 ? 0 : 1), +md.slice(0, 2) - 1, +md.slice(3, 5));   // "MM-DD" -> this season
  const cur = F.cur.map(v => [Date.parse(v[0] + 'T00:00:00Z'), v[1]]);
  const prev = F.prev.map(v => [dayOf(v[0].slice(5)), v[1]]).filter(p => p[0] <= end);
  const sm = pts => pts.map((p, i) => { const w = pts.slice(Math.max(0, i - 3), i + 4); return [p[0], w.reduce((a, q) => a + q[1], 0) / w.length]; });
  const mid = sm(Object.keys(F.mid).map(k => [dayOf(k), F.mid[k]]).filter(p => p[0] <= end).sort((a, b) => a[0] - b[0]));
  const band = [];
  if (S) for (let t = Date.UTC(y0, 9, 1); t <= end; t += 864e5) { const d = new Date(t), r = S[(d.getUTCMonth() + 1) + '-' + d.getUTCDate()]; if (r) band.push([t, r.p25, r.p75, r.p50]); }
  flowChart($('flowSeason'), y0, cur, prev, mid, band);
  const [ld, lq] = F.cur[F.cur.length - 1], md = +ld.slice(5, 7), dd = +ld.slice(8, 10), r = S && S[md + '-' + dd];
  $('flowV').innerHTML = Math.round(lq).toLocaleString('en-US') + '<small>cfs, daily average</small>';
  $('flowS').textContent = 'on ' + fmtMon.format(Date.parse(ld + 'T12:00:00Z')) + (r ? ' · normal ' + cfs(r.p50) + ' cfs (middle half ' + cfs(r.p25) + '–' + cfs(r.p75) + ')' : '');
  $('flowKeyMid').textContent = 'Middle of ' + F.midLabel + ' seasons';
}

function renderSnow() {
  const S = norm.snow;
  if (!S || !S.last) {
    $('snow').innerHTML = ''; $('depthBox').hidden = true;
    $('snowV').innerHTML = '–<small>in</small>';
    $('snowS').textContent = norm.err.snow ? 'Snowpack data unavailable right now (' + norm.err.snow + ').' : 'Loading…';
    return;
  }
  const [d, val] = S.last, md = S.lastMed;
  const day = fmtMon.format(Date.parse(d + 'T12:00:00Z'));
  $('snowV').innerHTML = val.toFixed(1) + '<small>in of water</small>';
  const bits = [];
  if (md != null && md >= 1) bits.push(Math.round(val / md * 100) + '% of normal for ' + day + ' (normal ' + md.toFixed(1) + ' in)');
  else if (md != null) bits.push('Normal for ' + day + ' is ' + md.toFixed(1) + ' in, too little for a percentage to mean much');
  if (S.lastYr != null) bits.push('last year on this date: ' + S.lastYr.toFixed(1) + ' in');
  $('snowS').textContent = bits.join(' · ');

  const y0 = +S.cur0.slice(0, 4), end = Date.UTC(y0 + 1, 6, 31);
  const dayOf = md => Date.UTC(y0 + (+md.slice(0, 2) >= 10 ? 0 : 1), +md.slice(0, 2) - 1, +md.slice(3, 5));   // "MM-DD" -> this season
  const cur = pts => pts.map(p => [Date.parse(p[0] + 'T00:00:00Z'), p[1]]);
  const prev = pts => pts.map(p => [dayOf(p[0].slice(5)), p[1]]).filter(p => p[0] <= end);
  const wNorm = Object.keys(S.median).map(k => [dayOf(k), S.median[k]]).filter(p => p[0] <= end).sort((a, b) => a[0] - b[0]);
  const avgPts = o => Object.keys(o).map(k => [dayOf(k), o[k]]).filter(p => p[0] <= end).sort((a, b) => a[0] - b[0]);
  const smooth = pts => pts.map((p, i) => { const w = pts.slice(Math.max(0, i - 3), i + 4); return [p[0], w.reduce((a, q) => a + q[1], 0) / w.length]; });
  $('avgKey').textContent = 'Average of ' + S.avgLabel + ' seasons';
  seasonChart($('snow'), y0, cur(S.cur), prev(S.prev), wNorm, S.peak ? [Date.UTC(y0 + 1, S.peak.month - 1, S.peak.day), S.peak.value] : null, 1, avgPts(S.avg));

  const dp = S.depth;
  $('depthBox').hidden = !dp;
  if (!dp) return;
  // daily medians jump around, so the normal is smoothed with a centred 7-day average (fewer days at the ends)
  const raw = [];
  for (let t = Date.UTC(y0, 9, 1); t <= end; t += 864e5) { const dt = new Date(t); raw.push([t, SNWD_MEDIAN[dt.getUTCMonth()][dt.getUTCDate() - 1]]); }
  const dNorm = raw.map((p, i) => { const w = raw.slice(Math.max(0, i - 3), i + 4); return [p[0], w.reduce((a, q) => a + q[1], 0) / w.length]; });
  const atDate = dNorm.find(p => p[0] === Date.parse(dp.date + 'T00:00:00Z'));
  const nrm = atDate ? Math.round(atDate[1]) : dp.normal;
  $('depthV').innerHTML = dp.value + '<small>in deep</small>';
  $('snowD').textContent = 'on ' + fmtMon.format(Date.parse(dp.date + 'T12:00:00Z')) + ' · normal about ' + nrm + ' in' + (dp.lastYr != null ? ' · last year on this date: ' + dp.lastYr + ' in' : '');
  const dPk = dNorm.reduce((m, p) => (p[1] > m[1] ? p : m), dNorm[0]);
  seasonChart($('depth'), y0, cur(dp.cur), prev(dp.prev), dNorm, dPk, 0, smooth(avgPts(dp.avg)));
}

// ---------- snow map: NOAA NOHRSC snow depth or NASA satellite photo over USGS topo, with nearby SNOTEL stations ----------
// Leaflet and the map tiles only load when the card scrolls near the screen.
// ---------- avalanche danger: CAIC ratings as relayed by the national avalanche.org map feed ----------
// CAIC merges neighbouring zones that share a rating, so the areas change day to day; each is described by the places inside it.
const AVY = (() => {
  const URL = 'https://api.avalanche.org/v2/public/products/map-layer/CAIC';
  const LEVELS = [   // North American Public Avalanche Danger Scale
    [1, 'Low', '#50b848', '#14231f'], [2, 'Moderate', '#fff200', '#14231f'], [3, 'Considerable', '#f7941e', '#14231f'],
    [4, 'High', '#ed1c24', '#ffffff'], [5, 'Extreme', '#231f20', '#ffffff']
  ];
  const PLACES = [['Wolf Creek Pass', 37.48, -106.80], ['Silverton', 37.81, -107.66], ['Telluride', 37.94, -107.81], ['Ouray', 38.02, -107.67],
    ['Crested Butte', 38.87, -106.99], ['Aspen', 39.19, -106.82], ['Monarch Pass', 38.50, -106.33], ['Cuchara', 37.38, -105.10],
    ['Breckenridge', 39.48, -106.05], ['Leadville', 39.25, -106.29], ['Vail', 39.64, -106.37], ['Loveland Pass', 39.66, -105.88],
    ['Berthoud Pass', 39.80, -105.78], ['Cameron Pass', 40.52, -105.89], ['Rabbit Ears Pass', 40.39, -106.61], ['Grand Mesa', 39.03, -108.03],
    ['Independence Pass', 39.11, -106.56], ['Cumbres Pass', 37.02, -106.45], ['Purgatory', 37.63, -107.82], ['Red Mountain Pass', 37.90, -107.71]];
  let p = null;
  const rings = f => !f.geometry ? [] : f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map(q => q[0]) : [];
  function inRing(x, y, r) { let c = false; for (let i = 0, k = r.length - 1; i < r.length; k = i++) { const [xi, yi] = r[i], [xk, yk] = r[k]; if ((yi > y) !== (yk > y) && x < (xk - xi) * (y - yi) / (yk - yi) + xi) c = !c; } return c; }
  const contains = (f, la, lo) => rings(f).some(r => inRing(lo, la, r));
  const level = n => LEVELS.find(l => l[0] === n) || null;
  // the feed's times have no zone marker
  const when = s => s ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z') : NaN;
  function load() {
    if (!p) p = getText(URL).then(t => {
      const j = JSON.parse(t);
      for (const f of j.features || []) f.properties._places = PLACES.filter(([n, la, lo]) => contains(f, la, lo)).map(x => x[0]);
      return j;
    });
    return p;
  }
  function popup(pr) {
    const lv = level(pr.danger_level);
    const lines = ['<b>' + (lv ? 'Danger: ' + lv[1] + ' (' + lv[0] + ' of 5)' : 'No rating') + '</b>'];
    if (pr.warning && pr.warning.product) lines.push('<b style="color:#c0392b">Avalanche warning in effect</b>');
    if (pr.travel_advice) lines.push(pr.travel_advice);
    if (pr._places && pr._places.length) lines.push('<span style="color:#5b6d68">This area includes ' + pr._places.join(', ') + '</span>');
    lines.push('<a href="' + (pr.link || 'https://avalanche.state.co.us/') + '" target="_blank" rel="noopener">Full CAIC forecast →</a>');
    return lines.join('<br>');
  }

  async function renderCard() {
    $('avyBadge').textContent = '…';
    try {
      const j = await load();
      const f = (j.features || []).find(x => contains(x, 37.48, -106.80));
      const pr = f && f.properties, lv = pr && !pr.off_season ? level(pr.danger_level) : null;
      const b = $('avyBadge');
      if (!lv) {
        b.textContent = 'No rating'; b.style.background = 'var(--line)'; b.style.color = 'var(--fg)';
        $('avyAdvice').textContent = 'CAIC has no rating for the Wolf Creek Pass area right now (early or late in the season they may not issue one). Check the CAIC site before heading out.';
      } else {
        b.innerHTML = '<span>' + lv[0] + '</span>' + lv[1]; b.style.background = lv[2]; b.style.color = lv[3];
        $('avyAdvice').textContent = pr.travel_advice || '';
      }
      $('avyWarn').hidden = !(pr && pr.warning && pr.warning.product);
      $('avyWhere').textContent = pr && pr._places.length ? 'Wolf Creek Pass area · the same rating covers ' + pr._places.filter(n => n !== 'Wolf Creek Pass').join(', ') : 'Wolf Creek Pass area';
      const a = pr ? when(pr.start_date) : NaN, z = pr ? when(pr.end_date) : NaN;
      // the feed's times carry no zone, so show only the forecast's day, which is the same whether they are UTC or Denver time
      $('avyAsOf').textContent = isFinite(z) ? 'CAIC forecast for ' + new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short', month: 'short', day: 'numeric' }).format(z - 60e3) + '.' : '';
    } catch (e) {
      $('avyBadge').textContent = '–';
      $('avyAdvice').textContent = 'Avalanche ratings unavailable right now (' + (e.message || e) + '). Check avalanche.state.co.us.';
    }
  }
  function init() {
    $('avyKey').innerHTML = LEVELS.map(l => '<span><i style="background:' + l[2] + '"></i>' + l[0] + ' ' + l[1] + '</span>').join('');
    if ('IntersectionObserver' in window) new IntersectionObserver((es, o) => { if (es.some(e => e.isIntersecting)) { o.disconnect(); renderCard(); } }, { rootMargin: '400px' }).observe($('avy'));
    else renderCard();
  }
  return { load, popup, init, contains, level, when };
})();
if (onPage('avy')) AVY.init();

// Official resort websites (lift status and snow report are on each home page); checked reachable Nov 8 2026
const RESORT_SITE = {
  'Arapahoe Basin': 'https://www.arapahoebasin.com/',
  'Aspen Highlands': 'https://www.aspensnowmass.com/',
  'Angel Fire': 'https://www.angelfireresort.com/',
  'Aspen Mountain': 'https://www.aspensnowmass.com/',
  'Beaver Creek': 'https://www.beavercreek.com/',
  'Breckenridge': 'https://www.breckenridge.com/',
  'Buttermilk': 'https://www.aspensnowmass.com/',
  'Copper Mountain': 'https://www.coppercolorado.com/',
  'Crested Butte': 'https://www.skicb.com/',
  'Echo Mountain': 'https://www.echomtn.com/',
  'Eldora': 'https://www.eldora.com/',
  'Granby Ranch': 'https://www.granbyranch.com/',
  'Keystone': 'https://www.keystoneresort.com/',
  'Loveland': 'https://www.skiloveland.com/',
  'Monarch': 'https://www.skimonarch.com/',
  'Powderhorn': 'https://www.powderhorn.com/',
  'Purgatory': 'https://www.purgatory.ski/',
  'Red River': 'https://www.redriverskiarea.com/',
  'Silverton Mountain': 'https://www.silvertonmountain.com/',
  'Ski Cooper': 'https://www.skicooper.com/',
  'Snowmass': 'https://www.aspensnowmass.com/',
  'Steamboat': 'https://www.steamboat.com/',
  'Sunlight': 'https://www.sunlightmtn.com/',
  'Taos Ski Valley': 'https://www.skitaos.com/',
  'Telluride': 'https://www.tellurideskiresort.com/',
  'Vail': 'https://www.vail.com/',
  'Winter Park': 'https://www.winterparkresort.com/',
  'Wolf Creek': 'https://www.wolfcreekski.com/'
};
const resortLink = n => RESORT_SITE[n] ? '<a class="rs-link" href="' + RESORT_SITE[n] + '" target="_blank" rel="noopener" title="' + n + ' official site: lifts open and snow report">' + n + ' ↗</a>' : n;

const SM = (() => {
  const STATIONS = [   // SNOTEL sites within ~60 km of Pagosa Springs, plus the two by Purgatory (NRCS station list, Nov 2026)
    ['874:CO:SNTL', 'Wolf Creek Summit', 10930, 37.47903, -106.80234, 'top'], ['840:CO:SNTL', 'Upper San Juan', 10140, 37.48563, -106.83528, 'left'],
    ['1325:CO:SNTL', 'Elwood Pass', 11680, 37.40563, -106.64136, 'left'], ['624:CO:SNTL', 'Middle Creek', 11260, 37.61779, -107.03932],
    ['1160:CO:SNTL', 'Weminuche Creek', 10730, 37.51968, -107.32139], ['580:CO:SNTL', 'Lily Pond', 11070, 37.38028, -106.54823],
    ['1058:CO:SNTL', 'Grayback', 11620, 37.47051, -106.5379], ['394:NM:SNTL', 'Chamita', 8360, 36.95606, -106.65723],
    ['843:CO:SNTL', 'Vallecito', 10740, 37.48524, -107.50748], ['839:CO:SNTL', 'Upper Rio Grande', 9370, 37.72172, -107.25971],
    ['431:CO:SNTL', 'Cumbres Trestle', 10030, 37.01877, -106.45275], ['797:CO:SNTL', 'Stump Lakes', 11230, 37.47647, -107.63348, 'left'],
    ['387:CO:SNTL', 'Cascade #2 (near Purgatory)', 8990, 37.65751, -107.80287], ['780:CO:SNTL', 'Spud Mountain (near Purgatory)', 10660, 37.69883, -107.77841]
  ];
  // Colorado ski areas: centre of the ski-area outline in OpenStreetMap, and the nearest active SNOTEL station (NRCS list), Nov 2026
  const RESORTS = [
    ['Arapahoe Basin', 39.6280, -105.8740, '505:CO:SNTL', 'Grizzly Peak', 2.1, 11110], ['Aspen Highlands', 39.1570, -106.8630, '1326:CO:SNTL', 'Castle Peak', 17.5, 11510],
    ['Aspen Mountain', 39.1650, -106.8190, '1326:CO:SNTL', 'Castle Peak', 18.3, 11510], ['Beaver Creek', 39.5990, -106.5370, '1040:CO:SNTL', 'McCoy Park', 0.7, 9500],
    ['Breckenridge', 39.4750, -106.0810, '415:CO:SNTL', 'Copper Mountain', 7.9, 10500], ['Buttermilk', 39.1930, -106.8700, '1326:CO:SNTL', 'Castle Peak', 21.5, 11510],
    ['Copper Mountain', 39.4770, -106.1630, '415:CO:SNTL', 'Copper Mountain', 1.5, 10500], ['Crested Butte', 38.8970, -106.9430, '380:CO:SNTL', 'Butte', 0.9, 10190],
    ['Echo Mountain', 39.6860, -105.5200, '936:CO:SNTL', 'Echo Lake', 7.1, 10660], ['Eldora', 39.9410, -105.5930, '564:CO:SNTL', 'Lake Eldora', 0.6, 9700],
    ['Granby Ranch', 40.0300, -105.9030, '1187:CO:SNTL', 'High Lonesome', 12.6, 10630], ['Keystone', 39.5720, -105.9330, '505:CO:SNTL', 'Grizzly Peak', 9.9, 11110],
    ['Loveland', 39.6780, -105.9110, '602:CO:SNTL', 'Loveland Basin', 0.8, 11410], ['Monarch', 38.5140, -106.3430, '701:CO:SNTL', 'Porphyry Creek', 2.8, 10790],
    ['Powderhorn', 39.0600, -108.1540, '622:CO:SNTL', 'Mesa Lakes', 8.3, 10160], ['Purgatory', 37.6250, -107.8370, '387:CO:SNTL', 'Cascade #2', 4.7, 8990],
    ['Silverton Mountain', 37.8850, -107.6660, '713:CO:SNTL', 'Red Mountain Pass', 4.3, 11060], ['Ski Cooper', 39.3550, -106.2890, '485:CO:SNTL', 'Fremont Pass', 8.3, 11310],
    ['Snowmass', 39.1860, -106.9490, '669:CO:SNTL', 'North Lost Trail', 20.6, 9190], ['Steamboat', 40.4560, -106.7700, '457:CO:SNTL', 'Dry Lake', 8.7, 8240],
    ['Sunlight', 39.3910, -107.3400, '618:CO:SNTL', 'McClure Pass', 29.4, 8760], ['Telluride', 37.9120, -107.8400, '1344:CO:SNTL', 'Alta Lakes', 2.5, 11290],
    ['Vail', 39.6000, -106.3470, '842:CO:SNTL', 'Vail Mountain', 3.4, 10290], ['Winter Park', 39.8710, -105.7830, '1186:CO:SNTL', 'Fool Creek', 7.3, 11130],
    ['Wolf Creek', 37.4640, -106.7840, '874:CO:SNTL', 'Wolf Creek Summit', 2.3, 10930],
    // northern New Mexico (Dec 2026): Taos and Angel Fire from their OpenStreetMap ski-area outlines; Red River has no outline there,
    // so its base-area point is used. Nearest active SNOTEL from the NRCS station list.
    ['Angel Fire', 36.3795, -105.2470, '1170:NM:SNTL', 'Palo', 8.1, 9330], ['Red River', 36.7061, -105.4126, '715:NM:SNTL', 'Red River Pass #2', 6.4, 9840],
    ['Taos Ski Valley', 36.5790, -105.4509, '1168:NM:SNTL', 'Taos Powderhorn', 0.6, 11020]
  ];
  const CO_BOUNDS = [[36.3, -109.06], [41.0, -102.04]];   // Colorado plus the northern New Mexico ski areas
  const NOAA = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer';
  const SAT = ['MODIS_Terra_CorrectedReflectance_TrueColor', 'VIIRS_NOAA20_CorrectedReflectance_TrueColor'];
  const gibs = (layer, day) => 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/' + layer + '/default/' + day + '/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg';
  const DEPTH_KEY = [['1–2', '#abc1bf'], ['2–4', '#66c1c4'], ['4–10', '#63a9cb'], ['10–20', '#5079c8'], ['20–39', '#3c3fc2'], ['39–59', '#5720c3'], ['59–98', '#7d01bb'], ['98+', '#b404b1']];
  const isoDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t);
  const dayLabel = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(Date.parse(iso + 'T12:00:00Z'));
  let noaaStamp = '', map = null, avyLayer = null, localBounds = null, unit = 'depth', stnLabels = [], noaaLayer = null, satLayer = null, mode = 'depth', satDay = null, satLayerName = SAT[0], started = false;

  const loadCss = href => new Promise(res => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.onload = res; l.onerror = res; document.head.append(l); });
  const loadJs = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('couldn’t load the map library')); document.head.append(s); });
  const msg = t => { $('smMsg').textContent = t; };

  // A satellite day counts as available when its centre tile isn't the tiny blank GIBS returns before the pass is processed.
  async function satAvailable(layer, day) {
    try { const r = await fetch(gibs(layer, day).replace('{z}/{y}/{x}', '9/197/100'), { cache: 'no-store' }); return r.ok && (await r.blob()).size > 2500; } catch (e) { return false; }
  }
  async function pickSatDay(start, dir) {   // walk from `start` in direction dir (-1 back) up to 10 days to the nearest clear-of-blank day
    for (let i = 0; i < 10; i++) {
      const d = isoDay(Date.parse(start + 'T12:00:00Z') + dir * i * 864e5);
      if (d > isoDay(Date.now())) break;
      for (const L of SAT) if (await satAvailable(L, d)) return { day: d, layer: L };
    }
    return null;
  }

  async function start() {
    if (started) return; started = true;
    msg('Loading map…');
    try {
      await Promise.all([loadCss('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'), loadJs('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js')]);
    } catch (e) { msg('Map unavailable: ' + e.message + '.'); return; }
    map = L.map('smap', { scrollWheelZoom: false, zoomSnap: 1, attributionControl: true });   // whole zoom steps: tiles are never stretched by an odd amount, so no seams
    localBounds = L.latLngBounds(STATIONS.map(s => [s[3], s[4]]).concat([[37.2694, -107.0098], [37.2753, -107.8801]]));
    localView();
    // labels by zoom: resort names only when zoomed in; station and town labels hidden at state scale
    const zoomClass = () => { const z = map.getZoom(), el = $('smap'); el.classList.toggle('sm-far', z < 7); el.classList.toggle('sm-near', z >= 10); };
    map.on('zoomend', zoomClass); zoomClass();
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 13, minZoom: 5, className: 'sm-base', attribution: 'USGS The National Map' }).addTo(map);
    const Noaa = L.TileLayer.extend({ getTileUrl(c) {
      const ts = this.getTileSize(), P = p => L.CRS.EPSG3857.project(this._map.unproject(p, c.z));
      const a = P([c.x * ts.x, c.y * ts.y]), b = P([(c.x + 1) * ts.x, (c.y + 1) * ts.y]);
      return NOAA + '/export?bbox=' + [a.x, b.y, b.x, a.y].map(v => v.toFixed(1)).join(',') + '&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:0&f=image' + (noaaStamp ? '&_=' + noaaStamp : '');   // stamp = NOAA analysis time, so a new analysis means fresh tiles
    } });
    noaaLayer = new Noaa('', { opacity: 0.72, maxZoom: 13, attribution: 'NOAA NOHRSC snow analysis' });
    // Towns; the ones north of the stations only show when you zoom out or pan, so the starting view stays uncluttered
    for (const [n, la, lo, dir] of [['Pagosa Springs', 37.2694, -107.0098], ['Durango', 37.2753, -107.8801], ['Silverton', 37.8119, -107.6645], ['Ouray', 38.0228, -107.6714], ['Telluride', 37.9375, -107.8123], ['South Fork', 37.6697, -106.6400, 'right']])   // Wolf Creek Summit station marks the pass
      L.circleMarker([la, lo], { radius: 4, color: '#14231f', weight: 1.5, fillColor: '#ffffff', fillOpacity: 1 }).addTo(map).bindTooltip(n, { permanent: true, direction: dir || 'left', className: 'sm-town', offset: [dir === 'right' ? 6 : -6, 0] });
    setMode(mode);
    loadStations();
    loadNoaaTime(); setInterval(() => { if (!document.hidden) loadNoaaTime(); }, 30 * 60e3);
    // satellite day: today if processed, else the latest earlier day
    pickSatDay(isoDay(Date.now()), -1).then(p => { if (p) { satDay = p.day; satLayerName = p.layer; } else satDay = isoDay(Date.now() - 864e5); if (mode === 'sat') setMode('sat'); renderSatBar(); });
  }

  async function loadNoaaTime() {
    try {
      const j = JSON.parse(await getText(NOAA + '/2/query?where=1%3D1&outFields=idp_validtime&returnGeometry=false&f=json'));
      const t = j.features && j.features[0] && j.features[0].attributes.idp_validtime;
      if (t) {
        $('smNoaaTime').textContent = 'NOAA analysis valid ' + fmtTime.format(t) + '.';
        // NOAA swaps in a new analysis a few times a day and can hand out blank tiles while it does; refetch when the analysis time changes
        if (String(t) !== noaaStamp) { const first = !noaaStamp; noaaStamp = String(t); if (!first && noaaLayer) noaaLayer.redraw(); }
      }
    } catch (e) { $('smNoaaTime').textContent = ''; }
  }

  async function loadStations() {
    const end = isoDay(Date.now()), begin = isoDay(Date.now() - 6 * 864e5);
    try {
      const trips = [...new Set(STATIONS.map(s => s[0]).concat(RESORTS.map(r => r[3])))];
      const j = JSON.parse(await getText('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=' + trips.join(',') + '&elements=WTEQ,SNWD&duration=DAILY&beginDate=' + begin + '&endDate=' + end + '&centralTendencyType=MEDIAN'));
      const latest = trip => { const s = j.find(x => x.stationTriplet === trip); if (!s) return {}; const W = s.data.find(e => e.stationElement && e.stationElement.elementCode === 'WTEQ'), D = s.data.find(e => e.stationElement && e.stationElement.elementCode === 'SNWD'); return { w: W && W.values.filter(v => typeof v.value === 'number').pop(), d: D && D.values.filter(v => typeof v.value === 'number' && v.value >= 0).pop() }; };
      const readingLines = (w, d) => {
        const lines = [];
        if (w) {
          lines.push('Water in the snow: <b>' + w.value.toFixed(1) + ' in</b> (' + dayLabel(w.date) + ')');
          if (typeof w.median === 'number' && w.median >= 1) lines.push(Math.round(w.value / w.median * 100) + '% of normal (' + w.median.toFixed(1) + ' in)');
          else if (typeof w.median === 'number') lines.push('Normal for the date: ' + w.median.toFixed(1) + ' in');
          else lines.push('Station too new for an NRCS normal');
        }
        if (d) lines.push('Snow depth: <b>' + d.value + ' in</b>');
        return lines;
      };
      for (const [trip, name, elev, la, lo, dir] of STATIONS) {
        const { w, d } = latest(trip);
        if (!w && !d) continue;
        const lines = ['<b>' + name + '</b> · ' + elev.toLocaleString('en-US') + ' ft'].concat(readingLines(w, d));
        const pre = trip === '874:CO:SNTL' ? 'Wolf Creek ' : '';
        const text = u => pre + (u === 'depth' ? (d ? d.value + '″ deep' : 'no depth') : (w ? w.value.toFixed(1) + '″ water' : 'no water'));
        const m = L.circleMarker([la, lo], { radius: 6, color: '#14231f', weight: 2, fillColor: '#f6c344', fillOpacity: 1 }).addTo(map)
          .bindTooltip(text(unit), { permanent: true, direction: dir || 'right', className: 'sm-stn', offset: dir === 'left' ? [-6, 0] : dir === 'top' ? [0, -6] : [6, 0] })
          .bindPopup(lines.join('<br>'));
        stnLabels.push([m, text]);
      }
      const icon = L.divIcon({ className: 'sm-resort', html: '<i></i>', iconSize: [14, 14], iconAnchor: [7, 7] });
      map.attributionControl.addAttribution('Ski areas © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · NRCS SNOTEL');
      for (const [name, la, lo, trip, sname, km, elev] of RESORTS) {
        const { w, d } = latest(trip);
        const lines = ['<b>' + name + '</b> ski area', RESORT_SITE[name] ? '<a href="' + RESORT_SITE[name] + '" target="_blank" rel="noopener">Is it open? Lifts &amp; snow report on the official site →</a>' : '', 'Nearest SNOTEL: ' + sname + ', ' + km + ' km away, ' + elev.toLocaleString('en-US') + ' ft'].concat(readingLines(w, d));
        if (!w && !d) lines.push('No recent reading from that station');
        for (let i = lines.length - 1; i >= 0; i--) if (!lines[i]) lines.splice(i, 1);
        if (km > 15) lines.push('<i>That station is ' + Math.round(km) + ' km away, so treat it as a rough guide for this resort.</i>');
        L.marker([la, lo], { icon, zIndexOffset: -100 }).addTo(map)
          .bindTooltip(name, { permanent: true, direction: 'right', className: 'sm-res', offset: [7, 0] })
          .bindPopup(lines.join('<br>'));
      }
      setUnit(unit);
    } catch (e) { $('smStn').textContent = 'Station readings unavailable right now (' + (e.message || e) + ').'; }
  }

  // Pagosa-area view: fit every local station on wide screens; on phones one zoom step closer, centred on Pagosa and Wolf Creek
  function localView() {
    if ($('smap').clientWidth < 600) map.setView([37.40, -106.95], 8);
    else map.fitBounds(localBounds, { paddingTopLeft: [90, 40], paddingBottomRight: [40, 20] });   // room for the town labels on the left
  }
  function setUnit(u) {
    unit = u;
    for (const b of document.querySelectorAll('#smUnits button')) b.setAttribute('aria-pressed', String(b.dataset.u === u));
    for (const [m, text] of stnLabels) m.setTooltipContent(text(u));
    $('smStn').textContent = 'Yellow dots: NRCS SNOTEL stations, labelled with ' + (u === 'depth' ? 'snow depth on the ground' : 'inches of water in the snow') + '. Blue squares: ski areas (names show when you zoom in). Tap any of them for both numbers and the normal. SNOTEL depth is natural, ungroomed snow at the station, so it won’t match a resort’s reported base exactly.';
  }
  function setMode(m) {
    mode = m;
    for (const b of document.querySelectorAll('#smModes button')) b.setAttribute('aria-pressed', String(b.dataset.m === m));
    $('smKey').hidden = m !== 'depth'; $('smSatBar').hidden = m !== 'sat'; $('avyKey').hidden = m !== 'avy';
    if (!map) return;
    if (avyLayer && m !== 'avy') map.removeLayer(avyLayer);
    if (m === 'depth') { if (satLayer) map.removeLayer(satLayer); noaaLayer.addTo(map); msg(''); }
    else if (m === 'avy') {
      map.removeLayer(noaaLayer); if (satLayer) map.removeLayer(satLayer);
      if (avyLayer) avyLayer.addTo(map);
      else { msg('Loading avalanche ratings…'); AVY.load().then(j => {
        avyLayer = L.geoJSON(j, { style: f => ({ color: '#333', weight: 1, fillColor: f.properties.off_season ? '#999' : (f.properties.color || '#999'), fillOpacity: .45 }), onEachFeature: (f, l) => l.bindPopup(AVY.popup(f.properties)), attribution: 'Avalanche danger: CAIC via avalanche.org' });
        avyLayer.eachLayer(l => l.bringToBack && l.bringToBack());
        if (mode === 'avy') avyLayer.addTo(map); msg('');
      }).catch(e => msg('Avalanche ratings unavailable: ' + (e.message || e))); }
    }
    else {
      map.removeLayer(noaaLayer);
      if (satLayer) map.removeLayer(satLayer);
      if (satDay) { satLayer = L.tileLayer(gibs(satLayerName, satDay), { maxNativeZoom: 9, maxZoom: 13, className: 'sm-base', attribution: 'NASA GIBS / ' + (satLayerName.startsWith('MODIS') ? 'MODIS Terra' : 'VIIRS NOAA-20') }).addTo(map); msg(''); }
      else msg('Finding the latest satellite pass…');
    }
    renderSatBar();
  }
  function renderSatBar() {
    $('smDay').textContent = satDay ? dayLabel(satDay) : '…';
    $('smNext').disabled = !satDay || satDay >= isoDay(Date.now());
  }
  async function stepDay(dir) {
    if (!satDay) return;
    const want = isoDay(Date.parse(satDay + 'T12:00:00Z') + dir * 864e5);
    if (want > isoDay(Date.now())) return;
    msg('Loading ' + dayLabel(want) + '…');
    const p = await pickSatDay(want, dir);
    if (p) { satDay = p.day; satLayerName = p.layer; setMode('sat'); } else msg('No satellite image found for that day.');
  }

  function init() {
    $('smKey').innerHTML = DEPTH_KEY.map(([t, c]) => '<span><i style="background:' + c + '"></i>' + t + '</span>').join('') + '<span class="u">inches of snow</span>';
    for (const b of document.querySelectorAll('#smModes button')) b.addEventListener('click', () => setMode(b.dataset.m));
    for (const b of document.querySelectorAll('#smViews button')) b.addEventListener('click', () => {
      for (const x of document.querySelectorAll('#smViews button')) x.setAttribute('aria-pressed', String(x === b));
      if (!map) return;
      if (b.dataset.v === 'co') map.fitBounds(CO_BOUNDS, { padding: [10, 10] }); else localView();
    });
    for (const b of document.querySelectorAll('#smUnits button')) b.addEventListener('click', () => setUnit(b.dataset.u));
    $('smPrev').addEventListener('click', () => stepDay(-1)); $('smNext').addEventListener('click', () => stepDay(1));
    setMode('depth');
    if ('IntersectionObserver' in window) new IntersectionObserver((es, o) => { if (es.some(e => e.isIntersecting)) { o.disconnect(); start(); } }, { rootMargin: '400px' }).observe($('snowmap'));
    else start();
  }
  return { init, resorts: RESORTS };
})();
if (onPage('snowmap')) SM.init();
// ---------- powder board: Colorado ski areas ranked by SNOTEL snow depth, recent depth gain, and the NWS 3-day snowfall forecast ----------
// Loads only when the card scrolls near the screen (25 NWS forecast grids + one SNOTEL request).
const PB = (() => {
  // NWS forecast grid square for each ski area (office/x,y from api.weather.gov/points, Nov 2026)
  const GRID = {
    'Arapahoe Basin': 'BOU/32,59', 'Aspen Highlands': 'GJT/155,101', 'Aspen Mountain': 'GJT/156,101', 'Beaver Creek': 'GJT/168,119', 'Breckenridge': 'BOU/24,53',
    'Buttermilk': 'GJT/155,102', 'Copper Mountain': 'BOU/21,53', 'Crested Butte': 'GJT/151,89', 'Echo Mountain': 'BOU/44,60', 'Eldora': 'BOU/43,72',
    'Granby Ranch': 'BOU/32,77', 'Keystone': 'BOU/30,56', 'Loveland': 'BOU/31,61', 'Monarch': 'PUB/35,81', 'Powderhorn': 'GJT/109,100',
    'Purgatory': 'GJT/114,35', 'Silverton Mountain': 'GJT/121,46', 'Ski Cooper': 'GJT/175,108', 'Snowmass': 'GJT/152,102', 'Steamboat': 'GJT/163,159',
    'Sunlight': 'GJT/139,113', 'Telluride': 'GJT/115,48', 'Vail': 'GJT/174,119', 'Winter Park': 'BOU/36,70', 'Wolf Creek': 'PUB/16,35',
    'Angel Fire': 'ABQ/154,174', 'Red River': 'ABQ/149,189', 'Taos Ski Valley': 'ABQ/147,184'   // Albuquerque NWS office, Dec 2026
  };
  const SORTS = [['depth', 'Deepest'], ['new24', 'New, 24 h'], ['new72', 'New, 3 days'], ['fc', 'Coming, 3 days'], ['fc7', 'Coming, 7 days']];
  let dayNames = [], rows = [], sortKey = 'depth', started = false, snotelDay = null, fcIssued = null;
  // Resorts' own snow reports (base depth as the resort posts it), saved by scripts/resort_snow.py with each forecast run
  let resortSnow = null;
  const RS_URL = ['https://raw.githubusercontent.com/elwood67/san-juan-river/main/resort-snow.json', 'resort-snow.json'];
  async function loadResortSnow() {
    for (const u of RS_URL) {
      try { const j = JSON.parse(await getText(u + '?t=' + Math.floor(Date.now() / 6e5))); if (j && j.resorts) { resortSnow = j; return; } } catch (e) { /* next source */ }
    }
  }
  const MD = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  function resortLine(name) {
    const j = resortSnow, r = j && j.resorts && j.resorts[name];
    if (!r || typeof r.base !== 'number' || !(Date.now() - Date.parse(j.checked) < 36 * 36e5)) return '';
    const rep = r.reported ? Date.parse(r.reported + 'Z') : null;   // the resort's own local date and time, read as-is; only the day is shown
    const ageD = rep != null ? (Date.now() - 7 * 36e5 - rep) / 864e5 : null;
    if (ageD != null && ageD > 7) return '';   // a report over a week old is likely last season's or a closed resort
    const v = r.base + (typeof r.base_hi === 'number' && r.base_hi !== r.base ? '–' + r.base_hi : '') + '″';
    const when = rep != null ? (ageD > 3 ? '<i>report from ' + MD.format(rep) + '</i>' : MD.format(rep)) : 'checked ' + new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric', minute: '2-digit' }).format(Date.parse(j.checked)).toLowerCase();
    return '<span class="pb-res">Resort report: <b>' + v + '</b> ' + (r.label === 'Midway' ? 'midway' + (typeof r.summit === 'number' ? ', ' + r.summit + '″ summit' : '') : 'base') +
      ' <small>· ' + when + '</small></span>';
  }
  // "Weather" button: the NWS 7-day forecast for the ski area's own grid square, fetched the first time it's opened
  const wxOpen = new Set(), wxCache = {};
  function wxPanel(r) {
    const c = wxCache[r.name], page = 'https://forecast.weather.gov/MapClick.php?lat=' + r.la + '&lon=' + r.lo;
    if (!c) return '<div class="pb-dim">Loading the NWS forecast for ' + r.name + '…</div>';
    if (c.err) return '<div class="pb-dim">Couldn\'t load the NWS forecast (' + wxEsc(c.err) + '). <a href="' + page + '" target="_blank" rel="noopener">Open it on weather.gov</a>.</div>';
    const P = c.periods, ft = c.elev != null ? Math.round(c.elev * 3.281 / 10) * 10 : null;
    const cw = r.name === 'Wolf Creek' && wxAiData && wxAiData.wolf_creek ? wxAiData.wolf_creek : null;
    const rng = x => inch(x.best) + '″' + (x.high > 0 && x.high !== x.best ? ' (' + inch(x.low) + '–' + inch(x.high) + '″)' : '');
    return (cw ? '<div class="pb-wxai"><div class="eyebrow">Claude\'s call · AI estimate</div><b>' + wxEsc(cw.headline) + '</b><br>New snow: ' + rng(cw.snow.next24) + ' next 24 h, ' +
        rng(cw.snow.next48) + ' next 48 h · ' + wxEsc(cw.confidence) + ' confidence. ' + wxEsc(cw.summary) + ' <a href="weather.html#sec-weather">More on the Weather &amp; Roads page</a>.</div>' : '') +
      '<div class="pb-wx-h">' + r.name + ' forecast' + (ft ? ' <span>· NWS forecast square at about ' + ft.toLocaleString('en-US') + ' ft</span>' : '') + '</div>' +
      '<div class="wx-days">' + wxDayTiles(P, true) + '</div>' +
      '<details class="wx-det"><summary>Forecast in words</summary>' + P.map(p => '<p><b>' + wxEsc(p.name) + ':</b> ' + wxEsc(p.detailedForecast) + '</p>').join('') + '</details>' +
      '<p class="cap">National Weather Service' + (c.up ? ', updated ' + fmtTime.format(Date.parse(c.up)) : '') + '. <a href="' + page + '" target="_blank" rel="noopener">Full forecast on weather.gov</a>.</p>';
  }
  async function toggleWx(name) {
    if (wxOpen.has(name)) { wxOpen.delete(name); render(); return; }
    wxOpen.add(name); render();
    if (wxCache[name] && !wxCache[name].err) return;
    try {
      const f = JSON.parse(await getText('https://api.weather.gov/gridpoints/' + GRID[name] + '/forecast')).properties;
      if (!f || !Array.isArray(f.periods) || !f.periods.length) throw new Error('no forecast periods');
      wxCache[name] = { periods: f.periods, up: f.updateTime || f.updated, elev: f.elevation && f.elevation.value };
    } catch (e) { wxCache[name] = { err: e.message || String(e) }; }
    render();
  }
  const isoDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t);
  const dayLabel = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(Date.parse(iso + 'T12:00:00Z'));
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

  // ISO-8601 duration like PT6H, P1D, P1DT12H -> milliseconds
  function durMs(d) { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d || ''); return m ? ((+m[1] || 0) * 24 * 36e5 + (+m[2] || 0) * 36e5 + (+m[3] || 0) * 6e4) : 0; }
  // Sum NWS snowfallAmount (mm) over [from, to], pro-rating periods that straddle the window -> inches
  function snowInches(sf, from, to) {
    if (!sf || !Array.isArray(sf.values)) return null;
    const mult = /mm$/.test(sf.uom || '') ? 1 / 25.4 : /cm$/.test(sf.uom || '') ? 1 / 2.54 : /m$/.test(sf.uom || '') ? 1000 / 25.4 : null;
    if (mult == null) return null;
    let tot = 0;
    for (const v of sf.values) {
      if (typeof v.value !== 'number') continue;
      const [st, du] = String(v.validTime).split('/'), a = Date.parse(st), b = a + durMs(du);
      if (!(b > a)) continue;
      const ov = Math.max(0, Math.min(b, to) - Math.max(a, from));
      tot += v.value * ov / (b - a);
    }
    return tot * mult;
  }

  // seven Denver-day snowfall totals; flags a forecast that stops short of the last day
  function week(f, edges) {
    if (!f || !f.snowfallAmount) return { fc7: null, days: null, cover: null };
    const days = edges.slice(0, 7).map((a, k) => snowInches(f.snowfallAmount, a, edges[k + 1]));
    const ends = (f.snowfallAmount.values || []).map(v => { const [st, du] = String(v.validTime).split('/'); return Date.parse(st) + durMs(du); });
    const dataEnd = ends.length ? Math.max(...ends) : 0;
    const cover = dataEnd >= edges[7] - 36e5 ? null : Math.max(0, (dataEnd - edges[0]) / 864e5);
    return { fc7: days.reduce((a, b) => a + b, 0), days, cover };
  }
  async function load() {
    if (started) return; started = true;
    $('pbMsg').textContent = 'Loading snow readings and forecasts…';
    const resorts = SM.resorts, trips = [...new Set(resorts.map(r => r[3]))];
    const end = isoDay(Date.now()), begin = addDays(end, -6);
    let j = [];
    try { j = JSON.parse(await getText('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=' + trips.join(',') + '&elements=SNWD&duration=DAILY&beginDate=' + begin + '&endDate=' + end)); }
    catch (e) { $('pbMsg').textContent = 'SNOTEL readings unavailable right now (' + (e.message || e) + ').'; }
    const now = Date.now(), to = now + 72 * 36e5;
    const midnight = iso => [-7, -6].map(h => Date.parse(iso + 'T00:00:00' + (h === -7 ? '-07:00' : '-06:00'))).find(t => new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: '2-digit', hourCycle: 'h23' }).format(t) === '00');
    const today = isoDay(now), edges = [now].concat([1, 2, 3, 4, 5, 6, 7].map(k => midnight(addDays(today, k))));
    dayNames = [0, 1, 2, 3, 4, 5, 6].map(k => k === 0 ? 'Today' : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(Date.parse(addDays(today, k) + 'T12:00:00Z')));
    const [fcs] = await Promise.all([Promise.allSettled(resorts.map(r => getText('https://api.weather.gov/gridpoints/' + GRID[r[0]]).then(t => JSON.parse(t).properties))), loadResortSnow()]);
    rows = resorts.map(([name, la, lo, trip, sname, km], i) => {
      const s = j.find(x => x.stationTriplet === trip), D = s && s.data.find(e => e.stationElement && e.stationElement.elementCode === 'SNWD');
      const vals = D ? D.values.filter(v => typeof v.value === 'number' && v.value >= 0) : [];
      const last = vals[vals.length - 1], at = n => last && vals.find(v => v.date === addDays(last.date, -n));
      const d1 = at(1), d3 = at(3);
      const f = fcs[i].status === 'fulfilled' ? fcs[i].value : null;
      if (f && f.updateTime && (!fcIssued || Date.parse(f.updateTime) < fcIssued)) fcIssued = Date.parse(f.updateTime);   // oldest of the forecasts used
      if (last && (!snotelDay || last.date < snotelDay)) snotelDay = last.date;
      return { name, la, lo, sname, km, depth: last ? last.value : null, date: last ? last.date : null,
        new24: last && d1 ? last.value - d1.value : null, new72: last && d3 ? last.value - d3.value : null,
        fc: f ? snowInches(f.snowfallAmount, now, to) : null, ...week(f, edges) };
    });
    const nf = rows.filter(r => r.fc == null).length;
    $('pbMsg').textContent = nf === rows.length ? 'NWS forecasts unavailable right now.' : '';
    render();
  }

  const fmtNew = v => v == null ? '–' : v >= 2 ? '+' + Math.round(v) + '″' : v <= -2 ? '<span class="pb-dim">settled</span>' : '0″';   // depth sensors wobble ~1″ a day
  const fmtFc = v => v == null ? '–' : v < 0.25 ? '0″' : v < 1 ? '<1″' : Math.round(v) + '″';
  // tiny day-by-day bars; height scales to the snowiest single day on the board (at least 6″)
  function bars(days) {
    if (!days) return '';
    const top = Math.max(6, ...rows.filter(r => r.days).flatMap(r => r.days));
    const tip = days.map((v, k) => dayNames[k] + ' ' + (v < 0.25 ? '0' : v < 1 ? '<1' : Math.round(v)) + '″').join(' · ');
    return '<span class="pb-bars" title="' + tip + '" aria-label="' + tip + '">' + days.map(v => '<i style="height:' + Math.max(v > 0.25 ? 2 : 1, Math.round(v / top * 18)) + 'px' + (v > 0.25 ? '' : ';opacity:.35') + '"></i>').join('') + '</span>';
  }
  function render() {
    for (const b of document.querySelectorAll('#pbSort button')) b.setAttribute('aria-pressed', String(b.dataset.k === sortKey));
    const val = r => r[sortKey] == null ? -Infinity : r[sortKey];
    const sorted = rows.slice().sort((a, b) => val(b) - val(a) || (b.depth || 0) - (a.depth || 0) || a.name.localeCompare(b.name));
    const top = sorted.length && val(sorted[0]) > 0 ? sorted[0] : null;
    $('pbBody').innerHTML = sorted.map((r, i) => '<tr' + (r === top ? ' class="pb-top"' : '') + '><td class="pb-rank">' + (i + 1) + '</td><td class="pb-name">' + resortLink(r.name) + resortLine(r.name) +
      '<span class="pb-stn">' + r.sname + ' · ' + r.km + ' km' + (r.km > 15 ? ' <i>(far, rough guide)</i>' : '') + '</span>' +
      '<button type="button" class="pb-wxb" data-n="' + r.name + '" aria-expanded="' + wxOpen.has(r.name) + '">' + (wxOpen.has(r.name) ? 'Hide weather' : 'Weather') + '</button></td>' +
      '<td>' + (r.depth == null ? '–' : r.depth + '″') + '</td><td>' + fmtNew(r.new24) + '</td><td>' + fmtNew(r.new72) + '</td><td class="pb-fc">' + fmtFc(r.fc) + '</td>' +
      '<td class="pb-fc pb-wk">' + fmtFc(r.fc7) + (r.cover != null ? '<span class="pb-cov" title="NWS forecast only reaches ' + r.cover.toFixed(1) + ' days ahead">*' + r.cover.toFixed(0) + ' d</span>' : '') + bars(r.days) + '</td></tr>' + (wxOpen.has(r.name) ? '<tr class="pb-wxrow"><td colspan="7"><div class="pb-wx">' + wxPanel(r) + '</div></td></tr>' : '')).join('');
    const bits = [];
    if (snotelDay) bits.push('Depth from NRCS SNOTEL daily readings through ' + dayLabel(snotelDay));
    if (fcIssued) bits.push('NWS forecast updated ' + fmtTime.format(fcIssued));
    $('pbAsOf').textContent = bits.join(' · ') + (bits.length ? '.' : '');
  }

  function init() {
    $('pbSort').innerHTML = SORTS.map(([k, t]) => '<button type="button" data-k="' + k + '" aria-pressed="false">' + t + '</button>').join('');
    for (const b of document.querySelectorAll('#pbSort button')) b.addEventListener('click', () => { sortKey = b.dataset.k; render(); });
    $('pbBody').addEventListener('click', e => { const b = e.target.closest('.pb-wxb'); if (b) toggleWx(b.dataset.n); });
    render();
    if ('IntersectionObserver' in window) new IntersectionObserver((es, o) => { if (es.some(e => e.isIntersecting)) { o.disconnect(); load(); } }, { rootMargin: '400px' }).observe($('powder'));
    else load();
  }
  return { init, _snowInches: snowInches, _durMs: durMs };
})();
if (onPage('powder')) PB.init();

/* Storm radar: a Leaflet map centered on Pagosa with the NWS radar mosaic (all nearby radars merged) from NOAA nowCOAST.
   The latest picture shows first. "Last hour" (5-minute frames) and "Last 3 hours" (10-minute frames) are single whole
   pictures from nowCOAST's history; "Next 12 hours" is the HRRR model's simulated radar from Iowa State's tiles.
   Frames load only when a button is pressed; a box shows progress, and the loop starts once its frames are in. */
const RADAR = (() => {
  const HOME = [37.05, -107.45], ZOOM = 7;   // a little west and south of Pagosa, where most storms come from
  // The forecast loop zooms out to this view (Arizona, Utah, New Mexico) so storms can be seen coming; Stop puts the map back.
  const FUT_VIEW = [36.5, -108.9], FUT_ZOOM = 6;
  let before = null;   // the view before the forecast zoomed out
  // Radar: NOAA nowCOAST's NWS radar mosaic (WMS with about 8 hours of history, a picture every few minutes). It is fast and
  // steady; Iowa State's radar service, used before Dec 29 2026, stalled and came back blank at times.
  const NC_RADAR = 'https://nowcoast.noaa.gov/geoserver/observations/weather_radar/wms', NC_LAYER = 'base_reflectivity_mosaic';
  let radarTimes = [];   // the radar picture times NOAA has, oldest first (UTC ms)
  async function radarList() {
    try {
      const x = await getText(NC_RADAR + '?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0');
      const i = x.indexOf('<Name>' + NC_LAYER + '</Name>'), m = i >= 0 && x.slice(i).match(/<Dimension name="time"[^>]*>([^<]*)<\/Dimension>/);
      radarTimes = m ? m[1].split(',').map(Date.parse).filter(Boolean).sort((a, b) => a - b) : [];
    } catch (e) { radarTimes = []; }
    return radarTimes;
  }
  const nearestRadar = t => radarTimes.reduce((b, x) => Math.abs(x - t) < Math.abs(b - t) ? x : b, radarTimes[0]);
  const isoZ = t => new Date(t).toISOString().slice(0, 19) + 'Z';
  const MODES = {
    hour: { label: 'Last hour', step: 5, span: 55, ms: 500 },     // 12 frames from the tile cache
    three: { label: 'Last 3 hours', step: 10, span: 180, ms: 380 }, // 19 frames from the history service
    future: { label: 'Next 12 hours', step: 60, span: 720, ms: 650 }, // HRRR model's simulated radar, hourly frames (13)
  };
  // Future cast: the HRRR computer model's simulated radar (runs every hour, up to 18 h ahead), as IEM tiles. Not a measurement.
  const HRRR = f => 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/hrrr::REFD-F' + String(f).padStart(4, '0') + '-0/{z}/{x}/{y}.png';
  let hrrrInit = null;   // when the model run started (UTC ms), from IEM's metadata
  async function hrrrRun() {
    try { const j = JSON.parse(await getText('https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refd_0000.json')); hrrrInit = Date.parse(j.model_init_utc) || null; }
    catch (e) { hrrrInit = null; }
    return hrrrInit;
  }
  const day = t => new Intl.DateTimeFormat('en-CA', { timeZone: DEN }).format(t);
  const whenF = t => (day(t) === day(Date.now()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: DEN, weekday: 'short' }).format(t) + ' ') + hm(t);
  const ATTR = 'Radar: NWS mosaic via <a href="https://nowcoast.noaa.gov/" target="_blank" rel="noopener">NOAA nowCOAST</a>';
  const ATTR_F = 'Future radar: HRRR via <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">Iowa Environmental Mesonet</a>';
  // Clouds: NOAA nowCOAST's GOES East & West infrared picture (grayscale, day and night, every 5 minutes, about 7 hours kept).
  // Drawn under the radar. In the past loops each frame gets the cloud picture nearest its time; the future loop has none.
  const SAT = 'https://nowcoast.noaa.gov/geoserver/satellite/wms', SAT_OP = 0.65;
  const SAT_ATTR = 'Clouds: NOAA GOES via <a href="https://nowcoast.noaa.gov/" target="_blank" rel="noopener">nowCOAST</a>';
  let clouds = false, satTimes = [], satLive = null;
  try { clouds = localStorage.getItem('prs-clouds') === '1'; } catch (e) { /* no storage: off */ }
  async function satList() {   // the satellite picture times NOAA has, oldest first (UTC ms)
    try {
      const x = await getText(SAT + '?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0');
      const i = x.indexOf('<Name>goes_longwave_imagery</Name>'), m = i >= 0 && x.slice(i).match(/<Dimension name="time"[^>]*>([^<]*)<\/Dimension>/);
      satTimes = m ? m[1].split(',').map(Date.parse).filter(Boolean).sort((a, b) => a - b) : [];
    } catch (e) { satTimes = []; }
    return satTimes;
  }
  const nearestSat = t => satTimes.reduce((b, x) => Math.abs(x - t) < Math.abs(b - t) ? x : b, satTimes[0]);
  const satLayer = t => L.tileLayer.wms(SAT, { layers: 'goes_longwave_imagery', format: 'image/png', transparent: true, opacity: 0, pane: 'rdClouds',
    maxZoom: 11, attribution: SAT_ATTR, ...(t ? { time: new Date(t).toISOString().slice(0, 19) + 'Z' } : {}) });
  // One whole picture of the map view (plus a margin) from a WMS service, instead of a dozen map pieces: far fewer requests,
  // which Iowa State's and NOAA's servers handle better (they slow down bursts of hundreds of requests).
  let cover = null;   // the area the loop's single pictures cover; panning outside it reloads the loop
  function wmsPicture(base, layer, time, pane, attribution) {
    const b = cover, crs = L.CRS.EPSG3857, sw = crs.project(b.getSouthWest()), ne = crs.project(b.getNorthEast());
    const sz = map.getSize().multiplyBy(1.6), k = Math.min(1, 1600 / Math.max(sz.x, sz.y));   // the margin, capped at 1600 px
    const url = base + '?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&STYLES=&SRS=EPSG:3857&FORMAT=image/png&TRANSPARENT=true&LAYERS=' + layer +
      '&BBOX=' + [sw.x, sw.y, ne.x, ne.y].map(v => v.toFixed(0)).join(',') + '&WIDTH=' + Math.round(sz.x * k) + '&HEIGHT=' + Math.round(sz.y * k) +
      '&TIME=' + new Date(time).toISOString().slice(0, 19) + 'Z';
    return L.imageOverlay(url, b, { opacity: 0, pane, interactive: false, attribution });
  }
  const satNote = t => t ? ' · clouds ' + hm(t) : '';
  let map = null, latest = null, stamp = 0, live = null, frames = [], mode = null, timer = null, run = 0;
  const hm = t => new Intl.DateTimeFormat('en-US', { timeZone: DEN, hour: 'numeric', minute: '2-digit' }).format(t).toLowerCase();
  const loadCss = h => new Promise(r => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = h; l.onload = r; l.onerror = r; document.head.append(l); });
  const loadJs = src => new Promise((res, rej) => { if (window.L) return res(); const x = document.createElement('script'); x.src = src; x.onload = res; x.onerror = () => rej(new Error('couldn’t load the map library')); document.head.append(x); });
  const opts = { opacity: 0, maxNativeZoom: 10, maxZoom: 11, pane: 'rdRadar', attribution: ATTR };
  // one past frame: a single whole picture of the view at that radar time
  const frameLayer = t => wmsPicture(NC_RADAR, NC_LAYER, t, 'rdRadar', ATTR);
  const label = t => t ? 'Radar ' + hm(t) + (t === latest ? ' · latest' : '') : 'Latest radar';
  function setButtons(loading) {
    for (const b of document.querySelectorAll('#radar [data-mode]')) {
      const on = b.dataset.mode === mode;
      b.textContent = on ? (loading ? '⏳ Loading… (tap to cancel)' : '■ Stop') : '▶ ' + MODES[b.dataset.mode].label; b.setAttribute('aria-pressed', String(on));
    }
  }
  // the box in the middle of the map while a loop's pictures download
  function loadBox(title, n, total, pct, slow) {
    if (title == null) { $('rdLoad').hidden = true; return; }
    $('rdLoadT').textContent = title;
    $('rdLoadN').textContent = total ? (pct || 0) + '% · ' + n + ' of ' + total + ' frames ready' : '';
    $('rdLoadBar').style.width = (pct || 0) + '%';
    $('rdLoadS').hidden = !slow;
    $('rdLoad').hidden = false;
  }
  function clearFrames() { clearTimeout(timer); for (const f of frames) { map.removeLayer(f.layer); if (f.cloud) map.removeLayer(f.cloud); } frames = []; }
  const latestText = () => label(latest) + (clouds && satLive ? satNote(satTimes[satTimes.length - 1]) : '');
  function showLatest() {
    mode = null; run++; clearFrames(); setButtons(); loadBox(null);
    if (before && map.getZoom() === FUT_ZOOM && map.getCenter().distanceTo(FUT_VIEW) < 5000) map.setView(before[0], before[1], { animate: false });
    before = null;   // if they moved the map during the forecast, leave it where they put it
    if (live) live.setOpacity(0.72);
    if (satLive) satLive.setOpacity(clouds ? SAT_OP : 0);
    $('rdTime').textContent = latestText(); $('rdTime').classList.remove('fut');
  }
  // Progress of one layer, 0 to 1: map pieces done / started for a tiled layer, 0 or 1 for a single picture. Resolves when done
  // (or after 45 s, so a stuck piece can't hold the loop forever).
  function track(layer, onChange, wait = 45000) {
    const p = { frac: 0 };
    p.done = new Promise(res => {
      let started = 0, done = 0, over = false;
      const fin = () => { if (!over) { over = true; p.frac = 1; onChange(); res(); } };
      if (layer instanceof L.ImageOverlay) { layer.once('load error', fin); }
      else {
        layer.on('tileloadstart', () => { started++; });
        layer.on('tileload tileerror', () => { done++; p.frac = started ? Math.min(0.99, done / started) : 0; onChange(); });
        layer.once('load', fin);
      }
      setTimeout(fin, wait);
    });
    return p;
  }
  async function play(key) {
    if (mode === key) return showLatest();   // pressing the playing button stops it
    const M = MODES[key], my = ++run;
    clearFrames(); mode = key; setButtons(true);
    loadBox('Loading the ' + M.label.toLowerCase() + '…', 0, 0);
    if (key !== 'future' && before) { if (map.getZoom() === FUT_ZOOM && map.getCenter().distanceTo(FUT_VIEW) < 5000) map.setView(before[0], before[1], { animate: false }); before = null; }
    if (key === 'future' && !before && map.getZoom() > FUT_ZOOM) { before = [map.getCenter(), map.getZoom()]; map.setView(FUT_VIEW, FUT_ZOOM, { animate: false }); }
    cover = map.getBounds().pad(0.3);
    if (key === 'future') {
      $('rdNote').textContent = 'Finding the latest model run…';
      const init = await hrrrRun();
      if (my !== run) return;
      if (!init) { $('rdNote').textContent = 'The forecast radar isn\'t available right now.'; mode = null; setButtons(); loadBox(null); return; }
      // model minutes from the first 15-minute step after now, every hour, up to 12 h ahead and the model's 18 h limit
      const f0 = Math.ceil((Date.now() - init) / 9e5) * 15, out = [];
      for (let f = Math.max(0, f0); f <= Math.min(1080, f0 + M.span); f += M.step) out.push(f);
      frames = out.map(f => ({ fut: init + f * 6e4, layer: L.tileLayer(HRRR(f) + '?run=' + init, { ...opts, attribution: ATTR_F }).addTo(map) }));
    } else {
      if (!radarTimes.length) await radarList();
      if (my !== run) return;
      if (!radarTimes.length) { $('rdNote').textContent = 'The radar history isn\'t available right now.'; mode = null; setButtons(); loadBox(null); return; }
      const end = radarTimes[radarTimes.length - 1], ts = [];
      for (let m = M.span; m >= 0; m -= M.step) { const t = nearestRadar(end - m * 6e4); if (!ts.includes(t)) ts.push(t); }
      frames = ts.map(t => ({ t, layer: frameLayer(t).addTo(map) }));
      if (clouds && satTimes.length) for (const f of frames) { f.sat = nearestSat(f.t); f.cloud = wmsPicture(SAT, 'goes_longwave_imagery', f.sat, 'rdClouds', SAT_ATTR).addTo(map); }
    }
    const title = 'Loading the ' + M.label.toLowerCase() + '…', t0 = Date.now();
    let slow = false, ready = 0;
    const parts = [];
    const update = () => {
      if (my !== run) return;
      const pct = parts.length ? Math.round(parts.reduce((a, p) => a + p.frac, 0) / parts.length * 100) : 0;
      $('rdNote').textContent = title + ' ' + pct + '%';
      loadBox(title, ready, frames.length, pct, slow);
    };
    const slowTimer = setTimeout(() => { slow = true; update(); }, 12000);
    await Promise.all(frames.map(f => {
      const ps = [track(f.layer, update, key === 'future' ? 25000 : 45000)].concat(f.cloud ? [track(f.cloud, update)] : []);
      parts.push(...ps);
      return Promise.all(ps.map(p => p.done)).then(() => { ready++; update(); });
    }).concat([Promise.resolve(update())]));
    clearTimeout(slowTimer);
    if (my !== run) return;   // stopped or switched while loading
    loadBox(null); setButtons();
    $('rdNote').textContent = key === 'future'
      ? 'Next 12 hours from the HRRR model run of ' + hm(hrrrInit) + ', looping. A forecast, not a measurement.' + (clouds ? ' Clouds aren\'t forecast, so they\'re hidden in this loop.' : '')
      : M.label + ', looping. Drag to move; pinch or + / − to zoom.';
    if (live) live.setOpacity(0);
    if (satLive) satLive.setOpacity(0);
    const step = i => {
      if (my !== run) return;
      frames.forEach((f, k) => { f.layer.setOpacity(k === i ? 0.72 : 0); if (f.cloud) f.cloud.setOpacity(k === i ? SAT_OP : 0); });
      const f = frames[i];
      $('rdTime').textContent = f.fut ? 'Forecast ' + whenF(f.fut) + ' · computer model' : label(f.t) + (f.cloud ? satNote(f.sat) : '');
      $('rdTime').classList.toggle('fut', !!f.fut);
      const last = i === frames.length - 1;
      timer = setTimeout(() => step(last ? 0 : i + 1), last ? 1800 : M.ms);
    };
    step(0);
  }
  async function stampLatest() {   // the newest radar picture NOAA has (best effort; without it the map shows NOAA's default, the newest)
    await radarList();
    latest = radarTimes.length ? radarTimes[radarTimes.length - 1] : null;
  }
  async function refresh() {   // every 5 minutes: fresh latest scan; a running loop restarts with new frames
    stamp = Math.floor(Date.now() / 3e5);
    await stampLatest();
    if (live) map.removeLayer(live);
    live = L.tileLayer.wms(NC_RADAR, { ...opts, layers: NC_LAYER, format: 'image/png', transparent: true, opacity: mode ? 0 : 0.72, ...(latest ? { time: isoZ(latest) } : {}) }).addTo(map);
    await refreshClouds();
    // a running loop restarts with new frames, except the forecast: the model only runs hourly and its frames stay good
    if (mode && mode !== 'future') { const k = mode; mode = null; play(k); } else if (!mode) $('rdTime').textContent = latestText();
  }
  async function refreshClouds() {   // the latest cloud picture, when clouds are on
    if (satLive) { map.removeLayer(satLive); satLive = null; }
    if (!clouds) return;
    await satList();
    if (!satTimes.length) { $('rdNote').textContent = 'The cloud pictures aren\'t available right now.'; return; }
    satLive = satLayer(satTimes[satTimes.length - 1]).addTo(map);
    satLive.setOpacity(mode ? 0 : SAT_OP);
  }
  async function toggleClouds() {
    clouds = !clouds;
    try { localStorage.setItem('prs-clouds', clouds ? '1' : '0'); } catch (e) { /* fine */ }
    $('rdClouds').setAttribute('aria-pressed', String(clouds)); $('rdClouds').textContent = clouds ? '☁ Clouds on' : '☁ Clouds';
    await refreshClouds();
    if (mode) { const k = mode; mode = null; play(k); } else $('rdTime').textContent = latestText();
  }
  async function start() {
    try {
      $('rdNote').textContent = 'Loading the radar map…';
      await Promise.all([loadCss('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'), loadJs('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js')]);
      map = L.map('rmap', { center: HOME, zoom: ZOOM, minZoom: 5, maxZoom: 11, scrollWheelZoom: false });
      // drawing order: base map, then clouds, then radar, then town markers
      map.createPane('rdClouds').style.zIndex = 380; map.createPane('rdRadar').style.zIndex = 420;
      map.getPane('rdClouds').style.pointerEvents = map.getPane('rdRadar').style.pointerEvents = 'none';
      let moveT = null;   // a loop of whole pictures only covers the view it was made for; moving well outside it reloads the loop
      map.on('moveend', () => { clearTimeout(moveT); moveT = setTimeout(() => {
        if (mode && cover && frames.some(f => f.layer instanceof L.ImageOverlay || f.cloud) && !cover.contains(map.getBounds())) { const k = mode; mode = null; play(k); }
      }, 700); });
      L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 11, className: 'rm-base', attribution: 'USGS The National Map' }).addTo(map);
      for (const [n, la, lo, dir] of [['Pagosa Springs', 37.2695, -107.0098, 'bottom'], ['Wolf Creek Pass', 37.483, -106.802, 'top'], ['Durango', 37.2753, -107.8801, 'left']])
        L.circleMarker([la, lo], { radius: n === 'Pagosa Springs' ? 6 : 4, color: '#14231f', weight: 2, fillColor: n === 'Pagosa Springs' ? '#f6c344' : '#fff', fillOpacity: 1 })
          .addTo(map).bindTooltip(n, { permanent: true, direction: dir, className: 'rm-town', offset: dir === 'left' ? [-6, 0] : dir === 'top' ? [0, -6] : dir === 'bottom' ? [0, 6] : [6, 0] });
      await refresh();
      $('rdNote').textContent = 'Drag to move; pinch or + / − to zoom.';
      setInterval(() => { if (!document.hidden) refresh(); }, 3e5);
    } catch (e) { $('rdNote').textContent = 'Radar map unavailable right now (' + (e.message || e) + '); use the NWS links below.'; }
  }
  function init() {
    for (const b of document.querySelectorAll('#radar [data-mode]')) b.addEventListener('click', () => { if (map) play(b.dataset.mode); });
    $('rdHome').addEventListener('click', () => { if (map) { before = null; map.setView(HOME, ZOOM); } });
    $('rdClouds').setAttribute('aria-pressed', String(clouds)); $('rdClouds').textContent = clouds ? '☁ Clouds on' : '☁ Clouds';
    $('rdClouds').addEventListener('click', () => { if (map) toggleClouds(); });
    if ('IntersectionObserver' in window) new IntersectionObserver((es, o) => { if (es.some(e => e.isIntersecting)) { o.disconnect(); start(); } }, { rootMargin: '300px' }).observe($('radar'));
    else start();
  }
  return { init };
})();
if (onPage('radar')) RADAR.init();

/* Road cameras: CDOT's public camera images. They load when the section comes into view, then refresh every 2 minutes
   while it's on screen and the tab is visible (each picture is a fresh download, so no refreshing off-screen). */
(function () {
  if (!onPage('cams')) return;
  const imgs = [...document.querySelectorAll('#cams img[data-src]')];
  let shown = false;
  const load = () => { const t = Math.floor(Date.now() / 12e4); for (const i of imgs) i.src = i.dataset.src + '?t=' + t; };
  if ('IntersectionObserver' in window) new IntersectionObserver(es => { shown = es.some(e => e.isIntersecting); if (shown) load(); }, { rootMargin: '200px' }).observe($('cams'));
  else { shown = true; load(); }
  setInterval(() => { if (shown && !document.hidden) load(); }, 12e4);

  // "Watch live": CDOT's live stream (HLS). Browsers that can't play HLS themselves get hls.js (cdnjs). Stops after 3 minutes.
  const loadHls = () => window.Hls ? Promise.resolve() : new Promise((res, rej) => { const x = document.createElement('script'); x.src = 'https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.13/hls.min.js'; x.onload = res; x.onerror = () => rej(new Error('couldn’t load the video player')); document.head.append(x); });
  for (const fig of document.querySelectorAll('#cams figure[data-live]')) {
    const btn = fig.querySelector('.cam-live'), link = fig.querySelector('a');
    let video = null, hls = null, timer = null, note = null;
    const say = t => { if (!note) { note = document.createElement('span'); note.className = 'cam-note'; fig.append(note); } note.textContent = t; };
    const stop = msg => {
      clearTimeout(timer); if (hls) { hls.destroy(); hls = null; }
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video.remove(); video = null; }
      link.hidden = false; btn.textContent = '▶ Watch live'; if (msg) say(msg); else if (note) { note.remove(); note = null; }
    };
    btn.addEventListener('click', async () => {
      if (video) return stop();
      video = document.createElement('video'); video.muted = true; video.playsInline = true; video.controls = true; video.autoplay = true;
      video.setAttribute('aria-label', 'Live video: Wolf Creek Pass, 2.6 miles west of the ski area');
      link.hidden = true; fig.insertBefore(video, link); btn.textContent = '■ Stop live'; say('Connecting to the live camera…');
      try {
        if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = fig.dataset.live;
        else { await loadHls(); if (!window.Hls.isSupported()) throw new Error('this browser can’t play the live video'); hls = new window.Hls(); hls.loadSource(fig.dataset.live); hls.attachMedia(video);
          hls.on(window.Hls.Events.ERROR, (e, d) => { if (d.fatal) stop('The live camera isn’t answering right now; showing the latest picture.'); }); }
        video.addEventListener('playing', () => say('Live from CDOT. Stops by itself after 3 minutes.'), { once: true });
        video.addEventListener('error', () => stop('The live camera isn’t answering right now; showing the latest picture.'), { once: true });
        video.play().catch(() => {});
        timer = setTimeout(() => stop('Stopped after 3 minutes to save data. Tap Watch live to start it again.'), 18e4);
      } catch (e) { stop((e.message || 'Couldn’t start the live video') + '; showing the latest picture.'); }
    });
  }
})();


function msToNext27(now) {
  const m = now.getMinutes() + now.getSeconds() / 60 + now.getMilliseconds() / 60000;
  return ((m < 27 ? 27 : 87) - m) * 60000;
}

$('refresh').addEventListener('click', () => liveRefresh(true));
$('safety').addEventListener('click', e => { if (e.target.closest('summary') && !e.target.closest('a')) $('safety').dataset.userSet = '1'; });

/* Home page: "Right now" tiles, fed by the same data as the full pages. Does nothing on other pages. */
const HOME = (() => {
  const on = onPage('home');
  const set = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };
  function river() {
    if (!on) return;
    const u = snap && snap.usgs;
    if (!u) { set('hmRiverV', '–'); set('hmRiverS', 'No reading right now'); return; }
    const L = u.last;
    set('hmRiverV', ft2(L.stage) + '<small> ft</small> · ' + cfs(L.flow) + '<small> cfs</small>');
    set('hmRiverS', wxEsc($('chip').textContent) + ' · reading ' + wxEsc(ago(L.t)));
    document.getElementById('hmRiver').style.setProperty('--hc', $('chip').style.color || 'var(--line)');
  }
  function wx(a, late) {
    if (!on) return;
    if (!a) {
      set('hmWxV', "Claude's call isn't available right now"); set('hmWxS', 'The NWS forecast is on the Weather &amp; Roads page.');
      set('hmWcV', 'See the Snow &amp; Ski page'); set('hmWcS', ''); return;
    }
    const s = a.snow.next24;
    set('hmWxV', wxEsc(a.headline));
    set('hmWxS', (s.high > 0 ? 'About ' + inch(s.best) + '″ of snow in town in the next 24 h (range ' + inch(s.low) + '–' + inch(s.high) + '″)' : 'No snow expected in town in the next 24 h') +
      (late ? ' · <b>this update is running late</b>' : ''));
    const w = a.wolf_creek;
    if (w && w.snow) {
      const t = w.snow.next24;
      set('hmWcV', wxEsc(w.headline));
      set('hmWcS', t.high > 0 ? 'About ' + inch(t.best) + '″ at the ski area in the next 24 h' : 'No new snow expected at the ski area in the next 24 h');
    } else { set('hmWcV', 'See the Snow &amp; Ski page'); set('hmWcS', ''); }
  }
  function alerts(f) {
    if (!on) return;
    set('hmAlerts', f.map(x => '<a class="wx-alert" href="weather.html#sec-weather"><b>' + wxEsc(x.properties.event || 'Weather alert') + '</b> ' +
      wxEsc((x.properties.headline || '').replace(x.properties.event || '\u0000', '').trim()) + '</a>').join(''));
  }
  return { river, wx, alerts };
})();

/* Skyline from downtown Pagosa Springs (37.2694 N, 107.0098 W, eye 2,193 m), az 280..67 deg in 1-deg steps: highest
   view angle per bearing (far), the same within 8 km (near hills), and the ground height there. From Copernicus 90 m elevation via
   the Open-Meteo elevation API, Dec 2026, with earth curvature and refraction. */
window.SKYLINE = {"az0":280,"step":1,"far":[2.555,2.521,2.417,2.383,2.383,2.486,2.435,2.314,2.452,2.452,2.521,2.624,2.624,2.607,2.435,2.331,2.314,2.176,2.194,2.194,1.952,1.952,1.849,1.849,1.815,1.771,1.822,1.897,1.926,2.002,2.039,2.001,2.011,2.02,2.011,1.954,1.897,1.812,1.824,1.916,2.051,2.068,2.06,1.913,1.811,1.954,1.969,1.999,2.225,2.244,2.318,2.421,2.455,2.801,3.144,3.144,3.144,3.23,3.658,3.658,3.658,3.658,3.375,3.694,3.773,4.176,3.649,3.678,3.836,3.649,3.588,3.388,3.356,3.584,3.317,3.399,3.485,3.811,3.749,4.149,3.721,3.448,3.08,3.01,3.283,3.506,3.456,3.687,3.204,3.182,3.254,3.402,3.638,3.57,3.427,3.849,3.636,3.123,3.009,2.942,2.922,2.955,3.072,2.881,2.563,2.552,2.849,2.539,2.272,2.265,2.406,2.213,2.366,2.366,2.813,2.702,2.624,2.481,2.803,2.71,2.483,2.271,2.09,2.09,2.09,2.287,2.295,2.295,2.411,2.062,2.062,2.108,2.442,2.741,2.729,2.998,3.322,3.535,3.544,3.621,3.616,3.707,3.996,3.639,3.541,3.405,3.275,3.485],"near":[2.555,2.521,2.417,2.383,2.383,2.486,2.435,2.314,2.452,2.452,2.521,2.624,2.624,2.607,2.435,2.331,2.314,2.176,2.194,2.194,1.952,1.952,1.849,1.849,1.815,1.771,1.822,1.897,1.926,1.993,2.039,2.001,2.011,2.02,2.011,1.954,1.897,1.812,1.824,1.916,2.051,2.068,2.06,1.826,1.811,1.954,1.969,1.999,1.901,1.592,1.479,2.37,2.37,2.801,3.144,3.144,3.144,3.144,3.658,3.658,3.658,3.658,2.401,2.401,2.401,2.401,1.374,1.321,1.2,1.306,1.328,1.653,1.562,1.689,1.632,1.732,1.758,1.656,1.656,1.541,1.656,1.732,1.86,1.873,1.809,2.026,2.013,1.86,1.707,1.707,1.528,1.427,1.384,1.367,1.487,1.63,1.57,1.419,1.449,1.404,1.441,1.434,1.517,1.358,1.622,1.441,1.208,1.132,1.183,1.573,1.573,1.97,2.366,2.366,2.813,2.624,2.624,2.469,2.469,2.331,2.125,2.125,2.09,2.09,2.09,2.287,2.295,2.295,2.411,2.062,2.062,1.657,1.644,1.644,1.494,1.375,1.375,1.784,1.784,1.939,2.082,2.21,2.18,2.263,2.09,1.713,1.751,1.826],"h":[2342,2340,2334,2332,2332,2338,2335,2328,2336,2336,2340,2346,2346,2345,2335,2329,2328,2320,2321,2321,2307,2307,2301,2301,2299,2333,2388,2396,2399,3764,2281,2407,2408,2409,2408,2402,2396,2387,2412,2423,2439,2441,2440,2557,2437,2456,2458,2462,2667,2671,2747,2771,2779,2242,2248,2248,2248,3278,2257,2257,2257,2257,3326,3431,3457,3590,3416,3577,3635,3566,3710,3470,3614,3708,3077,3474,3121,3626,3449,3581,3440,3350,3500,3471,3584,3676,3495,3580,3402,3542,3572,3475,3562,3537,3343,3482,3412,3243,2645,2635,3589,3604,3658,3570,3577,3418,3555,3412,2803,3423,3496,3396,2331,2331,2357,3487,2346,3253,3534,3491,3386,3288,2315,2315,2315,2233,2292,2292,2297,2282,2282,2830,2776,2846,2843,2906,2982,3032,3034,3052,3273,3300,3385,3280,3251,3211,3066,3121]};

/* Header banner: the real skyline seen from downtown Pagosa Springs (traced from elevation data, looking
   north-west round to east, ~280° to 110°), under a sky that follows the sun's actual position here:
   day, sunrise/sunset alpenglow, twilight, night with stars. Snow on the high peaks from November to May. */
const SKY = (() => {
  const D = window.SKYLINE;   // {az0, step, far:[deg], near:[deg], h:[m]} filled in below
  const host = document.querySelector('header');
  if (!D || !host) return { draw() {}, river() {} };
  const svgNS = 'http://www.w3.org/2000/svg';
  const W = 1000, Hh = 300, MB = 92;   // banner drawing units; MB = height given to the mountains, the rest is sky
  const MOODS = {
    day:      { sky: ['#5f9fd3', '#a9d0ec', '#e4f1f8'], far: '#7d9db4', near: '#3f5f50', snow: '#f7fafc', ink: '#13222a', stars: 0 },
    glow:     { sky: ['#3b4f86', '#c9748a', '#f6b77e'], far: '#7a5f80', near: '#3a2f4a', snow: '#f7cdbd', ink: '#fff8f2', stars: 0 },
    twilight: { sky: ['#13254a', '#2f4f86', '#6f86b4'], far: '#33456b', near: '#1b2643', snow: '#9fb0d3', ink: '#f2f6ff', stars: 0.35 },
    night:    { sky: ['#060b1c', '#0e1a3a', '#1d2c55'], far: '#141f3a', near: '#0a1124', snow: '#3e4f78', ink: '#eef3ff', stars: 1 },
  };
  function sunAlt(t, lat = 37.2694, lon = -107.0098) {   // degrees above the horizon
    const d = t / 864e5 + 2440587.5 - 2451545.0, r = Math.PI / 180;
    const g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * r, e = (23.439 - 0.00000036 * d) * r;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
    const ha = (gmst * 15 + lon) * r - ra, la = lat * r;
    return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) / r;
  }
  function mood(t) {
    const a = sunAlt(t);
    return a > 7 ? 'day' : a > -3 ? 'glow' : a > -11 ? 'twilight' : 'night';
  }
  // horizontal: whole panorama across the banner; vertical: angles exaggerated so the peaks read at banner size
  // Smooth the sampling steps: nearby hills (like Reservoir Hill, ~1 km out) hit the same sample on several bearings and come out
  // flat-topped, so they get a wide average; the distant peaks only a light one, to keep their shape.
  const smooth = (arr, k) => arr.map((_, i) => { let t = 0, w = 0; for (let j = -k; j <= k; j++) { const v = arr[i + j]; if (v == null) continue; const wt = k + 1 - Math.abs(j); t += v * wt; w += wt; } return t / w; });
  const nearS = smooth(D.near, 3), farS = smooth(D.far, 1).map((a, i) => Math.max(a, nearS[i]));
  D.near = nearS; D.far = farS;
  // Named summits, checked against the terrain: each one's bearing and view angle from downtown, from its published coordinates.
  // Pagosa Peak's true summit (12,658 ft) sits above the traced line, which samples too coarsely to catch it, so it is added back in.
  // Wolf Creek Pass is a low point in the Divide hidden behind nearer ridges, so it is only named as "beyond".
  const PEAKS = [
    { name: 'Pagosa Peak', az: 345.5, ang: 4.67, h: 3858 },
    { name: 'Treasure Mtn', sub: 'Wolf Creek Pass beyond', az: 38.3, ang: 2.96, h: 3613 },
  ];
  const idxOf = az => Math.round(((az - D.az0) % 360 + 360) % 360 / D.step);
  PEAKS.forEach(pk => { const i = idxOf(pk.az); for (let j = -3; j <= 3; j++) { const k = i + j; if (k < 0 || k >= D.far.length) continue;
    const v = pk.ang - Math.abs(j) * 0.32; if (v > D.far[k]) { D.far[k] = v; D.h[k] = Math.max(D.h[k], pk.h - Math.abs(j) * 120); } } });
  const n = D.far.length, lo = Math.min(...D.near, ...D.far), hi = Math.max(...D.far, ...D.near);
  const yOf = a => Hh - 6 - (a - lo) / (hi - lo) * MB;
  const xOf = i => i / (n - 1) * W;
  const ridge = arr => 'M0 ' + Hh + ' ' + arr.map((a, i) => 'L' + xOf(i).toFixed(1) + ' ' + yOf(a).toFixed(1)).join(' ') + ' L' + W + ' ' + Hh + ' Z';
  function snowPath(line, k, f) {   // a band under the skyline wherever the ridge is above the snow line, deeper on the higher peaks
    const top = [], bot = [], per = 35 + 20 * (f || 0), cap = (16 + 10 * (f || 0)) * k;   // after a storm: still deeper higher up, not one even stripe
    D.far.forEach((a, i) => {
      const y = yOf(a), depth = Math.max(0, Math.min(cap, (D.h[i] - line) / per * k));
      top.push(xOf(i).toFixed(1) + ' ' + y.toFixed(1)); bot.push(xOf(i).toFixed(1) + ' ' + (y + depth).toFixed(1));
    });
    return 'M' + top.join(' L') + ' L' + bot.reverse().join(' L') + ' Z';
  }
  function dustPath(f, M) {   // fresh snow on the nearer hills: a thin white edge along their tops
    const top = [], bot = [], th = 2 + 4 * f;
    D.near.forEach((a, i) => { const y = yOf(a); top.push(xOf(i).toFixed(1) + ' ' + y.toFixed(1)); bot.push(xOf(i).toFixed(1) + ' ' + (y + th).toFixed(1)); });
    return '<path d="M' + top.join(' L') + ' L' + bot.reverse().join(' L') + ' Z" fill="' + M.snow + '" opacity="' + (0.45 + 0.4 * f).toFixed(2) + '"/>';
  }
  // Real stars from a catalog (assets/stars.js, fetched only once it's dark), placed where they are from downtown Pagosa
  // right now. Across: compass bearing, the same scale as the mountains, so they rise and set behind the real ridgeline and
  // the North Star sits due north. Up: height above the horizon, squeezed to fit (the banner spans ~150 deg across but only
  // has room for ~70 deg of height, so constellations come out about 4 times flatter than in the sky).
  const ALT_TOP = 70, FAMOUS = new Set(['UMa', 'UMi', 'Cas', 'Cyg', 'Per', 'Leo', 'Gem', 'Ori', 'Lyr', 'Boo']);   // only the well-known ones get names
  const skyY = alt => alt <= hi ? yOf(alt) : yOf(hi) - (alt - hi) / (ALT_TOP - hi) * (yOf(hi) - 4);
  let starsReq = false;
  function needStars() {
    if (window.STARS || starsReq) return;
    starsReq = true;
    const sc = document.createElement('script'); sc.src = 'assets/stars.js?v=' + SITE_V; sc.onload = () => draw(); sc.onerror = () => { starsReq = false; };
    document.head.appendChild(sc);
  }
  function starXY(ra, dec, lst, sl, cl) {
    const r = Math.PI / 180, ha = (lst - ra) * r, sd = Math.sin(dec * r), cd = Math.cos(dec * r);
    const alt = Math.asin(sl * sd + cl * cd * Math.cos(ha)) / r;
    if (alt < 0 || alt > ALT_TOP) return null;
    const az = (Math.atan2(-cd * Math.sin(ha), sd * cl - cd * sl * Math.cos(ha)) / r + 360) % 360;
    const idx = ((az - D.az0) % 360 + 360) % 360 / D.step;
    if (idx > n - 1) return null;
    return [xOf(idx), skyY(alt)];
  }
  function stars(k, t, full) {
    if (!window.STARS) { needStars(); return ''; }
    const d = t / 864e5 + 2440587.5 - 2451545.0, lst = (((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24) * 15 - 107.0098;
    const sl = Math.sin(37.2694 * Math.PI / 180), cl = Math.cos(37.2694 * Math.PI / 180);
    let out = '';
    if (full) for (const [id, name, segs] of window.STARS.lines) {   // stick figures and names, only at full dark
      const seen = [];
      for (const seg of segs) {
        let prev = null;
        for (const [ra, dec] of seg) {
          const p = starXY(ra, dec, lst, sl, cl);
          if (p && prev && Math.abs(p[0] - prev[0]) < 300)
            out += '<line x1="' + prev[0].toFixed(1) + '" y1="' + prev[1].toFixed(1) + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" stroke="#cfe0ff" stroke-width=".7" opacity="' + (0.22 * k).toFixed(2) + '"/>';
          if (p) seen.push(p);
          prev = p;
        }
      }
      if (name && FAMOUS.has(id) && seen.length >= 4) {
        const cx = seen.reduce((a, p) => a + p[0], 0) / seen.length, top = Math.min(...seen.map(p => p[1])) - 5, below = Math.max(...seen.map(p => p[1])) + 11;
        const mid = seen.reduce((a, p) => a + p[1], 0) / seen.length;
        const cy = top > 125 ? top : below > 125 && below < Hh - 60 ? below : mid > 125 && mid < Hh - 60 ? mid : 0;   // above the figure, else under it, else in its middle; never in the title area
        if (cy) out += '<text class="cl" x="' + cx.toFixed(0) + '" y="' + cy.toFixed(0) + '" text-anchor="middle">' + name + '</text>';
      }
    }
    for (const [ra, dec, mag, bv] of window.STARS.stars) {
      const p = starXY(ra, dec, lst, sl, cl); if (!p) continue;
      const r = Math.max(0.55, 2.1 - 0.33 * mag), o = Math.min(1, 1.15 - mag * 0.17) * k;
      if (o < 0.08) continue;
      const col = bv < 0 ? '#cfe0ff' : bv < 0.5 ? '#ffffff' : bv < 1 ? '#fff3dc' : '#ffd6a8';
      const tw = mag < 3 ? ' class="tw" style="--o:' + o.toFixed(2) + ';animation-duration:' + (2.5 + (ra % 4)).toFixed(1) + 's;animation-delay:-' + (dec % 5 + 5).toFixed(1) + 's"' : '';
      out += '<circle' + tw + ' cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + r.toFixed(2) + '" fill="' + col + '" opacity="' + o.toFixed(2) + '"/>';
      if (full && Math.abs(dec - 89.26) < 0.05) out += '<text class="cl ns" x="' + (p[0] + 6).toFixed(1) + '" y="' + (p[1] + 3).toFixed(1) + '">North Star</text>';
    }
    return out;
  }
  function labels(M) {
    return PEAKS.map(pk => { const i = idxOf(pk.az); if (i < 0 || i >= n) return '';
      const x = xOf(i), y = yOf(D.far[i]);
      return '<g class="pk"><line x1="' + x.toFixed(1) + '" y1="' + (y - 4).toFixed(1) + '" x2="' + x.toFixed(1) + '" y2="' + (y - 13).toFixed(1) + '" stroke="' + M.ink + '" stroke-width="1" opacity=".6"/>' +
        '<text x="' + x.toFixed(1) + '" y="' + (y - 17).toFixed(1) + '" text-anchor="middle" fill="' + M.ink + '" stroke="' + M.sky[1] + '">' + pk.name + '</text>' +
        (pk.sub ? '<text class="sub" x="' + x.toFixed(1) + '" y="' + (y - 28).toFixed(1) + '" text-anchor="middle" fill="' + M.ink + '" stroke="' + M.sky[1] + '">' + pk.sub + '</text>' : '') + '</g>';
    }).join('');
  }
  // A shooting star now and then on dark skies (not for people who ask their device for reduced motion).
  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function meteor() {
    if (!svg || still || document.hidden || !MOODS[host.dataset.sky] || !MOODS[host.dataset.sky].stars) return;
    const x0 = 150 + Math.random() * 600, y0 = 10 + Math.random() * 40, len = 70 + Math.random() * 50, ang = (15 + Math.random() * 20) * Math.PI / 180, dir = Math.random() < .35 ? -1 : 1;   // most fall left to right, some the other way
    const g = document.createElementNS(svgNS, 'line');
    g.setAttribute('stroke', '#fff'); g.setAttribute('stroke-width', '1.4'); g.setAttribute('stroke-linecap', 'round');
    svg.insertBefore(g, svg.querySelector('.ridge-far'));
    const t0 = performance.now(), T = 900;
    (function step(now) {
      const p = Math.min(1, (now - t0) / T), hx = x0 + dir * Math.cos(ang) * len * 2 * p, hy = y0 + Math.sin(ang) * len * 2 * p;
      g.setAttribute('x1', hx.toFixed(1)); g.setAttribute('y1', hy.toFixed(1));
      g.setAttribute('x2', (hx - dir * Math.cos(ang) * len * Math.min(1, p * 3)).toFixed(1)); g.setAttribute('y2', (hy - Math.sin(ang) * len * Math.min(1, p * 3)).toFixed(1));
      g.setAttribute('opacity', (p < .7 ? 1 : (1 - p) / .3).toFixed(2));
      if (p < 1) requestAnimationFrame(step); else g.remove();
    })(t0);
  }
  (function nextMeteor() { setTimeout(() => { meteor(); nextMeteor(); }, 5000 + Math.random() * 12000); })();   // one every 5–17 s (about 11 s on average)
  // ---- live weather: latest report from the Pagosa Springs airport station (Stevens Field, KPSO), read from the raw METAR
  // because the summary fields are sometimes blank. Older than 2 hours = no weather effects, rather than old weather shown as now.
  let obs = null;
  function parseMetar(raw) {
    const body = String(raw || '').split(' RMK')[0].split(/\s+/);
    let cover = 'CLR', rank = 0, wx = [], tC = null;
    const RANK = { SKC: 0, CLR: 0, NCD: 0, NSC: 0, FEW: 1, SCT: 2, BKN: 3, OVC: 4, VV: 4 };
    for (const tok of body.slice(2)) {
      const cm = /^(SKC|CLR|NCD|NSC|FEW|SCT|BKN|OVC|VV)\d*/.exec(tok);
      if (cm) { if (RANK[cm[1]] >= rank) { rank = RANK[cm[1]]; cover = cm[1]; } continue; }
      const tm = /^(M?\d{2})\/(M?\d{2})?$/.exec(tok);
      if (tm) { tC = Number(tm[1].replace('M', '-')); continue; }
      const wm = /^([+-]|VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|HZ)+)?$/.exec(tok);
      if (wm && (wm[2] || wm[3]) && wm[1] !== 'VC') {
        const ph = wm[3] || '', int = wm[1] === '+' ? 3 : wm[1] === '-' ? 1 : 2;
        if (/SN|SG|PL|IC|GS/.test(ph) || (wm[2] === 'BL' && /SN/.test(ph))) wx.push({ type: 'snow', int });
        if (/RA|DZ|GR|UP/.test(ph)) wx.push({ type: wm[2] === 'FZ' ? 'frz' : /DZ/.test(ph) && !/RA/.test(ph) ? 'drizzle' : 'rain', int });
        if (/FG|BR/.test(ph)) wx.push({ type: /FG/.test(ph) ? 'fog' : 'mist', int });
        if (wm[2] === 'TS') wx.push({ type: 'ts', int });
      }
    }
    return { cover, rank, wx, tC };
  }
  function describe(o) {
    const has = k => o.wx.find(w => w.type === k), lvl = w => w.int === 1 ? 'Light ' : w.int === 3 ? 'Heavy ' : '';
    if (has('ts')) return 'Thunderstorm';
    if (has('frz')) return lvl(has('frz')) + 'freezing rain';
    if (has('snow')) return (lvl(has('snow')) + 'snow').replace(/^s/, 'S');
    if (has('rain')) return (lvl(has('rain')) + 'rain').replace(/^r/, 'R');
    if (has('drizzle')) return 'Drizzle';
    if (has('fog')) return 'Fog';
    if (has('mist')) return 'Mist';
    return ['Clear', 'Mostly clear', 'Partly cloudy', 'Mostly cloudy', 'Overcast'][o.rank];
  }
  async function loadObs() {
    try {
      const r = await fetch('https://api.weather.gov/stations/KPSO/observations?limit=4', { headers: { accept: 'application/geo+json' } });
      if (!r.ok) throw new Error(r.status);
      const f = ((await r.json()).features || []).map(x => x.properties).find(p => p && p.rawMessage);
      const at = f ? Date.parse(f.timestamp) : 0;
      obs = f && Date.now() - at < 2 * 36e5 ? Object.assign(parseMetar(f.rawMessage), { at }) : null;
      document.dispatchEvent(new CustomEvent('kpso', { detail: obs ? f : null }));   // the Weather page's "Right now" box
    } catch (e) { obs = null; document.dispatchEvent(new CustomEvent('kpso', { detail: null })); }
    draw();
  }

  // ---- the moon: real phase and position (low-precision formulas, good to about a degree). The banner faces north but the moon
  // crosses the southern sky, so it is placed as if the banner were the whole sky: east on the right, west on the left, higher = higher.
  function moon(t) {
    const r = Math.PI / 180, d = t / 864e5 + 2440587.5 - 2451545.0;
    const L = 218.316 + 13.176396 * d, Mm = (134.963 + 13.064993 * d) * r, F = (93.272 + 13.229350 * d) * r;
    const lon = (L + 6.289 * Math.sin(Mm)) * r, lat = 5.128 * Math.sin(F) * r, e = 23.439 * r;
    const ra = Math.atan2(Math.sin(lon) * Math.cos(e) - Math.tan(lat) * Math.sin(e), Math.cos(lon));
    const dec = Math.asin(Math.sin(lat) * Math.cos(e) + Math.cos(lat) * Math.sin(e) * Math.sin(lon));
    const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24, la = 37.2694 * r;
    const ha = (gmst * 15 - 107.0098) * r - ra;
    const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
    const az = Math.atan2(-Math.cos(dec) * Math.sin(ha), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(ha));
    const g = (357.529 + 0.98560028 * d) * r, sunLon = 280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g);
    const elong = (((L + 6.289 * Math.sin(Mm)) - sunLon) % 360 + 360) % 360;
    return { alt: alt / r, az: ((az / r) + 360) % 360, lit: (1 - Math.cos(elong * r)) / 2, waxing: elong < 180 };
  }
  function moonSvg(m, M, isDay) {
    if (m.alt < 1) return '';
    const cx = 500 + 470 * Math.sin(m.az * Math.PI / 180), cy = (Hh - 82) - Math.min(m.alt, 70) / 70 * (Hh - 104), R = 9;
    const k = m.lit, rx = Math.abs(1 - 2 * k) * R, right = m.waxing;   // lit limb on the right while waxing
    const limb = 'M' + cx + ' ' + (cy - R) + ' A' + R + ' ' + R + ' 0 0 ' + (right ? 1 : 0) + ' ' + cx + ' ' + (cy + R);
    const term = ' A' + rx.toFixed(2) + ' ' + R + ' 0 0 ' + ((k > 0.5) === right ? 1 : 0) + ' ' + cx + ' ' + (cy - R) + ' Z';
    return '<g class="moon" opacity="' + (isDay ? 0.75 : 1) + '"><circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + R + '" fill="' + M.sky[0] + '" opacity=".35"/>' +
      (k > 0.02 ? '<path d="' + limb + term + '" fill="#f3efe0"/>' : '') + '</g>';
  }
  function moonName(m) {
    const k = m.lit;
    if (k < 0.03) return 'New moon'; if (k > 0.97) return 'Full moon';
    if (Math.abs(k - 0.5) < 0.06) return m.waxing ? 'First-quarter moon' : 'Last-quarter moon';
    return (m.waxing ? 'Waxing ' : 'Waning ') + (k < 0.5 ? 'crescent' : 'gibbous') + ' moon';
  }

  // ---- the river along the bottom, colored by flood status, flowing faster when it runs higher
  let riv = { cat: null, flow: null };
  function riverSvg(M) {
    const col = riv.cat ? 'var(' + CAT_COLOR[riv.cat] + ')' : (M.stars ? '#2f6f93' : '#3f93bd');
    let top = '';
    for (let x = 0; x <= W; x += 20) top += (x ? ' L' : 'M') + x + ' ' + (Hh - 7 + Math.sin(x / 47) * 1.6).toFixed(1);
    const dur = riv.flow ? Math.max(3, Math.min(16, 18 - 3 * Math.log10(riv.flow))) : 12;
    return '<path d="' + top + ' L' + W + ' ' + Hh + ' L0 ' + Hh + ' Z" style="fill:' + col + '"/>' +
      '<path class="flow" d="' + top.replace(/ (\d+(\.\d+)?)(?= L|$)/g, (m0, y) => ' ' + (Number(y) + 2.6).toFixed(1)) + '" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1" stroke-dasharray="14 26" style="animation-duration:' + dur.toFixed(1) + 's"/>';
  }

  // ---- clouds, snow, rain, fog
  function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function cloudsSvg(o, m) {
    if (!o || o.rank === 0) return '';
    const rnd = seeded(11), CC = { day: '#ffffff', glow: '#f2c2b6', twilight: '#5d6f9b', night: '#28354f' }[m], n = [0, 2, 4, 7, 9][o.rank];
    let out = o.rank >= 4 ? '<rect width="' + W + '" height="' + Hh + '" fill="' + (m === 'day' ? '#8f9aa6' : m === 'night' ? '#161f33' : '#4a5677') + '" opacity="' + (m === 'day' || m === 'night' ? 0.55 : 0.72) + '"/>' : '';
    for (let i = 0; i < n; i++) {
      const x = rnd() * W, y = (Hh - 138) + rnd() * 38, w = 60 + rnd() * (o.rank >= 3 ? 140 : 80);   // over the mountains, below the title
      out += '<g class="cloud" opacity="' + (0.55 + rnd() * 0.35).toFixed(2) + '" style="animation-duration:' + (90 + rnd() * 90).toFixed(0) + 's;animation-delay:-' + (rnd() * 90).toFixed(0) + 's">' +
        [0, 0.3, 0.6].map((f, j) => '<ellipse cx="' + (x + f * w).toFixed(0) + '" cy="' + (y - (j === 1 ? 6 : 0)).toFixed(0) + '" rx="' + (w * (j === 1 ? 0.3 : 0.24)).toFixed(0) + '" ry="' + (w * 0.09 + 5).toFixed(0) + '" fill="' + CC + '"/>').join('') + '</g>';
    }
    return out;
  }
  function precipSvg(o, m) {
    if (!o) return '';
    let out = '';
    const rnd = seeded(29), snow = o.wx.find(w => w.type === 'snow'), rain = o.wx.find(w => /rain|drizzle|frz/.test(w.type)), fog = o.wx.find(w => /fog|mist/.test(w.type));
    if (snow) for (let i = 0, n = [0, 45, 90, 150][snow.int]; i < n; i++)
      out += '<circle class="flake" cx="' + (rnd() * W).toFixed(0) + '" cy="' + (still ? (rnd() * Hh).toFixed(0) : '-6') + '" r="' + (0.9 + rnd() * 1.4).toFixed(1) + '" fill="#fff" opacity="' + (0.6 + rnd() * 0.4).toFixed(2) +
        '" style="animation-duration:' + (5 + rnd() * 5).toFixed(1) + 's;animation-delay:-' + (rnd() * 10).toFixed(1) + 's"/>';
    if (rain) for (let i = 0, n = [0, 40, 80, 140][rain.int]; i < n; i++) {
      const x = rnd() * W;
      out += '<line class="drop" x1="' + x.toFixed(0) + '" y1="-14" x2="' + (x - 3).toFixed(0) + '" y2="-2" stroke="' + (m === 'day' ? '#5f7f9f' : '#a9c0dd') + '" stroke-width="1" opacity=".7" style="animation-duration:' +
        (0.6 + rnd() * 0.5).toFixed(2) + 's;animation-delay:-' + rnd().toFixed(2) + 's"/>';
    }
    if (fog) out += '<rect x="0" y="' + (Hh - 70) + '" width="' + W + '" height="70" fill="' + (m === 'day' ? '#e8edf1' : '#55617a') + '" opacity="' + (fog.type === 'fog' ? 0.55 : 0.3) + '"/>';
    return out;
  }

  // ---- snow on the mountains, from Wolf Creek Summit's snow station (SNOTEL 874): how deep the cap is depends on today's depth
  // compared with the 29-year median for the date; a storm in the last few days brings the snow line down the slopes and dusts
  // the nearer hills, fading over about four days. No data: fall back to the calendar (November through May).
  let snowNow = null;   // {depth, ratio, fresh}
  async function loadSnow() {
    try {
      const iso = d => new Date(d).toISOString().slice(0, 10);
      const r = await fetch('https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=874:CO:SNTL&elements=SNWD&duration=DAILY&beginDate=' +
        iso(Date.now() - 10 * 864e5) + '&endDate=' + iso(Date.now()));
      if (!r.ok) throw new Error(r.status);
      const v = (((await r.json())[0] || {}).data || [])[0];
      const pts = ((v && v.values) || []).filter(p => typeof p.value === 'number' && p.value >= 0);
      if (!pts.length || Date.now() - Date.parse(pts[pts.length - 1].date) > 4 * 864e5) throw new Error('no recent snow depth');
      const last = pts[pts.length - 1], [mm, dd] = last.date.slice(5).split('-').map(Number);
      const med = SNWD_MEDIAN[mm - 1][dd - 1];
      let fresh = 0;   // new snow (sum of daily rises of 2"+), weighted by how many days ago it fell
      const W8 = [1, 0.7, 0.45, 0.2];
      for (let i = pts.length - 1, k = 0; i > 0 && k < W8.length; i--, k++) { const g = pts[i].value - pts[i - 1].value; if (g >= 2) fresh += g * W8[k]; }
      snowNow = { depth: last.value, ratio: med > 0 ? last.value / med : (last.value > 0 ? 1 : 0), fresh: Math.min(1, fresh / 12), date: last.date };
    } catch (e) { snowNow = null; }
    draw();
  }

  let svg = null, nowEl = null;
  function draw(t) {
    t = t || Date.now();
    const m = mood(t), M = MOODS[m];
    const month = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', month: 'numeric' }).format(t));
    // snow cap: from the snow station when we have it, else the calendar
    let snowy, line = 3300, k = 1, dust = 0;
    if (snowNow) {
      snowy = snowNow.depth > 0;
      k = snowNow.depth < 6 ? 0.4 : Math.max(0.5, Math.min(1.6, 0.5 + 0.5 * snowNow.ratio));
      line = (snowNow.depth < 6 ? 3550 : 3300) - 700 * snowNow.fresh;
      dust = snowNow.fresh > 0.3 ? snowNow.fresh : 0;
    } else snowy = month >= 11 || month <= 5;
    if (!svg) {
      svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('class', 'sky'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + Hh);
      svg.setAttribute("preserveAspectRatio", "xMidYMax slice"); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
      host.prepend(svg); host.classList.add('hero');
    }
    const veil = obs ? [1, 1, 0.7, 0.3, 0][obs.rank] : 1, mo = moon(t);
    svg.innerHTML = '<defs><linearGradient id="skyG" x1="0" y1="0" x2="0" y2="1">' +
      M.sky.map((c, i) => '<stop offset="' + (i / (M.sky.length - 1)) + '" stop-color="' + c + '"/>').join('') + '</linearGradient></defs>' +
      '<rect width="' + W + '" height="' + Hh + '" fill="url(#skyG)"/>' + (M.stars && veil ? stars(M.stars * veil, t, m === 'night') : '') +
      (!obs || obs.rank < 4 ? moonSvg(mo, M, m === 'day') : '') + cloudsSvg(obs, m) +
      '<path class="ridge-far" d="' + ridge(D.far) + '" fill="' + M.far + '"/>' +
      (snowy ? '<path d="' + snowPath(line, k, snowNow ? snowNow.fresh : 0) + '" fill="' + M.snow + '" opacity="0.92"/>' : '') +
      '<path d="' + ridge(D.near) + '" fill="' + M.near + '"/>' + (snowy && dust ? dustPath(dust, M) : '') + riverSvg(M) + precipSvg(obs, m) + labels(M);
    if (!nowEl) { nowEl = document.createElement('div'); nowEl.className = 'hero-now'; host.appendChild(nowEl); }
    const tm = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit' });
    nowEl.textContent = obs ? 'Stevens Field ' + tm.format(obs.at).toLowerCase().replace(' ', '\u2009') + ' · ' + describe(obs) +
      (obs.tC != null ? ' · ' + Math.round(obs.tC * 9 / 5 + 32) + '°F' : '') + (mo.alt > 1 && m !== 'day' && (!obs || obs.rank < 4) ? ' · ' + moonName(mo) : '') : '';
    nowEl.hidden = !obs;
    host.dataset.sky = m;
    host.style.setProperty('--hero-ink', M.ink);
  }
  draw(); loadObs(); loadSnow();
  setInterval(() => { if (!document.hidden) loadSnow(); }, 3 * 36e5);
  setInterval(() => { if (!document.hidden) draw(); }, 5 * 6e4);
  setInterval(() => { if (!document.hidden) loadObs(); }, 10 * 6e4);
  return { draw, mood, sunAlt, moon, parseMetar, describe, river(cat, flow) { riv = { cat, flow }; draw(); }, _obs: o => { obs = o; draw(); }, _snow: v => { snowNow = v; draw(); } };
})();

(function boot() {
  const saved = loadSnap();
  if (saved) { snap = saved; mode = 'saved'; }
  render();
  liveRefresh();
  // New readings arrive about once an hour (USGS a bit after :10, NWS at :24), so refresh at :27.
  if (onPage('flowBox') || onPage('snowcard')) loadExtras();
  if (['weather', 'today', 'home', 'powder'].some(onPage)) { loadWx(); setInterval(() => { if (!document.hidden) loadWx(); }, 30 * 6e4); }
  const tick = () => { if (!document.hidden) { liveRefresh(); if ((onPage('flowBox') || onPage('snowcard')) && Date.now() - norm.at > 6 * 36e5) loadExtras(); } };
  (function schedule() { setTimeout(() => { tick(); schedule(); }, msToNext27(new Date())); })();
  setInterval(renderMode, 60 * 1000);
})();