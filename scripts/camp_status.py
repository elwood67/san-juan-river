"""Camping page status: fire restrictions and Forest Service campground open/closed, written to camp.json.
Run by the forecast workflow. Reads three kinds of public pages:
  - San Juan National Forest fire page: the first paragraph under its "Fire Restrictions" heading
  - Archuleta County Sheriff fire page: its alert banner heading (e.g. "Archuleta County is in Stage 1 Fire Restrictions")
  - each Pagosa-district campground page: its "Site Open" / "Site Closed" label
Each source keeps its own words and its own time checked. If a page can't be read or doesn't look the way we expect,
the last good value is kept (with its old time) rather than guessed, so the page can say how old it is.
Usage: python3 scripts/camp_status.py [--dry]   (--dry: print what it found, write nothing)"""
import html, json, re, sys, time, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'camp.json'
UA = 'PagosaNow/1.0 (+https://pagosanow.com; camping status, a few requests a day)'
FOREST_FIRE = 'https://www.fs.usda.gov/r02/sanjuan/fire/info'
COUNTY_FIRE = 'https://sheriff.archuletacounty.gov/divisions/emergency-operations/fire-updates-and-information/'
CAMPS = ['blanco-river-group-campground', 'bridge-campground', 'cimarrona-campground', 'east-fork-campground',
         'lower-piedra-campground', 'palisades-horse-campground', 'teal-campground', 'ute-campground',
         'west-fork-campground', 'williams-creek-campground']
CAMP_URL = 'https://www.fs.usda.gov/r02/sanjuan/recreation/'


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html'})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read().decode('utf-8', 'replace')


def text(s):
    s = re.sub(r'<[^>]+>', ' ', s)
    return re.sub(r'\s+', ' ', html.unescape(s)).strip()


def level(s):
    """'none', 'stage2', 'stage1' or 'unknown', from a sentence in the source's own words."""
    t = s.lower()
    if re.search(r'\bno (fire )?restrictions\b', t) or re.search(r'restrictions (have been|are) (lifted|rescinded)', t):
        return 'none'
    if re.search(r'stage\s*(2|ii)\b', t):
        return 'stage2'
    if re.search(r'stage\s*(1|i)\b', t):
        return 'stage1'
    return 'unknown'


def forest_fire(h):
    m = re.search(r'<h2[^>]*>\s*Fire Restrictions\s*</h2>\s*(<p[^>]*>.*?</p>)', h, re.S | re.I)
    if not m:
        raise ValueError('no "Fire Restrictions" heading with a paragraph after it')
    s = text(m.group(1))
    keep = [x for x in re.split(r'(?<=[.!?])\s+(?=[A-Z])', s) if re.search(r'restriction|stage|prohibit|rescind|lifted|in effect', x, re.I) and not x.rstrip().endswith(':')]
    s = ' '.join(keep) if keep else s   # just the sentences about restrictions, not the safety tips after them
    if not (10 <= len(s) <= 600):
        raise ValueError('fire paragraph looks wrong: ' + s[:80])
    return {'level': level(s), 'text': s, 'url': FOREST_FIRE}


def county_fire(h):
    m = re.search(r'<h2[^>]*class="[^"]*alerts-dlx-title[^"]*"[^>]*>(.*?)</h2>(.*?)</section>', h, re.S | re.I)
    if m:
        head = text(m.group(1))
        sub = text(m.group(2))
        s = head + ('. ' + sub if sub else '')
        if 10 <= len(head) <= 200 and re.search(r'restriction|fire|burn', head, re.I):
            return {'level': level(head), 'text': s[:300], 'url': COUNTY_FIRE}
    t = text(h)
    m = re.search(r'There are no (fire )?restrictions in effect for Archuleta County', t, re.I)
    if m:
        return {'level': 'none', 'text': m.group(0), 'url': COUNTY_FIRE}
    raise ValueError('no alert banner and no "no restrictions" sentence')


def camp_status(h):
    m = re.search(r'class="status__heading[^"]*"[^>]*>\s*Site (Open|Closed)\s*<', h)
    if not m:
        raise ValueError('no Site Open/Closed label')
    return m.group(1).lower()


def main():
    dry = '--dry' in sys.argv
    now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    try:
        old = json.loads(OUT.read_text(encoding='utf-8'))
    except Exception:
        old = {}
    out = {'checked': now, 'fire': dict(old.get('fire') or {}), 'campgrounds': dict(old.get('campgrounds') or {})}
    problems = []
    for key, url, fn in (('forest', FOREST_FIRE, forest_fire), ('county', COUNTY_FIRE, county_fire)):
        try:
            v = fn(get(url))
            v['checked'] = now
            out['fire'][key] = v
            print(f'fire/{key}: {v["level"]}: {v["text"][:110]}')
        except Exception as e:
            problems.append(f'fire/{key}: {e}')
    for slug in CAMPS:
        try:
            out['campgrounds'][slug] = {'status': camp_status(get(CAMP_URL + slug)), 'checked': now}
            print(f'{slug}: {out["campgrounds"][slug]["status"]}')
        except Exception as e:
            problems.append(f'{slug}: {e}')
        time.sleep(1)
    for p in problems:
        print('kept the old value for', p)
    if dry:
        print('(dry run: camp.json not written)')
        return 0
    OUT.write_text(json.dumps(out, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
    print('camp_status: wrote camp.json' + (f' ({len(problems)} kept from before)' if problems else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main())
