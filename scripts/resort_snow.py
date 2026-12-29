#!/usr/bin/env python3
"""Resort-reported snow depths for the Powder board, read from each resort's own snow report.

Writes resort-snow.json, which the Snow & Ski page shows next to the natural (SNOTEL) depth. Runs with each
forecast run; the GitHub workflow calls it before Claude's forecast, and a failure here never stops the forecast.

    python scripts/resort_snow.py          read every resort and write resort-snow.json
    python scripts/resort_snow.py --dry    print what every source shows, with the text around each match; writes nothing

Only sources marked trusted=True are used for the page. A new source is added with trusted=False, checked with
--dry against the resort's own page, and switched on once its numbers match what a person sees on that page.
A resort with no readable trusted source is left out of the file, so the page shows a dash and a link, never a guess.

Sources are the resorts' own snow reports, and Ski New Mexico (the New Mexico ski areas' association, which posts
its members' daily reports). Commercial snow sites (OnTheSnow, OpenSnow and the like) are deliberately not used.
"""
import html, json, re, sys, urllib.request
from datetime import datetime, timezone

OUT = 'resort-snow.json'
UA = 'PagosaRiverWeatherSnow/1.0 (+https://elwood67.github.io/san-juan-river/; snow report reader, 3 times a day)'

# name on the page: list of (url, style, trusted). Styles are defined in read() below.
SOURCES = {
    'Wolf Creek': [
        ('https://wolfcreekski.com/snow-report-page', 'wolf', True),
        ('https://wolfcreekski.com/wcs-snow-report/', 'wolf', True),
    ],
    'Purgatory': [
        ('https://www.purgatory.ski/snow-report', 'number_first', True),
    ],
    'Telluride': [
        ('https://tellurideskiresort.com/snow-report-pdf', 'label_first', True),   # a PDF: needs pypdf (pip install pypdf)
    ],
    'Red River': [
        ('https://www.redriverskiarea.com/winter/winter-mountain/snow-report/', 'label_first', True),
        ('https://skinewmexico.com/snow-report/red-river-ski', 'skinm', True),
    ],
    'Angel Fire': [
        ('https://www.angelfireresort.com/snow-report', 'label_first', True),   # checked Dec 28 2026: 30" matched the resort's page
        ('https://www.angelfireresort.com/the-mountain/snow-report', 'label_first', True),
    ],
    'Taos Ski Valley': [
        ('https://skinewmexico.com/snow-report/taos-ski-valley-snow-report', 'skinm', True),
    ],
    # Vail Resorts pages carry their report as data inside the page; checked Dec 28 2026 (Breckenridge 21", Vail 29",
    # Beaver Creek 25", Keystone 20"). These sites can take 20+ s to answer, so fetch() gives them 45 s.
    'Breckenridge': [('https://www.breckenridge.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx', 'vail', True)],
    'Vail': [('https://www.vail.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx', 'vail', True)],
    'Beaver Creek': [('https://www.beavercreek.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx', 'vail', True)],
    'Keystone': [('https://www.keystoneresort.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx', 'vail', True)],
    # Not readable this way (Dec 28 2026): the Colorado Ski Country USA page and the other Colorado resorts' own pages fill
    # their numbers in with JavaScript, Steamboat answers with a bot-blocker page, and Crested Butte's report address 404s.
    # Those rows keep the station depth and the link to the resort's own report.
}

CSCUSA = 'https://www.coloradoski.com/resorts/'
Q = r'(?:"|″|”|\'\'|\s?in(?:ches)?\b)'          # an inch mark after a number
N = r'(\d{1,3})'
MONTHS = {m: i + 1 for i, m in enumerate(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}
DRY = '--dry' in sys.argv


def fetch(url):
    slow = any(d in url for d in ('vail.com', 'beavercreek.com', 'keystoneresort.com', 'breckenridge.com'))
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5'})
    with urllib.request.urlopen(req, timeout=45 if slow else 20) as r:
        ctype = r.headers.get('Content-Type', '')
        raw = r.read(3_000_000)
    if 'pdf' in ctype or raw[:5] == b'%PDF-':
        try:
            import io, pypdf
        except ImportError:
            raise ValueError('the page is a PDF; install the PDF reader with: python -m pip install pypdf')
        pdf = pypdf.PdfReader(io.BytesIO(raw))
        return html.escape(' '.join((pg.extract_text() or '') for pg in pdf.pages[:3]))   # escaped so to_text() reads it as plain text
    return raw.decode('utf-8', 'replace')


def to_text(page):
    """Visible text plus meta descriptions, with tags stripped and spaces collapsed."""
    metas = ' '.join(re.findall(r'<meta[^>]+(?:name|property)=["\'](?:og:)?description["\'][^>]*content=["\']([^"\']*)', page, re.I))
    body = re.sub(r'(?is)<(script|style|noscript)\b.*?</\1>', ' ', page)
    body = re.sub(r'(?s)<[^>]+>', ' ', body)
    return re.sub(r'\s+', ' ', html.unescape(metas + ' | ' + body)).strip()


def around(text, m, width=90):
    a, b = max(0, m.start() - width), min(len(text), m.end() + width)
    return ('…' if a else '') + text[a:b] + ('…' if b < len(text) else '')


def parse_date(s):
    """'07:38 AM, December 28, 2026' / 'Feb 02, 2026 - 07:02' / 'December 28, 2026' -> ISO local time (no zone), or None."""
    m = re.search(r'([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})', s)
    if not m or m.group(1)[:3].lower() not in MONTHS:
        return None
    t = re.search(r'(\d{1,2}):(\d{2})\s*([AaPp][Mm])?', s)
    h, mi = (int(t.group(1)), int(t.group(2))) if t else (0, 0)
    if t and t.group(3):
        h = h % 12 + (12 if t.group(3).lower() == 'pm' else 0)
    try:
        return datetime(int(m.group(3)), MONTHS[m.group(1)[:3].lower()], int(m.group(2)), h, mi).isoformat(timespec='minutes') + ('' if t else '|date')
    except ValueError:
        return None


DATE_PATTERNS = [
    r'last updated by resort\s*:?\s*([A-Za-z]+\.?\s+\d{1,2},?\s+\d{4})',
    r'updated\s*:?\s*(\d{1,2}:\d{2}\s*[AaPp][Mm],?\s*[A-Za-z]+\.?\s+\d{1,2},?\s+\d{4})',
    r'updated\s*:?\s*([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}\s*-\s*\d{1,2}:\d{2})',
    r'([A-Za-z]+day,\s*[A-Za-z]+\s+\d{1,2},\s*\d{4})\s*Report Generated at\s*(\d{1,2}:\d{2}\s*[ap]m)',
    r'updated[^A-Za-z0-9]{0,6}([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})',
]


def find_date(text):
    for p in DATE_PATTERNS:
        m = re.search(p, text, re.I)
        if m:
            s = ' '.join(g for g in m.groups() if g)
            iso = parse_date(s)
            if iso:
                return iso, s, m
    return None, None, None


def read(text, style):
    """Returns (dict of numbers, the regex match used) or (None, None)."""
    if style == 'wolf':
        mid = re.search(r'midway\s*snow\s*depth\s*:?\s*' + N + r'\s*' + Q, text, re.I)
        top = re.search(r'summit\s*snow\s*depth\s*:?\s*' + N + r'\s*' + Q, text, re.I)
        if mid:
            return {'base': int(mid.group(1)), 'summit': int(top.group(1)) if top else None, 'label': 'Midway'}, mid
        return None, None
    if style == 'label_first':
        m = re.search(r'base\s*depth\s*:?\s*' + N + r'\s*' + Q + r'?\s*[-–]\s*' + N + r'\s*' + Q, text, re.I)
        if m:
            return {'base': int(m.group(1)), 'base_hi': int(m.group(2)), 'label': 'Base'}, m
        m = re.search(r'base\s*depth\s*:?\s*' + N + r'\s*' + Q, text, re.I)
        if m:
            return {'base': int(m.group(1)), 'label': 'Base'}, m
        return None, None
    if style == 'number_first':
        m = re.search(N + r'\s*' + Q + r'\s*base\s*depth', text, re.I)
        if m:
            return {'base': int(m.group(1)), 'label': 'Base'}, m
        return None, None
    if style == 'mid':
        m = re.search(r'mid[- ]?(?:mt|mtn|mountain)\.?\s*(?:snow\s*)?depth\s*:?\s*' + N + r'\s*' + Q, text, re.I) or \
            re.search(N + r'\s*' + Q + r'\s*mid[- ]?(?:mt|mtn|mountain)\.?\s*(?:snow\s*)?depth', text, re.I)
        if m:
            return {'base': int(m.group(1)), 'label': 'Midway'}, m
        return None, None
    if style == 'vail':   # Vail Resorts pages carry their report as JSON, e.g. "BaseDepth":{"Inches":"29",...}
        m = re.search(r'"BaseDepth"\s*:\s*\{[^}]*?"Inches"\s*:\s*"?(\d{1,3})', text)
        if m:
            return {'base': int(m.group(1)), 'label': 'Base'}, m
        return None, None
    if style == 'skinm':
        m = re.search(N + r'\s*inch(?:es)?\s*of\s*base\s*depth', text, re.I)
        if m:
            return {'base': int(m.group(1)), 'label': 'Base'}, m
        return None, None
    raise ValueError('unknown style ' + style)


_cs = None
def cscusa_block(name):
    """The text of one resort's snow-report box on Colorado Ski Country USA's member-resorts page."""
    global _cs
    if _cs is None:
        _cs = to_text(fetch(CSCUSA))
        if DRY:
            blocks = re.findall(r'([A-Z][A-Za-z\- ]{2,30}?) Snow Report (?:Today: [^ ]+ )?24hr ' + N + r'\s*' + Q + r' 48hr ' + N + r'\s*' + Q + r' Mid-Mt Depth\s*(\d{1,3})?', _cs)
            print('  Colorado Ski Country USA page: ' + (f'{len(_cs):,} characters; resort boxes found: ' + '; '.join(f'{b[0]} = {b[3] or "blank"}"' for b in blocks) if blocks else 'no resort boxes found. Start: ' + _cs[:300]))
    m = re.search(re.escape(name) + r'\s+Snow Report.{0,160}?Mid-Mt Depth\s*' + N + r'\s*' + Q, _cs)
    if not m:
        raise ValueError(f'no "{name}" box with a Mid-Mt Depth on the Colorado Ski Country page')
    return m.group(0)


def sane(v):
    return v['base'] is not None and 0 <= v['base'] <= 300 and (v.get('base_hi') is None or v['base'] <= v['base_hi'] <= 300)


def main():
    now = datetime.now(timezone.utc)
    out, failed = {}, {}
    for name, cands in SOURCES.items():
        if DRY:
            print('\n=== ' + name)
        for url, style, trusted in cands:
            if not DRY and not trusted:
                continue
            try:
                real = url
                page = '' if style == 'cscusa' else fetch(real)
                text = page if style == 'vail' else to_text(page)
                if style == 'auto':
                    if DRY:
                        print(f'  [NOT YET TRUSTED] {real}  (trying every style)  {len(page):,} bytes')
                        for st in ('label_first', 'number_first', 'mid', 'vail'):
                            v2, m2 = read(page if st == 'vail' else text, st)
                            print(f'    {st}:', v2 if v2 else '-', ('  <- ' + around(page if st == 'vail' else text, m2, 70)) if m2 else '')
                        for mm in list(re.finditer(r'depth[^.|]{0,30}?' + N + r'\s*' + Q + r'|' + N + r'\s*' + Q + r'[^.|]{0,20}?depth', text, re.I))[:4]:
                            print('    "depth" seen:', around(text, mm, 50))
                        # numbers filled in by JavaScript often sit in the page's own data: show where it mentions depth
                        for mm in list(re.finditer(r'(?i)["\']?[a-z_]*(?:base|depth|snowdepth)[a-z_]*["\']?\s*[:=]\s*["\']?\d{1,3}', page))[:5]:
                            print('    in page data:', page[max(0, mm.start() - 60):mm.end() + 60].replace('\n', ' '))
                        if len(page) < 2000:
                            print('    whole page (short, probably a redirect or block):', re.sub(r'\s+', ' ', page)[:300])
                    continue
                if style == 'cscusa':
                    text = cscusa_block(url[7:])
                val, m = read(text, 'mid' if style == 'cscusa' else style)
                if style == 'cscusa' and val and val['base'] == 0:
                    val, m = None, None   # the association page shows 0" when it has no report
                iso, dtxt, dm = find_date(text)
                if DRY:
                    print(f'  [{"trusted" if trusted else "NOT YET TRUSTED"}] {real}  ({style})')
                    print('    numbers:', val if val else 'NONE FOUND')
                    if m: print('    matched:', around(text, m))
                    print('    report date:', (dtxt + '  ->  ' + iso) if iso else 'none found')
                    for p in ('base', 'summit', 'midway'):   # every place the page mentions it, to spot a wrong match
                        for mm in list(re.finditer(p + r'[^.|]{0,40}?' + N + r'\s*' + Q, text, re.I))[:3]:
                            print(f'    "{p}" seen:', around(text, mm, 50))
                if not val:
                    raise ValueError('no snow depth found on the page')
                if not sane(val):
                    raise ValueError('number out of range: ' + json.dumps(val))
                if trusted and name not in out:
                    rec = {k: v for k, v in val.items() if v is not None}
                    rec['source'] = real
                    if iso:
                        rec['reported'], rec['reported_text'] = iso.replace('|date', ''), dtxt
                        if iso.endswith('|date'): rec['date_only'] = True
                    out[name] = rec
                    if not DRY:
                        break
            except Exception as e:
                if DRY:
                    print(f'  [{"trusted" if trusted else "NOT YET TRUSTED"}] {url}  -> FAILED: {e}')
                failed.setdefault(name, []).append(f'{url}: {e}')
        if name not in out:
            print(f'{name}: no resort number ({"; ".join(failed.get(name, ["no trusted source"]))})')
        elif not DRY:
            r = out[name]
            print(f"{name}: {r['label']} {r['base']}{'-' + str(r['base_hi']) if 'base_hi' in r else ''}\" (reported {r.get('reported', 'no date')}) from {r['source']}")
    if DRY:
        print('\nDry run: nothing written. Used on the page would be:')
        for n, r in out.items():
            print(f"  {n}: {r['label']} {r['base']}{'-' + str(r['base_hi']) if 'base_hi' in r else ''}\" reported {r.get('reported', 'no date')}")
        return
    with open(OUT, 'w') as f:
        json.dump({'checked': now.isoformat(timespec='minutes'), 'resorts': out,
                   'failed': {k: v for k, v in failed.items() if k not in out}}, f, indent=1)
    print(f'Saved {OUT}: {len(out)} of {len(SOURCES)} resorts.')


if __name__ == '__main__':
    main()
