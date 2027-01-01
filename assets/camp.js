/* Camping page. The lists are plain HTML in camp.html; this adds what changes:
   - fire restriction badges and each agency's own words, from camp.json (scripts/camp_status.py, 3 times a day)
   - Open / Closed badges on the Forest Service campgrounds, from the same file
   - the map: campgrounds plus SPOTS, locals' favorite free pull-off spots (added by Dave). */
(function () {
  const root = document.getElementById('campGrounds');
  if (!root) return;
  // Locals' favorite free spots: [name, lat, lon, note]. Shown as orange pins on the map.
  const SPOTS = [];
  // Featured private campground on the map: [name, lat, lon, short note].
  const FEATURED = ["Sportsman's Campground & Mountain Cabins", 37.44968, -107.19440, 'RV sites, tents & cabins, 18 mi up Piedra Road'];
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = s => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const DAY = 864e5;
  const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-US', { timeZone: 'America/Denver', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const FIRE = {
    none: ['cf-none', 'No restrictions'],
    stage1: ['cf-s1', 'Stage 1'],
    stage2: ['cf-s2', 'Stage 2: no campfires'],
    unknown: ['cf-unk', 'Check the source'],
  };
  let STATUS = {};   // slug -> 'open' | 'closed'

  function fire(j) {
    for (const row of document.querySelectorAll('.cf-row')) {
      const v = j && j.fire && j.fire[row.dataset.src];
      if (!v || typeof v.text !== 'string' || !/^https:\/\//.test(v.url || '')) continue;
      const [cls, label] = FIRE[v.level] || FIRE.unknown;
      const b = row.querySelector('.cf-badge');
      b.className = 'cf-badge ' + cls; b.textContent = label; b.hidden = false;
      const old = Date.now() - Date.parse(v.checked) > 2 * DAY;
      row.querySelector('.cf-text').innerHTML = '“' + esc(v.text) + '”';
      row.querySelector('.cf-meta').innerHTML = (old ? '<b>May be out of date:</b> ' : '') + 'Checked ' + esc(when(v.checked)) +
        ' · <a href="' + esc(v.url) + '" target="_blank" rel="noopener">Source</a>';
    }
  }
  function camps(j) {
    STATUS = {};
    for (const li of root.querySelectorAll('.cg-row')) {
      const v = j && j.campgrounds && j.campgrounds[li.dataset.slug];
      const b = li.querySelector('.cg-st');
      if (!v || (v.status !== 'open' && v.status !== 'closed')) { b.hidden = true; continue; }
      STATUS[li.dataset.slug] = v.status;
      const old = Date.now() - Date.parse(v.checked) > 3 * DAY;
      b.className = 'eat-st cg-st ' + (v.status === 'open' ? 'st-open' : 'st-closed');
      b.textContent = (v.status === 'open' ? 'Open' : 'Closed for the season') + (old ? ' (as of ' + when(v.checked).replace(/,.*$/, '') + ')' : '');
      b.hidden = false;
    }
    if (mapReady) pins();
  }

  // Map: loads Leaflet only when the map scrolls into view.
  let map = null, layer = null, mapReady = false;
  function pins() {
    layer.clearLayers();
    for (const li of root.querySelectorAll('.cg-row')) {
      const st = STATUS[li.dataset.slug], open = st === 'open';
      L.circleMarker([+li.dataset.lat, +li.dataset.lon], { radius: 8, weight: 2, color: '#fff', fillColor: open ? '#1f9d55' : '#8a94a0', fillOpacity: 0.95 })
        .bindPopup('<b>' + esc(li.dataset.name) + '</b><br>' + (st ? (open ? 'Open' : 'Closed for the season') : 'Campground') +
          '<br><a href="https://www.google.com/maps/dir/?api=1&destination=' + li.dataset.lat + ',' + li.dataset.lon + '" target="_blank" rel="noopener">Directions</a>')
        .addTo(layer);
    }
    const f = FEATURED;   // featured private campground: a gold star
    L.marker([f[1], f[2]], { icon: L.divIcon({ className: 'camp-star', html: '★', iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 500 })
      .bindPopup('<b>' + esc(f[0]) + '</b><br>Featured · ' + esc(f[3]) + '<br><a href="tel:+19707312300">(970) 731-2300</a> · <a href="https://www.google.com/maps/dir/?api=1&destination=' + f[1] + ',' + f[2] + '" target="_blank" rel="noopener">Directions</a>')
      .addTo(layer);
    for (const [name, lat, lon, note] of SPOTS)
      L.circleMarker([lat, lon], { radius: 7, weight: 2, color: '#fff', fillColor: '#e07b1a', fillOpacity: 0.95 })
        .bindPopup('<b>' + esc(name) + '</b><br>Free spot' + (note ? '<br>' + esc(note) : '') +
          '<br><a href="https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lon + '" target="_blank" rel="noopener">Directions</a>')
        .addTo(layer);
    if (SPOTS.length) $('campMapCap').textContent = 'Green pins are open campgrounds, gray are closed, the star is our featured campground, orange are free spots locals like.';
  }
  function loadMap() {
    const box = $('campMap'); if (!box || map) return;
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    js.onload = () => {
      map = L.map(box, { scrollWheelZoom: false, attributionControl: true }).setView([37.36, -107.08], 9);
      L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 16, minZoom: 7, attribution: 'USGS The National Map' }).addTo(map);
      L.circleMarker([37.2695, -107.0098], { radius: 5, weight: 2, color: '#16324f', fillColor: '#fff', fillOpacity: 1 }).bindTooltip('Pagosa Springs', { permanent: true, direction: 'right', className: 'camp-town' }).addTo(map);
      layer = L.layerGroup().addTo(map); mapReady = true; pins();
    };
    js.onerror = () => { box.hidden = true; $('campMapCap').textContent = 'The map could not load. The list above has directions for every campground.'; };
    document.head.appendChild(js);
  }
  if ('IntersectionObserver' in window && $('campMap')) {
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); loadMap(); } }, { rootMargin: '300px' });
    io.observe($('campMap'));
  } else loadMap();

  document.addEventListener('click', e => {   // GoatCounter events, e.g. click/camp/reserve/east-fork (no cookies)
    const a = e.target.closest('a.eat-btn'); if (!a) return;
    const box = a.closest('[data-name]'), name = box ? box.dataset.name : 'other';
    try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'click/camp/' + a.dataset.k + '/' + slug(name), title: name, event: true }); } catch (err) { /* never blocks */ }
  });
  (async () => {
    for (const u of ['https://raw.githubusercontent.com/elwood67/san-juan-river/main/camp.json', 'camp.json']) {
      try {
        const r = await fetch(u + '?t=' + Math.floor(Date.now() / 6e5), { cache: 'no-store' });
        if (!r.ok) continue;
        const j = await r.json();
        if (j && (j.fire || j.campgrounds)) { fire(j); camps(j); return; }
      } catch (e) { /* try the next copy */ }
    }
  })();
  root.campPins = () => SPOTS.length;   // for tests
})();
