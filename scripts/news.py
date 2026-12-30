#!/usr/bin/env python3
"""Local headlines for the Home page: titles and links only, read from each source's own RSS feed.

Writes news.json, which the Home page shows as "Pagosa news". Runs with each forecast run; the GitHub
workflow calls it before Claude's forecast, and a failure here never stops the forecast.

    python scripts/news.py          read every source and write news.json
    python scripts/news.py --dry    print what each source gives and what's kept or skipped, and why; writes nothing

Only the headline, the link, the source's name and the date are kept. Nothing from the stories themselves is
copied: every headline links to the story on the source's own site.

Sources: the Town's and the County's official news, and Pagosa Daily Post. Sources are added only through a feed
the publisher offers (RSS), or with the publisher's OK. The Pagosa Springs
SUN has no feed; it goes in once the SUN says yes (see SUN below).

Pagosa Daily Post mixes local news with editorials, humor columns, essays and reprinted state and national
stories. The page keeps it local and neutral: opinion, humor and essays are skipped, anything naming national
politicians or parties is skipped, and other stories are kept only when they name a local place.
"""
import html, json, os, re, sys, urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

OUT = 'news.json'
UA = 'PagosaNow/1.0 (+https://pagosanow.com/; headline reader, 3 times a day)'
KEEP_DAYS = 21          # how long a headline stays in the file (the page shows two weeks)
KEEP_MAX = 40

SOURCES = [
    {'key': 'town', 'name': 'Town of Pagosa Springs', 'home': 'https://www.pagosasprings.co.gov/CivicAlerts.aspx',
     'feed': 'https://www.pagosasprings.co.gov/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml',
     'host': 'pagosasprings.co.gov', 'rule': 'all'},
    {'key': 'county', 'name': 'Archuleta County', 'home': 'https://www.archuletacounty.gov/community/welcome-to-archuleta-county/news/',
     'feed': 'https://www.archuletacounty.gov/feed/', 'host': 'archuletacounty.gov', 'rule': 'all'},
    {'key': 'dailypost', 'name': 'Pagosa Daily Post', 'home': 'https://pagosadailypost.com/',
     'feed': 'https://pagosadailypost.com/feed/', 'host': 'pagosadailypost.com', 'rule': 'local'},
]
# SUN = {'key': 'sun', 'name': 'Pagosa Springs SUN', 'home': 'https://www.pagosasun.com/', ...}   # waiting on the SUN's OK

SKIP_CATS = {'opinion/letters', 'humor/fiction', 'essays/poetry'}
SKIP_PREFIX = re.compile(r"^\s*(EDITORIAL|READY,\s*FIRE,\s*AIM|ESSAY|LETTER|OPINION|COLUMN|GUEST COLUMN|POETRY|HUMOR)\b", re.I)
ALWAYS_CATS = {'arts/entertainment', 'business', 'community'}   # local shows, events and business news; checked by hand Dec 29 2026
# (WinterFest 2027 sign-ups, filed under Business, was being skipped)
LOCAL = re.compile(r"\b(Pagosa|Archuleta|Wolf Creek|San Juan|Chromo|Arboles|PAWSD|PLPOA|Navajo (State Park|Lake|River)|"
                   r"Chimney Rock|Piedra|Blanco|Reservoir Hill|Pirates|Sisson Library|Stevens Field|Southern Ute|WinterFest|ColorFest|Chamber of Commerce)\b", re.I)
POLITICS = re.compile(r"\b(Trump|Biden|Harris|Vance|Obama|Democrats?|Democratic Party|Republicans?|GOP|MAGA|Congress(ional)?|"
                      r"Senators?|Boebert|Hurd|Bennet|Hickenlooper|Polis|White House|Delegation)\b", re.I)
INVISIBLE = re.compile('[\u200b\u200c\u200d\u2060\ufeff\u00ad]')


def clean(s, cap=180):
    s = INVISIBLE.sub('', html.unescape(s or ''))
    s = re.sub(r'<[^>]+>', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s if len(s) <= cap else s[:cap - 1].rstrip() + '…'


def parse_feed(xml_text):
    """RSS 2.0 items as dicts: title, link, date (aware datetime or None), cats, desc."""
    if isinstance(xml_text, str):
        xml_text = xml_text.encode('utf-8')   # ElementTree refuses a str that carries an encoding="..." declaration
    xml_text = xml_text.lstrip(b'\xef\xbb\xbf \t\r\n')   # the County's feed starts with a blank line, which strict XML refuses
    root = ET.fromstring(xml_text)
    out = []
    for it in root.iter('item'):
        def t(tag):
            e = it.find(tag)
            return e.text if e is not None and e.text else ''
        try:
            d = parsedate_to_datetime(t('pubDate')) if t('pubDate') else None
            if d is not None and d.tzinfo is None:
                d = d.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            d = None
        out.append({'title': clean(t('title')), 'link': (t('link') or '').strip(), 'date': d,
                    'cats': [clean(c.text).lower() for c in it.findall('category') if c.text], 'desc': clean(t('description'), 600)})
    return out


def decide(src, it):
    """(keep, reason)"""
    if not it['title'] or not it['link']:
        return False, 'no title or link'
    u = urlparse(it['link'])
    if u.scheme not in ('http', 'https') or not (u.hostname or '').endswith(src['host']):
        return False, 'link not on ' + src['host']
    if src['rule'] == 'all':
        return True, 'official news'
    if set(it['cats']) & SKIP_CATS or SKIP_PREFIX.search(it['title']):
        return False, 'opinion / humor / essay'
    text = it['title'] + ' ' + it['desc']
    if POLITICS.search(text):
        return False, 'national politics'
    if set(it['cats']) & ALWAYS_CATS:
        return True, 'local events, arts or business'
    if LOCAL.search(text):
        return True, 'names a local place'
    return False, 'not clearly local'


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/rss+xml, application/xml, text/xml'})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read()   # bytes: the parser reads the feed's own encoding declaration


def merge(old_items, new_items, now):
    by = {i['url']: i for i in old_items if i.get('url')}
    for i in new_items:
        by[i['url']] = i          # a new read replaces the old copy (titles sometimes get fixed)
    cut = now - timedelta(days=KEEP_DAYS)
    keep = [i for i in by.values() if i.get('date') and datetime.fromisoformat(i['date'].replace('Z', '+00:00')) >= cut]
    keep.sort(key=lambda i: i['date'])   # oldest first, so the first post of a shared announcement is the one kept
    seen, out = {}, []
    for i in keep:   # the Town and the County often post the same announcement word for word: show it once
        k = re.sub(r'[^a-z0-9]+', ' ', i['title'].lower()).strip()
        t = datetime.fromisoformat(i['date'].replace('Z', '+00:00'))
        if k in seen and t - seen[k] < timedelta(days=3):
            continue   # same headline within 3 days; a weekly "Road Maintenance Update" still shows each week
        seen[k] = t; out.append(i)
    out.sort(key=lambda i: i['date'], reverse=True)
    return out[:KEEP_MAX]


def run(dry=False, fetcher=fetch, now=None, old=None):
    now = now or datetime.now(timezone.utc)
    if old is None:
        try:
            with open(OUT, encoding='utf-8') as f:
                old = json.load(f)
        except (OSError, ValueError):
            old = {}
    found, status = [], []
    for src in SOURCES:
        try:
            items = parse_feed(fetcher(src['feed']))
        except Exception as e:   # one source failing never stops the others
            status.append({'key': src['key'], 'name': src['name'], 'ok': False, 'error': str(e)[:160]})
            if dry:
                print(f"{src['name']}: FAILED {e}")
            continue
        kept = 0
        for it in items:
            ok, why = decide(src, it)
            if dry:
                print(f"  {'KEEP' if ok else 'skip'}  [{why}]  {it['title'][:90]}")
            if ok and it['date']:
                kept += 1
                found.append({'title': it['title'], 'url': it['link'], 'source': src['name'], 'key': src['key'],
                              'date': it['date'].astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')})
        status.append({'key': src['key'], 'name': src['name'], 'home': src['home'], 'ok': True, 'read': len(items), 'kept': kept})
        if dry:
            print(f"{src['name']}: {len(items)} in the feed, {kept} kept")
    items = merge(old.get('items', []), found, now)
    out = {'checked': now.strftime('%Y-%m-%dT%H:%M:%SZ'), 'sources': status, 'items': items}
    if dry:
        print(f'{len(items)} headlines would be in {OUT}')
        return out
    if not any(s['ok'] for s in status) and old.get('items'):
        out['items'] = merge(old.get('items', []), [], now)   # every source down: keep what we had
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"news.json: {len(out['items'])} headlines; " + ', '.join(f"{s['name']} {'ok (' + str(s['kept']) + ' kept)' if s['ok'] else 'FAILED'}" for s in status))
    return out


if __name__ == '__main__':
    run(dry='--dry' in sys.argv)
