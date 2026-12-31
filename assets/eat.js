/* Eat & Drink page. The list started from the Pagosa Springs visitor center's "Restaurants-2026" hours sheet (Dec 30 2026)
   and was checked by Dave. Phone numbers without an area code are 970. Featured places are paid spots added by Dave.
   To change the list, edit PLACES below: [name, phone, note, groups...]. */
(function () {
  const root = document.getElementById('eat');
  if (!root) return;
  const GROUPS = {
    breakfast: 'Breakfast, coffee & bakeries', mexican: 'Mexican', asian: 'Asian', pizza: 'Pizza & Italian',
    american: 'American, grills & lunch', dinner: 'Dinner out', bars: 'Breweries & bars', sweets: 'Sweets & ice cream',
  };
  const ICONS = { breakfast: '\u2615', mexican: '\ud83c\udf2e', asian: '\ud83c\udf5c', pizza: '\ud83c\udf55', american: '\ud83c\udf54', dinner: '\ud83c\udf77', bars: '\ud83c\udf7a', sweets: '\ud83c\udf66' };
  const FEATURED = [
    { name: 'Riff Raff Brewing Co.', phone: '264-6274', url: 'https://www.riffraffbrewing.com/', note: 'Brewery & kitchen: burgers (the lamb burger is the best seller), street tacos, wings, salads, kids menu. Open daily 11–9' },
  ];
  const PLACES = [
    ["Black Bart's Brunch", '585-6466', 'Breakfast & lunch', 'breakfast'],
    ['Bruin Coffee', '230-5443', 'Coffee', 'breakfast'],
    ['Café Colorado', '731-2024', 'Breakfast & lunch', 'breakfast'],
    ['East Side Market', '264-0002', 'Market & café, Fri–Sun', 'breakfast'],
    ['Faire Society', '903-7512', 'French donuts & bakery', 'breakfast', 'sweets'],
    ['Higher Grounds', '731-3666', 'Coffee & breakfast', 'breakfast'],
    ['The Junction', '264-5729', 'Breakfast & lunch', 'breakfast'],
    ['The Lift Coffee House', '264-0653', 'Coffee', 'breakfast'],
    ['Pagosa Baking Company', '264-9348', 'Bakery & café', 'breakfast', 'sweets'],
    ['Patria', '737-8900', 'Breakfast & lunch', 'breakfast'],
    ['The Rose', '264-2955', 'Breakfast & lunch', 'breakfast'],
    ['Root House Coffee Shop', '264-3216', 'Coffee', 'breakfast'],
    ['Two Chicks & A Hippie', '731-6020', 'Bakery & coffee', 'breakfast'],
    ["Beny's Family Restaurant", '398-4507', 'Mexican', 'mexican'],
    ["Chavolo's Taqueria", '731-2501', 'Taqueria', 'mexican'],
    ["Kip's Grill & Cantina", '264-3663', 'Mexican, a bit Americanized', 'mexican'],
    ['Los Dos Charros', '731-2454', 'Mexican', 'mexican'],
    ["Ramon's Mexican Restaurant", '731-3012', 'Mexican', 'mexican'],
    ["Tequila's", '264-9989', 'Mexican', 'mexican'],
    ['Mee Hmong Cuisine', '970-400-1830', 'Hmong', 'asian'],
    ['New China', '731-3161', 'Chinese', 'asian'],
    ['Shang Hai Asian Cuisine', '731-1688', 'Chinese', 'asian'],
    ['Thai Bangkok', '398-5619', 'Thai', 'asian'],
    ['Thai Pagosa', '507-8564', 'Thai', 'asian'],
    ['Dublin Crust & Brew', '264-7992', 'Pizza & pub', 'pizza'],
    ['Gustoso Ristorante Italiano', '264-2431', 'Italian', 'pizza'],
    ["Rosie's Pizzeria", '731-0420', 'Pizza', 'pizza'],
    ['Aspen Springs Bar & Grill', '731-9919', 'Bar & grill', 'american'],
    ['Riff Raff Brewing Co.', '264-6274', 'Brewpub: burgers, tacos, wings & house beers', 'american', 'bars'],
    ['Boss Hoggs', '731-2626', 'American', 'american'],
    ["Cattleman's Cafe", '731-0309', 'Family café', 'american'],
    ['City Hall Cafe & Grille', '398-2409', 'Café & grill', 'american'],
    ['Colorado Roadhouse', '507-4800', 'American', 'american'],
    ['Malt Shoppe', '264-2784', 'Burgers, shakes & ice cream', 'american', 'sweets'],
    ['Meltdown on Main', '398-2332', 'Grilled cheese', 'american'],
    ['Pagosa Peak Restaurant', '731-0384', 'Restaurant', 'american'],
    ['Peak Deli', '264-3354', 'Deli', 'american'],
    ['Ritual Pagosa', '315-436-1286', 'Sandwiches, wraps & rice bowls', 'american'],
    ['Sage Eatery', '398-2421', 'Lunch', 'american'],
    ['Square Top Bar-B-Que', '398-5267', 'BBQ · closed until April', 'american'],
    ['Alley House Grill', '264-0999', 'Dinner', 'dinner'],
    ['Meander Riverside Eatery', '703-3244', 'Dinner by the river', 'dinner'],
    ['Wild Finch at The Springs Resort', '264-4169', 'Dinner', 'dinner'],
    ['Beyond the Gates at Keyah Grande', '', 'Reservations required', 'dinner'],
    ['The Break Room Brewing Company', '731-0545', 'Brewery', 'bars'],
    ['Coyote Moon Lounge', '582-2011', 'Lounge', 'bars'],
    ['El Camino Lounge & Grill at Motel SOCO', '264-1492', 'Lounge & grill', 'bars'],
    ['Main Street Public House', '501-0729', 'Pub', 'bars'],
    ['Neon Mallard Cocktail Lounge', '317-8029', 'Cocktails', 'bars'],
    ['Pagosa Bar', '264-5798', 'Bar', 'bars'],
    ["Uncle's Bar & Social Club", '398-2336', 'Bar', 'bars'],
    ['Bliss Scoops & Sweets', '398-4423', 'Ice cream & sweets', 'sweets'],
    ['Mad Cow Creamery', '', 'Ice cream', 'sweets'],
    ['The Choke Cherry Tree', '731-4951', 'Candy, caramels & chokecherry jams; watch them make candy most mornings', 'sweets'],
    ['PS Froyo', '946-9042', 'Frozen yogurt · closed for remodeling', 'sweets'],
  ];
  /* HOURS: regular weekly hours from the Pagosa Springs visitor center's "Restaurants-2026" sheet (read Dec 31 2026),
     turned into "Days start-end" with 24-hour times; a closing time past 24 runs past midnight (25 = 1 am), "?" means
     the sheet is unclear for those days, so no open/closed label is shown. Places not listed here get no label.
     Holiday hours are not included. */
  const HOURS = {
    "Alley House Grill": 'Tue-Sun 16-21',
    'Aspen Springs Bar & Grill': 'Mon-Sun 14-21',
    "Beny's Family Restaurant": 'Mon-Sun 10-22',
    "Black Bart's Brunch": 'Thu-Mon 9-15',
    'Bliss Scoops & Sweets': 'Mon-Sun 11-20',
    'Boss Hoggs': 'Mon-Sun 11-21',
    'The Break Room Brewing Company': 'Mon-Fri 14-22; Sat-Sun 11-22',
    'Bruin Coffee': 'Mon-Sun 6:30-15:30',
    'Café Colorado': 'Mon 7-14; Wed-Sat 7-14; Sun 7-13',   // sheet says Wed-Sat "7am-2am", read as 2 pm
    "Cattleman's Cafe": 'Mon,Wed,Thu 11-20; Fri 11-21; Sat 8-21; Sun 8-13:30',
    "Chavolo's Taqueria": 'Mon-Sun 7-21',
    'City Hall Cafe & Grille': 'Tue-Sat 11-21',
    'Coyote Moon Lounge': 'Sun,Mon,Thu 11-22; Fri-Sat 11-23',
    'Colorado Roadhouse': 'Mon-Sat 11-21',
    'Dublin Crust & Brew': 'Mon-Sun 11-21',
    'East Side Market': 'Fri-Sun 9-15',
    'El Camino Lounge & Grill at Motel SOCO': 'Mon-Sat 15-20; Sun 11-18',
    'Faire Society': 'Mon-Sat 6:30-18; Sun 6:30-14',
    'Gustoso Ristorante Italiano': 'Mon-Sat 11-21',
    'Higher Grounds': 'Mon-Fri 6:30-17; Sat-Sun 7-17',
    'The Junction': 'Mon-Sun 6:30-14',
    "Kip's Grill & Cantina": 'Mon-Sun 11-22',
    'The Lift Coffee House': 'Thu-Tue 7-14',
    'Los Dos Charros': 'Tue-Sun 9-21',
    'Main Street Public House': 'Sun-Thu 12-22; Fri-Sat 12-23',
    'Malt Shoppe': 'Thu-Mon 11-19',
    'Meander Riverside Eatery': 'Wed-Sun 16-20:30',
    'Mee Hmong Cuisine': 'Mon,Wed,Thu 11-18; Tue 11-15',
    'Neon Mallard Cocktail Lounge': 'Mon-Thu 16-22; Fri-Sun 16-23',
    'New China': 'Mon-Sun 11-21:30',
    'Pagosa Baking Company': 'Wed-Mon 7-15',
    'Pagosa Bar': 'Sun-Thu 11-24; Fri-Sat 11-25',
    'Pagosa Peak Restaurant': 'Mon-Sun 8-21',
    'Patria': 'Mon-Sun 7-14',
    'Peak Deli': 'Mon-Sun 8-15',
    "Ramon's Mexican Restaurant": 'Sun-Thu 11-21; Fri-Sat 11-22',
    'Riff Raff Brewing Co.': 'Mon-Sun 11-21',
    'Ritual Pagosa': 'Tue-Sat 11-15',
    'Root House Coffee Shop': 'Mon-Sat 7-18; Sun 8-17',
    'The Rose': 'Mon-Fri 7-14; Sat-Sun 7-13',
    "Rosie's Pizzeria": 'Wed,Thu,Sun 11-21; Fri-Sat 11-22',
    'Sage Eatery': 'Tue-Sat 11-16',
    'Square Top Bar-B-Que': 'Thu-Sun 11-18',
    'Shang Hai Asian Cuisine': 'Tue,Wed,Fri-Sun 11-20; Thu ?',   // sheet: "Open between 3-5pm on Thursdays"
    "Tequila's": 'Mon-Sun 11-22',
    'Thai Bangkok': 'Mon,Tue,Thu-Sun 11-21',
    'Thai Pagosa': 'Mon-Sat 11:30-13:30,16:30-19:30',
    'Two Chicks & A Hippie': 'Mon-Sun 6:30-14',
    "Uncle's Bar & Social Club": 'Mon-Thu 16-21; Fri-Sat 16-24; Sun 11-15',
    'Wild Finch at The Springs Resort': 'Sun-Thu 17-21; Fri-Sat 17-22',
  };
  // Holiday hours from the sheet's holiday columns (this season's). 'closed', '?' (sheet says TBD) or times; others keep their regular hours.
  const HOLIDAYS = {
    '2026-12-31': { "Alley House Grill": '16-21:30', 'Bruin Coffee': '6:30-15:30', 'Boss Hoggs': '?', 'The Break Room Brewing Company': '11-22',
      "Cattleman's Cafe": '?', 'Coyote Moon Lounge': '18-25', 'Colorado Roadhouse': '11-20', 'Dublin Crust & Brew': '12-20', 'Higher Grounds': '?',
      'Mee Hmong Cuisine': '11-18', 'Meander Riverside Eatery': '?', 'Neon Mallard Cocktail Lounge': '?', 'Pagosa Baking Company': '7-12',
      'Pagosa Bar': '11-25', 'Shang Hai Asian Cuisine': '11-15,17-20', 'Thai Bangkok': '11-20:30', "Uncle's Bar & Social Club": '17-22',
      'Wild Finch at The Springs Resort': '17-21' },
    '2027-01-01': { "Alley House Grill": 'closed', 'Bruin Coffee': 'closed', 'Boss Hoggs': '?', 'The Break Room Brewing Company': '11-24',
      "Cattleman's Cafe": '?', 'City Hall Cafe & Grille': 'closed', 'Colorado Roadhouse': '11-20', 'Dublin Crust & Brew': '12-20',
      'El Camino Lounge & Grill at Motel SOCO': '15-20', 'Higher Grounds': '?', 'Meander Riverside Eatery': 'closed', 'Mee Hmong Cuisine': 'closed',
      'Pagosa Baking Company': '7-12', 'Pagosa Bar': '11-25', "Ramon's Mexican Restaurant": '11-22', 'The Rose': 'closed', "Rosie's Pizzeria": 'closed',
      'Sage Eatery': '11-16', 'Shang Hai Asian Cuisine': '17-20', 'Thai Bangkok': 'closed', "Uncle's Bar & Social Club": 'closed' },
  };
  // Only open for a stretch of dates (outside it, no label).
  const SEASON = { 'Meltdown on Main': ['2026-12-26', '2027-01-02', 'Mon-Sun 11-19'] };
  // Closed for a stretch, from the same sheet: shown instead of open/closed until the date (or always, with no date).
  const AWAY = { 'Square Top Bar-B-Que': ['Closed for the winter, back in April', '2027-04-01'], 'The Lift Coffee House': ['Closed for the holidays, back Jan 5', '2027-01-05'] };

  /* SITES:start (each place's own website or Facebook page, from the visitor center's listings, Dec 30 2026; read by scripts/eat_links.py) */
  const SITES = {
      "Alley House Grill": "https://www.alleyhousegrille.com/",
      "Kip's Grill & Cantina": "http://www.kipsgrill.com/kips-grill-pagosa-springs",
      "Malt Shoppe": "https://malt-shoppe.res-menu.com/",
      "Meander Riverside Eatery": "http://meandereatery.com/",
      "Meltdown on Main": "https://www.facebook.com/meltdownonmain/",
      "Black Bart's Brunch": "https://blackbartsbrunch.com/menu-2",
      "Faire Society": "https://www.facebook.com/profile.php?id=61574738717790",
      "Sage Eatery": "https://www.facebook.com/SageMobileEatery/",
      "Patria": "https://www.patriapagosa.com/",
      "El Camino Lounge & Grill at Motel SOCO": "https://www.motelsoco.com/el-camino-lounge-patio",
      "Boss Hoggs": "https://boss-hoggs.res-menu.com/",
      "Square Top Bar-B-Que": "https://www.squaretopbbq.com/",
      "The Break Room Brewing Company": "https://pagosasprings.breakroombrewing.com/",
      "City Hall Cafe & Grille": "http://cityhallcafe.co/",
      "Café Colorado": "https://cafe-colorado.com/",
      "Colorado Roadhouse": "https://coroadhouse.com/",
      "Aspen Springs Bar & Grill": "https://aspen-grill.edan.io/",
      "Pagosa Peak Restaurant": "https://www.facebook.com/people/Pagosa-Peak-Restaurant/61568151936692/",
      "Mee Hmong Cuisine": "https://www.meepagosa.com/",
      "Thai Pagosa": "https://www.thaipagosa.com/",
      "Shang Hai Asian Cuisine": "http://www.shanghaips.com/",
      "New China": "https://newchinapagosa.com/",
      "Thai Bangkok": "https://www.thaibangkokpagosasprings.com/",
      "Pagosa Baking Company": "https://www.pagosabakingcompany.com/",
      "Root House Coffee Shop": "http://www.roothouseco.com/",
      "Peak Deli": "https://peakdeli.com/",
      "PS Froyo": "https://www.facebook.com/psfroyo/",
      "Higher Grounds": "http://highergroundspagosa.com/",
      "Two Chicks & A Hippie": "https://www.twochicksandahippie.com/",
      "Dublin Crust & Brew": "https://www.dublincrustpagosa.com/",
      "Neon Mallard Cocktail Lounge": "https://neonmallard.com/",
      "Pagosa Bar": "https://www.thepagosabar.com/",
      "Main Street Public House": "https://mainstpublichouse.com/",
      "Coyote Moon Lounge": "https://www.facebook.com/CoyoteMoonLounge/",
      "Uncle's Bar & Social Club": "https://www.unclesbarpagosa.com/",
      "The Lift Coffee House": "https://www.theliftcoffeehouse.com/",
      "Bruin Coffee": "https://www.bruincoffee.com/",
      "Wild Finch at The Springs Resort": "https://www.pagosahotsprings.com/wild-finch-restaurant/",
      "Beyond the Gates at Keyah Grande": "https://keyahgrande.com/dining",
      "Bliss Scoops & Sweets": "https://www.facebook.com/people/Bliss-Scoops-Sweets/61553107450945/",
      "Tequila's": "https://www.tequilaspagosa.com/",
      "Beny's Family Restaurant": "https://www.benysmexicanrestaurant.com/",
      "Los Dos Charros": "https://www.losdoscharros.com/",
      "Chavolo's Taqueria": "https://chavolospagosasprings.com/",
      "Ramon's Mexican Restaurant": "http://ramonspagosa.com/",
      "Rosie's Pizzeria": "http://www.rosiesps.com/",
      "Gustoso Ristorante Italiano": "https://www.gustosopagosa.com/",
      "The Choke Cherry Tree": "https://thechokecherrytree.com/"
  };
  /* SITES:end */
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = s => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const tel = p => { const d = p.replace(/\D/g, ''); return d.length === 7 ? '+1970' + d : d.length === 10 ? '+1' + d : ''; };
  const nice = p => { const d = p.replace(/\D/g, ''); const t = d.length === 7 ? '970' + d : d; return t.length === 10 ? '(' + t.slice(0, 3) + ') ' + t.slice(3, 6) + '-' + t.slice(6) : p; };
  const map = n => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(n + ', Pagosa Springs, CO');
  // LINKS comes from eat-links.json (scripts/eat_links.py, weekly): each site's menu page if it has one, and sites that have stopped answering.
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
        ' <small>' + list.length + (list.length === 1 ? ' place' : ' places') + '</small></h3><ul class="eat-ul">' + list.map(row).join('') + '</ul></section>' : '';
    }).join('') || (openOnly ? '<p class="eat-none">Nothing on the list is open right now, going by the hours we have. Try calling, or check back soon.</p>' : '');
    document.querySelectorAll('#eatChips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === filter)));
  }
  $('eatChips').innerHTML = '<button type="button" data-g="all">All</button>' + (LIVE ? '<button type="button" data-g="open">Open now</button>' : '') + Object.entries(GROUPS).map(([k, v]) => '<button type="button" data-g="' + k + '">' + esc(v) + '</button>').join('');
  $('eatChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.g; render(); });
  root.addEventListener('click', e => {   // GoatCounter events, e.g. click/eat/call/the-junction (no cookies)
    const a = e.target.closest('a.eat-btn'); if (!a) return;
    const box = a.closest('[data-name]'), name = box ? box.dataset.name : 'other', featured = !!a.closest('.eat-feat');
    try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'click/eat/' + (featured ? 'featured-' : '') + a.dataset.k + '/' + slug(name), title: name, event: true }); } catch (err) { /* never blocks */ }
  });
  render();
  root.hidden = false;
  if (LIVE) setInterval(render, 60000);   // keep Open / Closes soon current while the page is open
  (async () => {   // upgrade Website to Menu where the weekly check found a menu page
    for (const u of ['https://raw.githubusercontent.com/elwood67/san-juan-river/main/eat-links.json', 'eat-links.json']) {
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
