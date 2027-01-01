// Writes the Eat & Drink list into eat.html as plain HTML, so search engines (and phones with scripts off) see every
// place on the first read. It runs the page's own assets/eat.js against a tiny stand-in for the browser, so the HTML
// is exactly what the script would draw; eat.js still redraws it in the browser (filters, menu upgrades).
// Usage: node scripts/eat_static.js [shop] [--check]   (shop: the Shop Local page, shop.html from assets/shop.js;
//        --check: exit 1 if the page is out of date, change nothing)
// Run by the forecast workflow; also safe to run by hand after editing PLACES in assets/eat.js.
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const PAGE = process.argv.includes('shop') ? 'shop' : 'eat';
const START = '<!-- EAT-STATIC:start (written by scripts/eat_static.js' + (PAGE === 'shop' ? ' shop' : '') + '; edit assets/' + PAGE + '.js instead) -->';
const END = '<!-- EAT-STATIC:end -->';

function el() {
  return { innerHTML: '', hidden: true, dataset: {}, addEventListener() {}, setAttribute() {} };
}
function build() {
  const els = { eat: el(), eatFeat: el(), eatChips: el(), eatList: el() };
  let links = {};
  try { links = JSON.parse(fs.readFileSync(path.join(ROOT, PAGE + '-links.json'), 'utf8')).links || {}; } catch (e) { /* no menu upgrades */ }
  const fakeFetch = async () => ({ ok: true, json: async () => ({ links }) });
  const document = { getElementById: id => els[id] || null, querySelectorAll: () => [] };
  const src = fs.readFileSync(path.join(ROOT, 'assets', PAGE + '.js'), 'utf8');
  new Function('document', 'window', 'fetch', 'URL', src)(document, { EAT_STATIC: true }, fakeFetch, URL);
  return new Promise(res => setTimeout(() => res(els), 50));   // let the menu-upgrade fetch finish and redraw
}

(async () => {
  const els = await build();
  if (!els.eatList.innerHTML.includes('eat-row')) { console.error('eat_static: ' + PAGE + '.js drew no list; ' + PAGE + '.html left alone'); process.exit(1); }
  const file = path.join(ROOT, PAGE + '.html');
  const html = fs.readFileSync(file, 'utf8');
  const a = html.indexOf(START), b = html.indexOf(END);
  if (a < 0 || b < a) { console.error('eat_static: markers not found in ' + PAGE + '.html'); process.exit(1); }
  const block = START + '\n    <div id="eatFeat">' + els.eatFeat.innerHTML + '</div>\n    <div class="fm-chips eat-chips" id="eatChips" role="group" aria-label="Show"></div>\n    <div id="eatList">' + els.eatList.innerHTML + '</div>\n    ' + END;
  const out = html.slice(0, a) + block + html.slice(b + END.length);
  const places = (els.eatList.innerHTML.match(/class="eat-row/g) || []).length;
  if (out === html) { console.log('eat_static: ' + PAGE + '.html already up to date (' + places + ' rows)'); return; }
  if (process.argv.includes('--check')) { console.log('eat_static: ' + PAGE + '.html is out of date'); process.exit(1); }
  fs.writeFileSync(file, out);
  console.log('eat_static: wrote ' + places + ' rows into ' + PAGE + '.html');
})();
