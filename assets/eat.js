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
    ['Two Chicks & A Hippy', '731-6020', 'Bakery & coffee', 'breakfast'],
    ["Beny's Family Restaurant", '398-4507', 'Mexican', 'mexican'],
    ["Chavalo's Taqueria", '731-2501', 'Taqueria', 'mexican'],
    ['Kips Grill', '264-3663', 'Mexican, a bit Americanized', 'mexican'],
    ['Los Dos Charros', '731-2454', 'Mexican', 'mexican'],
    ["Ramon's Mexican Restaurant", '731-3012', 'Mexican', 'mexican'],
    ['Tequilas', '264-9989', 'Mexican', 'mexican'],
    ['Mee Hmong Cuisine', '970-400-1830', 'Hmong', 'asian'],
    ['New China', '731-3161', 'Chinese', 'asian'],
    ['Shang Hai Asian Cuisine', '731-1688', 'Chinese', 'asian'],
    ['Thai Bangkok', '398-5619', 'Thai', 'asian'],
    ['Thai Pagosa', '507-8564', 'Thai', 'asian'],
    ['Dublin Crust & Brew', '264-7992', 'Pizza & pub', 'pizza'],
    ['Gustoso Restaurante Italiano', '264-2431', 'Italian', 'pizza'],
    ["Rosie's Pizzeria", '731-0420', 'Pizza', 'pizza'],
    ['Aspen Springs Bar & Grill', '731-9919', 'Bar & grill', 'american'],
    ['Riff Raff Brewing Co.', '264-6274', 'Brewpub: burgers, tacos, wings & house beers', 'american', 'bars'],
    ['Boss Hoggs', '731-2626', 'American', 'american'],
    ["Cattleman's Cafe", '731-0309', 'Family café', 'american'],
    ['City Hall Cafe & Grille', '398-2409', 'Café & grill', 'american'],
    ['Colorado Roadhouse', '507-4800', 'American', 'american'],
    ['The Malt Shop', '264-2784', 'Burgers, shakes & ice cream', 'american', 'sweets'],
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
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = s => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const tel = p => { const d = p.replace(/\D/g, ''); return d.length === 7 ? '+1970' + d : d.length === 10 ? '+1' + d : ''; };
  const nice = p => { const d = p.replace(/\D/g, ''); const t = d.length === 7 ? '970' + d : d; return t.length === 10 ? '(' + t.slice(0, 3) + ') ' + t.slice(3, 6) + '-' + t.slice(6) : p; };
  const map = n => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(n + ', Pagosa Springs, CO');
  function actions(name, phone, url) {
    return '<div class="eat-acts">' +
      (tel(phone) ? '<a class="eat-btn" data-k="call" href="tel:' + tel(phone) + '" aria-label="Call ' + esc(name) + ', ' + nice(phone) + '">Call</a>' : '') +
      '<a class="eat-btn" data-k="map" href="' + map(name) + '" target="_blank" rel="noopener" aria-label="Map: ' + esc(name) + '">Map</a>' +
      (url ? '<a class="eat-btn" data-k="web" href="' + esc(url) + '" target="_blank" rel="noopener">Website</a>' : '') + '</div>';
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
})();
