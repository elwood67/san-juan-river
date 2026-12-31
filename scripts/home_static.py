"""Writes today's forecast headlines and the local news list into index.html as plain HTML, so search engines (and
phones with scripts off) see real, fresh text on the first read instead of "Loading...". assets/site.js still redraws
all of it in the browser with live data. Run by the forecast workflow after ai_forecast.py and news.py.
Usage: python3 scripts/home_static.py [--check]   (--check: exit 1 if index.html would change, change nothing)
Never fails the workflow: on any problem it leaves index.html alone and says why."""
import html, json, re, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DEN = ZoneInfo('America/Denver')
SHOW, MAX, FRESH_D, STALE_D = 6, 12, 14, 3    # same numbers as the news code in assets/site.js


def esc(s):   # same as wxEsc in site.js
    return html.escape('' if s is None else str(s), quote=True).replace('&#x27;', '&#39;')


def inch(v):  # same as inch in site.js
    try:
        v = float(v)
    except (TypeError, ValueError):
        return '–'
    return ('%.1f' % v).rstrip('0').rstrip('.') if '.' in '%.1f' % v else str(v)


def parse(t):
    return datetime.fromisoformat(str(t).replace('Z', '+00:00'))


def load(name):
    try:
        return json.loads((ROOT / name).read_text(encoding='utf-8'))
    except Exception as e:
        print(f'home_static: no {name} ({e})')
        return None


def set_inner(doc, el_id, inner):
    """Replace the contents of the one element with this id (elements here hold no nested tag of the same kind)."""
    m = re.search(r'(<(div|ul|button)\b[^>]*\bid="' + el_id + r'"[^>]*>)(.*?)(</\2>)', doc, re.S)
    if not m:
        raise ValueError('no element #' + el_id)
    return doc[:m.start(3)] + inner + doc[m.end(3):]


def set_hidden(doc, el_id, hidden):
    m = re.search(r'<(section|button)\b[^>]*\bid="' + el_id + r'"[^>]*>', doc)
    if not m:
        raise ValueError('no element #' + el_id)
    tag = re.sub(r' hidden(?=[ >])', '', m.group(0))
    if hidden:
        tag = tag[:-1] + ' hidden>'
    return doc[:m.start()] + tag + doc[m.end():]


def forecast(doc, a):
    if not a or not a.get('headline'):
        return doc
    s = (a.get('snow') or {}).get('next24') or {}
    doc = set_inner(doc, 'hmWxV', esc(a['headline']))
    doc = set_inner(doc, 'hmWxS', ('About ' + inch(s.get('best')) + '″ of snow in town in the next 24 h (range ' + inch(s.get('low')) + '–' + inch(s.get('high')) + '″)')
                    if (s.get('high') or 0) > 0 else 'No snow expected in town in the next 24 h')
    w = a.get('wolf_creek') or {}
    if w.get('headline') and w.get('snow'):
        t = w['snow'].get('next24') or {}
        doc = set_inner(doc, 'hmWcV', esc(w['headline']))
        doc = set_inner(doc, 'hmWcS', ('About ' + inch(t.get('best')) + '″ at the ski area in the next 24 h') if (t.get('high') or 0) > 0
                        else 'No new snow expected at the ski area in the next 24 h')
    return doc


def news(doc, j, now):
    items = []
    if j and isinstance(j.get('items'), list) and j.get('checked') and now - parse(j['checked']) < timedelta(days=STALE_D):
        cut = now - timedelta(days=FRESH_D)
        for i in j['items']:
            try:
                d = parse(i['date'])
            except Exception:
                continue
            if i.get('title') and re.match(r'https?://', str(i.get('url', ''))) and cut <= d <= now + timedelta(hours=1):
                items.append((d, i))
        items.sort(key=lambda x: x[0], reverse=True)
    if not items:   # nothing fresh: keep the section hidden, as the page does
        doc = set_inner(doc, 'hmNews', '')
        return set_hidden(doc, 'homeNews', True)
    # Dates are written out ("Wed, Dec 30"), not "Today", because this HTML can sit for hours; the page swaps in Today/Yesterday.
    lis = ''.join('<li><a href="' + esc(i['url']) + '" target="_blank" rel="noopener" data-src="' + esc(i.get('key', '')) + '">' + esc(i['title']) +
                  '</a><div class="hn-meta"><span class="hn-src">' + esc(i.get('source', '')) + '</span> · ' + d.astimezone(DEN).strftime('%a, %b ') + str(d.astimezone(DEN).day) + '</div></li>'
                  for d, i in items[:SHOW])
    doc = set_inner(doc, 'hmNews', lis)
    extra = min(len(items), MAX) - SHOW
    doc = set_hidden(doc, 'hmNewsMore', extra <= 0)
    doc = set_inner(doc, 'hmNewsMore', ('+ ' + str(extra) + ' more') if extra > 0 else '')
    return set_hidden(doc, 'homeNews', False)


def main():
    path = ROOT / 'index.html'
    old = path.read_text(encoding='utf-8')
    try:
        new = news(forecast(old, load('ai-forecast.json')), load('news.json'), datetime.now(timezone.utc))
    except Exception as e:
        print('home_static: index.html left alone:', e)
        return 0
    if new == old:
        print('home_static: index.html already up to date')
        return 0
    if '--check' in sys.argv:
        print('home_static: index.html would change')
        return 1
    path.write_text(new, encoding='utf-8')
    print('home_static: wrote forecast headlines and', new.count('<li><a href="http'), 'news items into index.html')
    return 0


if __name__ == '__main__':
    sys.exit(main())
