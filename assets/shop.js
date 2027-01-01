/* Shop Local page. Started Dec 31 2026 from the Pagosa Springs Chamber of Commerce member directory plus a few well-known
   shops that aren't members. Local shops only, no national chains, and is being checked by Dave. Phone numbers without an area code are 970.
   Works exactly like the Eat & Drink page (same look, buttons and open-now labels). To change the list, edit PLACES below:
   [name, phone, note, groups...]. */
(function () {
  const root = document.getElementById('eat');
  if (!root) return;
  const GROUPS = {
    outdoor: 'Ski, bike & outdoor gear', fish: 'Fishing & hunting', clothing: 'Clothing, boots & shoes', gifts: 'Gifts, souvenirs & rocks',
    art: 'Art, jewelry & Native American', antiques: 'Antiques, resale & thrift', pets: 'Pets: supplies, daycare & boarding', home: 'Hardware & home',
  };
  const ICONS = { outdoor: '\u26f7\ufe0f', fish: '\ud83c\udfa3', clothing: '\ud83d\udc62', gifts: '\ud83c\udf81', art: '\ud83c\udfa8', antiques: '\ud83c\udffa', pets: '\ud83d\udc15', home: '\ud83d\udd28' };
  const FEATURED = [];
  const PLACES = [
    ['Ski & Bow Rack', '264-2370', 'Ski, bike, fishing & hunting gear, rentals', 'outdoor', 'fish'],
    ['Summit Ski & Sports', '264-2456', 'Ski & snowboard rentals, gear & clothing', 'outdoor'],
    ['Alpen Haus Ski Center', '585-4596', 'Ski & snowboard rentals & tuning', 'outdoor'],
    ['Pagosa Ski Rentals', '264-2866', 'Ski & snowboard rentals', 'outdoor'],
    ['Pagosa Mountain Sports', '507-7886', 'Bikes, paddleboards & outdoor gear, rentals', 'outdoor'],
    ['Wild Wonder', '444-9469', 'Outdoor clothing & gear', 'outdoor', 'clothing'],
    ['Let It Fly', '264-3189', 'Fly shop: flies, rods, waders, rentals', 'fish'],
    ['Williams Creek Angler', '731-2125', 'Fly shop & guides', 'fish'],
    ["Goodman's Department Store", '264-2222', 'Clothing, boots & Western wear, since 1899', 'clothing'],
    ['Happy Trails Ladies Boutique', '264-4260', "Women's clothing", 'clothing'],
    ['The Emerald Fox Boutique', '505-507-1152', 'Clothing, shoes & accessories for the family', 'clothing'],
    ['Foot Prints Pagosa', '264-3668', 'Shoes & boots', 'clothing'],
    ['San Juan Lifestyle', '264-1225', 'Mountain clothing, accessories & gifts', 'clothing', 'gifts'],
    ["Ramblin' Renegade", '', 'Western boutique for men & women', 'clothing'],
    ['Lazy One Pagosa Springs', '585-4409', 'Clothing & gifts', 'clothing'],
    ['Aurora Gifts & Apparel', '812-8670', 'Gifts & clothing', 'gifts', 'clothing'],
    ['Rainbow Gift Shop', '264-5825', 'Three shops in one: souvenirs, rocks & minerals, Native American jewelry & pottery', 'gifts', 'art'],
    ['Made in Colorado Shoppe', '731-2264', 'Colorado-made products & gifts', 'gifts'],
    ['Hodge Podge', '', 'Pagosa T-shirts, gifts, kites & windsocks, above the Malt Shoppe', 'gifts'],
    ['The Choke Cherry Tree', '731-4951', 'Fudge, sweets & gifts', 'gifts'],
    ['Lantern Dancer', '866-819-2989', 'Native American & Southwestern jewelry', 'art'],
    ['Two Old Crows Fine Art Gallery', '264-0800', 'Fine art, furniture, jewelry & gifts', 'art', 'gifts'],
    ['Antiques on Main', '', 'Antique mall with 200+ consignors', 'antiques'],
    ['Memory Lane Antiques', '264-1100', 'Antique mall, across from the courthouse', 'antiques'],
    ['Feather Your Nest Antiques', '946-7859', 'Antiques & vintage', 'antiques'],
    ['Upscale Resale', '731-4779', 'Resale: clothing, furniture, books, toys & home decor', 'antiques', 'clothing'],
    ['Humane Society Thrift Store', '', 'Thrift store that supports the animal shelter', 'antiques'],
    ["Terry's Ace Hardware", '731-4022', 'Hardware & home supply', 'home'],
    ['Ponderosa Lumber', '731-4111', 'Lumber, tools, paint, lawn & garden', 'home'],
    ['Chow Down Pet Supplies', '507-3000', 'Pet food & supplies, grooming, self-serve dog wash, local delivery, by City Market', 'pets'],
    ['Doggy Day Care 81147', '264-9111', 'Dog daycare & boarding, in town on Great West Ave. Handy while you ski or soak', 'pets'],
    ['Paws in the Pines', '507-1027', 'Dog daycare & boarding on 3 fenced acres, 15 minutes from downtown; just a few dogs at a time', 'pets'],
  ];
  /* HOURS: same format as the Eat & Drink page ("Days start-end", 24-hour). None yet: add a shop's hours here once
     they're confirmed; shops without hours get no open/closed label, and "Open now" shows once 8 shops have hours.
     Local shops only: no national chains (Dec 31 2026). */
  const HOURS = {};
  const HOLIDAYS = {};
  const SEASON = {};
  const AWAY = {};
  /* SITES:start (websites, from the Chamber directory) */
  const SITES = {
    'Ski & Bow Rack': 'https://www.skiandbowrack.com/',
    'Alpen Haus Ski Center': 'http://www.alpenhausonline.com/',
    'Pagosa Ski Rentals': 'http://www.skipagosa.com/',
    'Pagosa Mountain Sports': 'http://pagosamountainsports.com/',
    'Wild Wonder': 'http://wildwonderpagosa.com/',
    'Let It Fly': 'http://www.flyfishpagosa.com/',
    "Goodman's Department Store": 'https://goodmans1899.com/',
    'Happy Trails Ladies Boutique': 'https://happytrailsladiesboutique.com/',
    'The Emerald Fox Boutique': 'http://emeraldfoxboutique.com/',
    'Foot Prints Pagosa': 'http://www.footprintspagosa.com/',
    'San Juan Lifestyle': 'https://www.facebook.com/SanJuanLifestyle/',
    "Ramblin' Renegade": 'http://www.ramblinrenegade.com/',
    'Lazy One Pagosa Springs': 'https://www.facebook.com/Lazy-One-Pagosa-Springs-361039203068/',
    'Rainbow Gift Shop': 'https://www.facebook.com/pages/Rainbow-Gift-Shop/126759210713127',
    'Made in Colorado Shoppe': 'http://www.madeincolorado.net/',
    'Lantern Dancer': 'http://www.lanterndancer.com/',
    'Two Old Crows Fine Art Gallery': 'http://www.twooldcrowsps.com/',
    'Upscale Resale': 'https://www.facebook.com/UpscaleResalePS/',
    "Terry's Ace Hardware": 'http://www.terrysace.com/',
    'Ponderosa Lumber': 'https://sterlinglbr.com/',
    'Chow Down Pet Supplies': 'https://chowdownpetsupplies.com/pagosa-springs/',
  };
  /* SITES:end */

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = s => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const tel = p => { const d = p.replace(/\D/g, ''); return d.length === 7 ? '+1970' + d : d.length === 10 ? '+1' + d : ''; };
  const nice = p => { const d = p.replace(/\D/g, ''); const t = d.length === 7 ? '970' + d : d; return t.length === 10 ? '(' + t.slice(0, 3) + ') ' + t.slice(3, 6) + '-' + t.slice(6) : p; };
  const map = n => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(n + ', Pagosa Springs, CO');
  // LINKS comes from shop-links.json if the weekly link check writes one: sites that have stopped answering get hidden.
  let LINKS = {};
  const isFb = u => /(^|\.)facebook\.com$/.test(new URL(u).hostname);
  const isMenu = u => /res-menu\.com|toasttab\.com|toast\.app|\/menus?(\/|$|\.|-)/i.test(u);
  function siteLink(name, url) {   // [label, href, kind] for the place's own link, or null
    url = url || SITES[name];
    if (!url) return null;
    const L = LINKS[name] || {};
    if (L.dead) return null;   // failed two checks in a row: hide it rather than send people to a dead page
    if (L.menu) return ['Menu', L.menu, 'menu'];
    if (isFb(url)) return ['Facebook', url, 'fb'];
    return isMenu(url) ? ['Menu', url, 'menu'] : ['Website', url, 'web'];
  }
  function actions(name, phone, url) {
    const s = siteLink(name, url);
    return '<div class="eat-acts">' +
      (tel(phone) ? '<a class="eat-btn" data-k="call" href="tel:' + tel(phone) + '" aria-label="Call ' + esc(name) + ', ' + nice(phone) + '">Call</a>' : '') +
      '<a class="eat-btn" data-k="map" href="' + map(name) + '" target="_blank" rel="noopener" aria-label="Map: ' + esc(name) + '">Map</a>' +
      (s ? '<a class="eat-btn" data-k="' + s[2] + '" href="' + esc(s[1]) + '" target="_blank" rel="noopener" aria-label="' + s[0] + ': ' + esc(name) + '">' + s[0] + '</a>' : '') +
      (url && s && s[2] === 'menu' ? '<a class="eat-btn" data-k="web" href="' + esc(url) + '" target="_blank" rel="noopener">Website</a>' : '') + '</div>';
  }
  function row(p) {
    const [name, phone, note] = p, f = FEATURED.find(x => x.name === name);
    return '<li class="eat-row' + (f ? ' is-feat' : '') + '" data-name="' + esc(name) + '"><div><b>' + esc(name) + (f ? ' <span class="eat-tag">Featured</span>' : '') + '</b>' + pill(name) + '<span class="eat-note">' + esc(note) +
      (tel(phone) ? ' · ' + nice(phone) : '') + '</span></div>' + actions(name, phone, f && f.url) + '</li>';
  }
  // Open now: worked out in Pagosa time (America/Denver), whatever the visitor's own clock says.
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hm = t => { const [h, m] = t.split(':'); return +h * 60 + (+m || 0); };
  function spans(times) {   // '11:30-13:30,16:30-19:30' -> [[690,810],[990,1170]]; '?' -> null
    if (times === '?') return null;
    if (times === 'closed') return [];
    return times.split(',').map(r => r.split('-').map(hm));
  }
  function week(spec) {   // 'Mon-Fri 6:30-17; Sat-Sun 7-17' -> 7 day slots (0 = Sun), each spans or null (unclear) or [] (closed)
    const w = [[], [], [], [], [], [], []];
    for (const part of spec.split(';').map(x => x.trim()).filter(Boolean)) {
      const [days, times] = part.split(/\s+/);
      for (const d of days.split(',')) {
        const [a, b] = d.split('-').map(x => DAYS.indexOf(x));
        if (a < 0 || (b !== undefined && b < 0)) throw new Error('bad hours: ' + spec);
        for (let i = a, n = 0; n < 7; i = (i + 1) % 7, n++) { w[i] = spans(times); if (b === undefined || i === b) break; }
      }
    }
    return w;
  }
  const WEEK = {};
  for (const [k, v] of Object.entries(HOURS)) WEEK[k] = week(v);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function pagosaNow(t) {
    const o = {}; for (const p of parts.formatToParts(t)) o[p.type] = p.value;
    return { date: o.year + '-' + o.month + '-' + o.day, dow: DAYS.indexOf(o.weekday), min: +o.hour * 60 + +o.minute };
  }
  const addDays = (date, n) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  function day(name, date, dow) {   // that day's spans for a place: [] closed, null unknown
    const hol = (HOLIDAYS[date] || {})[name];
    if (hol) return spans(hol);
    const se = SEASON[name];
    if (se) return date >= se[0] && date <= se[1] ? week(se[2])[dow] : null;
    return WEEK[name] ? WEEK[name][dow] : null;
  }
  const clock = m => { m = ((m % 1440) + 1440) % 1440; if (m === 0) return 'midnight'; if (m === 720) return 'noon';
    const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + (mm ? ':' + String(mm).padStart(2, '0') : '') + (h < 12 ? ' am' : ' pm'); };
  const SOON = 45;   // minutes: "closes soon"
  function status(name, t) {   // {cls, text, open} or null when we can't say
    const n = pagosaNow(t || Date.now());
    const aw = AWAY[name];
    if (aw && (!aw[1] || n.date < aw[1])) return { cls: 'st-away', text: aw[0], open: false };
    if (!WEEK[name] && !SEASON[name] && !Object.values(HOLIDAYS).some(h => h[name])) return null;
    const today = day(name, n.date, n.dow), yday = day(name, addDays(n.date, -1), (n.dow + 6) % 7);
    if (today === null) return null;
    for (const [a, b] of (yday || [])) if (b > 1440 && n.min < b - 1440) return openAt(b - 1440, n.min);   // still open from last night
    for (const [a, b] of today) if (n.min >= a && n.min < b) return openAt(b, n.min);
    for (const [a] of today) if (a > n.min) return { cls: 'st-closed', text: 'Closed · opens ' + clock(a), open: false };
    for (let i = 1; i <= 7; i++) {
      const sp = day(name, addDays(n.date, i), (n.dow + i) % 7);
      if (sp === null) return { cls: 'st-closed', text: 'Closed now', open: false };
      if (sp.length) return { cls: 'st-closed', text: 'Closed · opens ' + (i === 1 ? 'tomorrow' : DAYS[(n.dow + i) % 7]) + ' ' + clock(sp[0][0]), open: false };
    }
    return { cls: 'st-closed', text: 'Closed now', open: false };
  }
  function openAt(end, now) {
    const left = end - now;
    return left <= SOON ? { cls: 'st-soon', text: 'Closes soon · ' + clock(end), open: true } : { cls: 'st-open', text: 'Open · till ' + clock(end), open: true };
  }
  const LIVE = !(typeof window !== 'undefined' && window.EAT_STATIC);   // scripts/eat_static.js writes the page without times
  const pill = name => { const s = LIVE && status(name); return s ? '<span class="eat-st ' + s.cls + '">' + esc(s.text) + '</span>' : ''; };
  root.eatStatus = status;   // for tests
  let filter = 'all';
  function render() {
    $('eatFeat').innerHTML = FEATURED.map(f => '<div class="eat-feat" data-name="' + esc(f.name) + '"><div><span class="eat-tag">Featured</span><b>' + esc(f.name) + '</b>' + pill(f.name) + '<span class="eat-note">' +
      esc(f.note) + ' · ' + nice(f.phone) + '</span></div>' + actions(f.name, f.phone, f.url) + '</div>').join('');
    const openOnly = filter === 'open', now = Date.now();
    const keys = filter === 'all' || openOnly ? Object.keys(GROUPS) : [filter];
    $('eatList').innerHTML = keys.map(g => {
      const list = PLACES.filter(p => p.slice(3).includes(g) && (!openOnly || (status(p[0], now) || {}).open)).sort((a, b) => a[0].replace(/^The /, '').localeCompare(b[0].replace(/^The /, '')));
      return list.length ? '<section class="eat-grp" id="eat-' + g + '"><h3 class="eat-h"><span class="eat-ico" aria-hidden="true">' + ICONS[g] + '</span>' + esc(GROUPS[g]) +
        ' <small>' + list.length + (list.length === 1 ? ' shop' : ' shops') + '</small></h3><ul class="eat-ul">' + list.map(row).join('') + '</ul></section>' : '';
    }).join('') || (openOnly ? '<p class="eat-none">Nothing on the list is open right now, going by the hours we have.</p>' : '');
    document.querySelectorAll('#eatChips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === filter)));
  }
  $('eatChips').innerHTML = '<button type="button" data-g="all">All</button>' + (LIVE && Object.keys(HOURS).length >= 8 ? '<button type="button" data-g="open">Open now</button>' : '') + Object.entries(GROUPS).map(([k, v]) => '<button type="button" data-g="' + k + '">' + esc(v) + '</button>').join('');
  $('eatChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.g; render(); });
  root.addEventListener('click', e => {   // GoatCounter events, e.g. click/shop/call/let-it-fly (no cookies)
    const a = e.target.closest('a.eat-btn'); if (!a) return;
    const box = a.closest('[data-name]'), name = box ? box.dataset.name : 'other', featured = !!a.closest('.eat-feat');
    try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'click/shop/' + (featured ? 'featured-' : '') + a.dataset.k + '/' + slug(name), title: name, event: true }); } catch (err) { /* never blocks */ }
  });
  render();
  root.hidden = false;
  if (LIVE) setInterval(render, 60000);   // keep Open / Closes soon current while the page is open
  (async () => {   // hide links the weekly check found dead (shop-links.json, once the check covers shops)
    for (const u of ['https://raw.githubusercontent.com/elwood67/san-juan-river/main/shop-links.json', 'shop-links.json']) {
      try {
        const r = await fetch(u + '?t=' + Math.floor(Date.now() / 36e5), { cache: 'no-store' });
        if (!r.ok) continue;
        const j = await r.json();
        if (j && j.links && typeof j.links === 'object') {
          LINKS = {};
          for (const [k, v] of Object.entries(j.links)) if (v && typeof v === 'object')
            LINKS[k] = { dead: !!v.dead, menu: typeof v.menu === 'string' && /^https?:\/\//.test(v.menu) ? v.menu : null };
          render(); return;
        }
      } catch (e) { /* keep plain links */ }
    }
  })();
})();
