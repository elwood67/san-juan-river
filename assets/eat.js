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
    return '<li class="eat-row' + (f ? ' is-feat' : '') + '" data-name="' + esc(name) + '"><div><b>' + esc(name) + (f ? ' <span class="eat-tag">Featured</span>' : '') + '</b><span class="eat-note">' + esc(note) +
      (tel(phone) ? ' · ' + nice(phone) : '') + '</span></div>' + actions(name, phone, f && f.url) + '</li>';
  }
  let filter = 'all';
  function render() {
    $('eatFeat').innerHTML = FEATURED.map(f => '<div class="eat-feat" data-name="' + esc(f.name) + '"><div><span class="eat-tag">Featured</span><b>' + esc(f.name) + '</b><span class="eat-note">' +
      esc(f.note) + ' · ' + nice(f.phone) + '</span></div>' + actions(f.name, f.phone, f.url) + '</div>').join('');
    const keys = filter === 'all' ? Object.keys(GROUPS) : [filter];
    $('eatList').innerHTML = keys.map(g => {
      const list = PLACES.filter(p => p.slice(3).includes(g)).sort((a, b) => a[0].replace(/^The /, '').localeCompare(b[0].replace(/^The /, '')));
      return list.length ? '<section class="eat-grp" id="eat-' + g + '"><h3 class="eat-h"><span class="eat-ico" aria-hidden="true">' + ICONS[g] + '</span>' + esc(GROUPS[g]) +
        ' <small>' + list.length + (list.length === 1 ? ' place' : ' places') + '</small></h3><ul class="eat-ul">' + list.map(row).join('') + '</ul></section>' : '';
    }).join('');
    document.querySelectorAll('#eatChips button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === filter)));
  }
  $('eatChips').innerHTML = '<button type="button" data-g="all">All</button>' + Object.entries(GROUPS).map(([k, v]) => '<button type="button" data-g="' + k + '">' + esc(v) + '</button>').join('');
  $('eatChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.g; render(); });
  root.addEventListener('click', e => {   // GoatCounter events, e.g. click/eat/call/the-junction (no cookies)
    const a = e.target.closest('a.eat-btn'); if (!a) return;
    const box = a.closest('[data-name]'), name = box ? box.dataset.name : 'other', featured = !!a.closest('.eat-feat');
    try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'click/eat/' + (featured ? 'featured-' : '') + a.dataset.k + '/' + slug(name), title: name, event: true }); } catch (err) { /* never blocks */ }
  });
  render();
  root.hidden = false;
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
