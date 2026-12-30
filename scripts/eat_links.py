#!/usr/bin/env python3
"""Weekly check of the Eat & Drink page's restaurant links: finds each site's menu page and notices sites that stopped answering.

Reads the SITES list out of assets/eat.js and writes eat-links.json:
    {"checked": ..., "links": {"<name>": {"ok": true, "status": 200, "menu": "https://.../menu", "fails": 0, "dead": false}}}
The page shows "Menu" where a menu page was found, "Website" otherwise, and hides a link once it fails two weekly checks in a row.

Runs with the forecast workflow, but only once a week (it skips if eat-links.json is under 6 days old).
    python scripts/eat_links.py            normal run
    python scripts/eat_links.py --force    check now regardless of age
    python scripts/eat_links.py --dry      print what it finds; write nothing (implies --force)

Facebook pages are not checked (Facebook blocks automated visits); they always count as fine.
One request per site, 2 seconds apart, honest User-Agent. A site that answers "forbidden" (it blocks bots) counts as up.
A site with an expired security certificate counts as failing: visitors' browsers would show a warning page.
"""
import html, json, re, sys, time, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

EAT_JS = 'assets/eat.js'
OUT = 'eat-links.json'
UA = 'PagosaNow/1.0 (+https://pagosanow.com/; weekly link check for the Eat & Drink page)'
MENU_HOSTS = ('res-menu.com', 'toasttab.com', 'toast.app', 'popmenu.com', 'spoton.com', 'square.site', 'clover.com', 'menufy.com',
              'order.online', 'chownow.com', 'singleplatform.com', 'menupages.com')


def read_sites(path=EAT_JS):
    s = open(path, encoding='utf-8').read()
    m = re.search(r'/\* SITES:start[^*]*\*/\s*const SITES = (\{.*?\});\s*/\* SITES:end \*/', s, re.S)
    if not m:
        raise SystemExit('SITES block not found in ' + path)
    return json.loads(m.group(1))


class Links(HTMLParser):
    def __init__(self):
        super().__init__(); self.out = []; self._href = None; self._text = []
    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            self._href = dict(attrs).get('href'); self._text = []
    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)
    def handle_endtag(self, tag):
        if tag == 'a' and self._href is not None:
            self.out.append((self._href, ' '.join(''.join(self._text).split()))); self._href = None


def find_menu(base, page_html):
    """The page's menu link: a link whose text is Menu (or Food/Our Menu...) or whose address has /menu, or a known menu host."""
    p = Links()
    try:
        p.feed(page_html)
    except Exception:
        return None
    base_host = urlparse(base).hostname or ''
    best = None
    for href, text in p.out:
        if not href or href.startswith(('#', 'mailto:', 'tel:', 'javascript:')):
            continue
        u = urljoin(base, html.unescape(href))
        pu = urlparse(u)
        if pu.scheme not in ('http', 'https'):
            continue
        t = text.lower()
        host = pu.hostname or ''
        same_site = bool(base_host) and '.'.join(host.split('.')[-2:]) == '.'.join(base_host.split('.')[-2:])   # www.x.com and x.com are one site
        menu_text = re.fullmatch(r'(view |our |see |the |food |full |dinner |lunch |breakfast |brunch |drink |)menus?( & drinks| and drinks|)', t) is not None
        menu_path = re.search(r'/menus?(/|$|\.|-|\?)', pu.path.lower() + ('?' if pu.query else '')) is not None
        menu_host = any(host == h or host.endswith('.' + h) for h in MENU_HOSTS)
        if not (menu_text or menu_path):
            continue   # a link on an ordering site is not a menu unless it says so
        if re.search(r'reserv|booking|datetime=', (pu.path + '?' + pu.query).lower()):
            continue   # reservation links (they can carry a stale date)
        if same_site and pu.path in ('', '/') and not pu.query:
            continue   # a "Menu" link back to the home page is no better than the Website link
        score = (3 if menu_text else 0) + (2 if menu_path else 0) + (1 if menu_host else 0)
        if (same_site or menu_host) and (best is None or score > best[0]):
            best = (score, u.split('#')[0])
    return best[1] if best else None


def fetch(url, timeout=20):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,*/*;q=0.5'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.geturl(), r.read(600_000).decode('utf-8', 'replace')


def is_fb(url):
    h = urlparse(url).hostname or ''
    return h == 'facebook.com' or h.endswith('.facebook.com')


def check(sites, old, fetcher=fetch, pause=2.0, dry=False):
    out = {}
    for name, url in sites.items():
        prev = (old.get('links') or {}).get(name) or {}
        if is_fb(url):
            out[name] = {'ok': True, 'status': None, 'menu': None, 'fails': 0, 'dead': False, 'note': 'facebook, not checked'}
            continue
        try:
            status, final, body = fetcher(url)
            menu = find_menu(final, body)
            out[name] = {'ok': True, 'status': status, 'menu': menu, 'fails': 0, 'dead': False}
            if dry:
                print(f"  ok    {name}: {'menu ' + menu if menu else 'no menu link found'}")
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 406, 429):   # the site is up; it just turns away automated visitors
                out[name] = {'ok': True, 'status': e.code, 'menu': prev.get('menu'), 'fails': 0, 'dead': False, 'note': 'blocks automated checks'}
                if dry:
                    print(f"  ok    {name}: up, but blocks automated checks (HTTP {e.code}); keeping the Website link")
            else:
                fails = int(prev.get('fails', 0)) + 1
                out[name] = {'ok': False, 'status': e.code, 'menu': prev.get('menu'), 'fails': fails, 'dead': fails >= 2, 'error': str(e)[:140]}
                if dry:
                    print(f"  FAIL  {name}: {e} (fail #{fails})")
        except Exception as e:   # one bad site never stops the rest
            fails = int(prev.get('fails', 0)) + 1
            out[name] = {'ok': False, 'status': getattr(e, 'code', None), 'menu': prev.get('menu'), 'fails': fails,
                         'dead': fails >= 2, 'error': str(e)[:140]}
            if dry:
                print(f"  FAIL  {name}: {e} (fail #{fails})")
        if pause:
            time.sleep(pause)
    return out


def main(argv):
    dry = '--dry' in argv
    force = dry or '--force' in argv
    try:
        old = json.load(open(OUT, encoding='utf-8'))
    except (OSError, ValueError):
        old = {}
    now = datetime.now(timezone.utc)
    if not force and old.get('checked'):
        try:
            if now - datetime.fromisoformat(old['checked'].replace('Z', '+00:00')) < timedelta(days=6):
                print('eat-links.json is under 6 days old; skipping (use --force to check now)')
                return 0
        except ValueError:
            pass
    sites = read_sites()
    links = check(sites, old, dry=dry)
    found = sum(1 for v in links.values() if v.get('menu'))
    dead = [k for k, v in links.items() if v.get('dead')]
    failing = [k for k, v in links.items() if not v.get('ok')]
    print(f'{len(links)} sites: {found} menu pages found, {len(failing)} not answering' + (f' ({", ".join(failing)})' if failing else '') +
          (f'; hidden after 2 failed checks: {", ".join(dead)}' if dead else ''))
    if dry:
        return 0
    json.dump({'checked': now.strftime('%Y-%m-%dT%H:%M:%SZ'), 'links': links}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
