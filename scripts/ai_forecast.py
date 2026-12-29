"""Claude's own Pagosa Springs forecast, made from live data every few hours.

Runs in a GitHub Action (.github/workflows/ai-forecast.yml) and writes ai-forecast.json,
which the page reads. Same approach as a hand-made forecast that beat the NWS on Dec 22 2026:
look at what's actually happening (airport readings, dry air, what's falling upstream),
compare the computer models against the NWS, then make a call.

Data (all public, no keys): NWS forecast, hourly, gridded snowfall, alerts and the Grand Junction
forecaster discussion; NWS station readings for Pagosa and towns upwind; Open-Meteo hourly model
output (HRRR, NWS model blend, European, GFS).

Checks before anything is saved (it prints ok/FAIL for each):
  * the reply is the expected JSON
  * Claude's snow numbers run low <= best <= high, and its best guess is no higher than the
    wettest source plus half an inch (it may go below every source, as it did on Dec 22)
  * every number in its text appears in the data it was given or in its own estimate
If any check fails, the previous forecast stays up and the run is marked failed.

Created by Dave Tuggle.
"""
import json, os, re, sys, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

LAT, LON = 37.2694, -107.0098            # downtown Pagosa Springs, NWS grid GJT 142,16
HOME = 'KPSO'                            # Stevens Field, Pagosa
UPWIND = ['KDRO', 'KCEZ', 'KFMN', 'KTEX'] # Durango, Cortez, Farmington, Telluride
MODELS = {'gfs_hrrr': 'HRRR (short-range, high-detail)', 'ncep_nbm_conus': 'NWS model blend',
          'ecmwf_ifs025': 'European', 'gfs_global': 'GFS'}
# Wolf Creek ski area: centre of its OpenStreetMap outline, its NWS grid square (Pueblo office) and the
# Wolf Creek Summit SNOTEL station 2.3 km away
WC = {'lat': 37.4640, 'lon': -106.7840, 'grid': 'PUB/16,35', 'snotel': '874:CO:SNTL',
      'tz': -8}   # the station reports in UTC-8 (NRCS dataTimeZone), an hour behind Pagosa's MST
# "On this day in Pagosa": the downtown NWS co-op weather station (daily records Dec 1906 - Jan 2020)
# and the USGS river gauge in town (daily averages since Oct 1935)
HIST = {'coop': '056258', 'usgs': '09342500'}
ROADS = os.environ.get('ROADS_URL', 'https://pagosa-talk.knightspursuit.workers.dev/api/roads')   # CDOT's Wolf Creek Pass report, trimmed by the Pagosa Talk Worker
OTD_VERSION = 2   # bump to make today's "on this day" be rewritten once (v2: stale river readings are no longer shown as current)
# "What's good today": the visitor center's own activity categories, with the id of each one's listing page there
VP = 'https://www.visitpagosasprings.com/index.php?section=things-to-do-activities&season=&subcategory_id='
ACTIVITIES = {
    'Art Experiences': 126, 'ATVs & Jeeps': 8, 'Biking': 9, 'Boating': 10, 'Camping & Backpacking': 11, 'City Parks': 134,
    'Cross Country Skiing': 32, 'Cultural Experiences': 101, 'Disc Golf': 12, 'Dog Sled Tours': 132, 'Escape Room': 141,
    'Fall Foliage': 13, 'Fat Biking': 133, 'Fishing': 15, 'Floating / Tubing': 16, 'Galleries': 58, 'Golf': 17, 'Hiking': 18,
    'Historic Trains': 102, 'Horseback Riding': 19, 'Hot Air Balloons': 20, 'Hot Springs': 21, 'Ice Fishing': 33,
    'Outfitters & Guides': 139, 'Paddle Boarding': 27, 'Photography': 106, 'Rafting & Kayaking': 28, 'Rock Climbing': 124,
    'Running': 24, 'Scenic Drives': 25, 'Skateboarding': 140, 'Skiing / Snowboarding': 37, 'Sledding / Tubing': 35,
    'Sleigh & Wagon Rides': 36, 'Snowmobiling': 38, 'Snowshoeing': 39, 'Theatre': 99, 'Wildlife Viewing': 29, 'Yurt': 30}
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT, LOG = os.path.join(ROOT, 'ai-forecast.json'), os.path.join(ROOT, 'ai-forecast-log.json')
UA = {'User-Agent': '(Pagosa River & Snow, github.com/elwood67/san-juan-river)', 'Accept': 'application/geo+json'}
MODEL = os.environ.get('AI_MODEL') or 'claude-opus-5-6'
MAX_TOKENS = 16000   # Opus always thinks before answering, and that thinking counts toward this limit


def get(url, headers=UA, timeout=30):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def iso(t):
    return datetime.fromisoformat(t.replace('Z', '+00:00'))


def dur_hours(d):   # ISO 8601 duration like PT6H, P1DT6H
    m = re.fullmatch(r'P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?', d)
    return int(m[1] or 0) * 24 + int(m[2] or 0) + int(m[3] or 0) / 60


def grid_sum(values, start, hours, to_in=1 / 25.4):
    """Sum an NWS gridded layer (mm per interval) over [start, start+hours], splitting intervals by overlap."""
    end, tot = start + timedelta(hours=hours), 0.0
    for v in values:
        t0s, d = v['validTime'].split('/')
        t0 = iso(t0s); t1 = t0 + timedelta(hours=dur_hours(d))
        ov = (min(t1, end) - max(t0, start)).total_seconds()
        if ov > 0 and v['value'] is not None:
            tot += v['value'] * ov / (t1 - t0).total_seconds()
    return tot * to_in


def c2f(c):
    return None if c is None else round(c * 9 / 5 + 32)


def model_table(grid_snow, om, start):
    """Snow totals for the next 24 and 48 hours from the NWS grid and each Open-Meteo model, computed here, not by Claude."""
    table = {'NWS forecast': {'snow24': round(grid_sum(grid_snow, start, 24), 1), 'snow48': round(grid_sum(grid_snow, start, 48), 1)}}
    times = [datetime.fromisoformat(t).replace(tzinfo=timezone.utc) for t in om['hourly']['time']]
    for key, name in MODELS.items():
        sn, pr = om['hourly'].get('snowfall_' + key) or [], om['hourly'].get('precipitation_' + key) or []
        def tot(arr, h):
            vals = [v for t, v in zip(times, arr) if start < t <= start + timedelta(hours=h) and v is not None]
            return round(sum(vals), 1) if vals else None
        table[name] = {'snow24': tot(sn, 24), 'snow48': tot(sn, 48), 'water48': tot(pr, 48)}
    return table


def open_meteo(lat, lon):
    return get('https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s&hourly=precipitation,snowfall,temperature_2m'
               '&models=%s&forecast_hours=48&timezone=UTC&temperature_unit=fahrenheit&precipitation_unit=inch'
               % (lat, lon, ','.join(MODELS)), headers={'User-Agent': UA['User-Agent']})


def gather_river(now):
    """Current San Juan flow in town vs the normal range for today's date (USGS). Lines of text, or [] if unavailable."""
    out = []
    try:
        iv = get(f"https://waterservices.usgs.gov/nwis/iv/?format=json&sites={HIST['usgs']}&parameterCd=00060", headers={'User-Agent': UA['User-Agent']})
        last = iv['value']['timeSeries'][0]['values'][0]['value'][-1]
        q, when = float(last['value']), iso(last['dateTime'])
        age_h = (now - when).total_seconds() / 3600
        t = when.astimezone(timezone(timedelta(hours=-7))).strftime('%a %b %d, %I:%M %p MST')
        if age_h <= 3:
            out.append(f'Current flow ({t}): {round(q):g} cfs')
        else:
            out.append(f'No current reading: the gauge has not reported since {t} (about {round(age_h)} hours ago; often ice in deep cold)')
        den = now.astimezone(timezone(timedelta(hours=-7)))
        rows = [l.split('\t') for l in get_text(f"https://waterservices.usgs.gov/nwis/stat/?format=rdb&sites={HIST['usgs']}"
                                                   '&statReportType=daily&statTypeCd=all&parameterCd=00060').splitlines() if l and not l.startswith('#')]
        h = rows[0]; ix = {k: h.index(k) for k in ('month_nu', 'day_nu', 'p25_va', 'p50_va', 'p75_va')}
        for c in rows[2:]:
            if int(c[ix['month_nu']]) == den.month and int(c[ix['day_nu']]) == den.day:
                out.append(f"Normal for {den.strftime('%B')} {den.day} (USGS, all years): middle half {float(c[ix['p25_va']]):g} to {float(c[ix['p75_va']]):g} cfs, median {float(c[ix['p50_va']]):g} cfs")
                break
    except Exception as e:
        print(f'(river data for the picks unavailable: {e})')
    return out


def gather_wolf_creek(now, start):
    """Everything for the Wolf Creek call. Any failure returns None so the town forecast still goes out."""
    try:
        grid = get(f"https://api.weather.gov/gridpoints/{WC['grid']}")['properties']
        fc = get(f"https://api.weather.gov/gridpoints/{WC['grid']}/forecast")['properties']
        table = model_table(grid['snowfallAmount']['values'], open_meteo(WC['lat'], WC['lon']), start)
        den = now.astimezone(timezone(timedelta(hours=-7)))
        stn = now.astimezone(timezone(timedelta(hours=WC['tz'])))   # ask for the hourly window in the station's own clock
        aw = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?stationTriplets=' + WC['snotel'] + '&elements=SNWD,WTEQ'
        q = urllib.parse.quote   # hourly dates carry a space ("2026-12-22 09:00"), which must be sent as %20
        daily = get(aw + f"&duration=DAILY&beginDate={(den - timedelta(days=6)):%Y-%m-%d}&endDate={den:%Y-%m-%d}", headers={'User-Agent': UA['User-Agent']})
        hourly = get(aw + '&duration=HOURLY&beginDate=' + q(f"{(stn - timedelta(hours=36)):%Y-%m-%d %H:00}") + '&endDate=' + q(f"{stn:%Y-%m-%d %H:00}"), headers={'User-Agent': UA['User-Agent']})
        def series(j):
            out = {}
            for d in (j[0]['data'] if j else []):
                out[d['stationElement']['elementCode']] = [(v['date'], v['value']) for v in d.get('values', []) if isinstance(v.get('value'), (int, float))]
            return out
        try:
            pl = get('https://api.weather.gov/products/types/AFD/locations/PUB')['@graph']
            afd = get(pl[0]['@id']) if pl else {}
        except Exception:
            afd = {}
        try:
            roads = get(ROADS)
        except Exception as e:
            roads = None
            print(f'(Wolf Creek Pass road report unavailable: {e})')
        return dict(fc=fc, table=table, daily=series(daily), hourly=series(hourly), afd=afd, roads=roads)
    except Exception as e:
        print(f'(Wolf Creek data unavailable, town forecast only: {e})')
        return None


def gather():
    now = datetime.now(timezone.utc)
    pt = get(f'https://api.weather.gov/points/{LAT},{LON}')['properties']
    fc = get(pt['forecast'])['properties']
    hr = get(pt['forecastHourly'])['properties']
    grid = get(pt['forecastGridData'])['properties']
    afd_list = get(f"https://api.weather.gov/products/types/AFD/locations/{pt['cwa']}")['@graph']
    afd = get(afd_list[0]['@id']) if afd_list else {}
    alerts = get(f'https://api.weather.gov/alerts/active?point={LAT},{LON}')['features']

    obs = {}
    for s in [HOME] + UPWIND:
        try:
            feats = get(f'https://api.weather.gov/stations/{s}/observations?limit={8 if s == HOME else 3}')['features']
            obs[s] = [f['properties'] for f in feats]
        except Exception as e:
            obs[s] = []
            print(f'(station {s} unavailable: {e})')

    # ---- numbers computed here, not by Claude ----
    start = now.replace(minute=0, second=0, microsecond=0)
    table = model_table(grid['snowfallAmount']['values'], open_meteo(LAT, LON), start)
    return dict(now=now, fc=fc, hr=hr, afd=afd, alerts=alerts, obs=obs, table=table, wc=gather_wolf_creek(now, start), river=gather_river(now),
                nws_updated=fc.get('updateTime') or fc.get('updated') or '', afd_issued=afd.get('issuanceTime', ''))


def post_json(url, body, timeout=60):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'User-Agent': UA['User-Agent']})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def get_text(url, timeout=90):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA['User-Agent']}), timeout=timeout) as r:
        return r.read().decode('utf-8')


def acis_val(v):
    """One day's co-op value. Trace -> 0.001. Missing ('M'), and amounts that cover several days ('S', or ending in 'A'), -> None."""
    if v is None or v in ('M', 'S') or str(v).endswith('A'):
        return None
    if v == 'T':
        return 0.001
    try:
        return float(v)
    except ValueError:
        return None


def gather_history(now):
    """Facts for today's date from the long records, worked out here (not by Claude). None if the records can't be fetched."""
    try:
        den = now.astimezone(timezone(timedelta(hours=-7)))
        md, label = den.strftime('%m-%d'), den.strftime('%B ') + str(den.day)
        h = {'date': den.strftime('%Y-%m-%d'), 'label': label, 'lines': []}
        L = h['lines'].append
        fmt = lambda x: f'{x:g}'
        acis = post_json('https://data.rcc-acis.org/StnData', {'sid': HIST['coop'], 'sdate': 'por', 'edate': 'por',
                                                               'elems': [{'name': 'maxt'}, {'name': 'mint'}, {'name': 'snow'}, {'name': 'snwd'}]})
        rows = [r for r in acis.get('data', []) if r[0][5:] == md]
        def series(i):
            return [(int(r[0][:4]), acis_val(r[i])) for r in rows if acis_val(r[i]) is not None]
        def span(s):
            return f'{len(s)} years between {min(y for y, _ in s)} and {max(y for y, _ in s)}'
        hi, lo, sn, dp = series(1), series(2), series(3), series(4)
        L(f'Downtown weather station (Pagosa Springs 1SE, NWS co-op), records for {label}:')
        if hi:
            L(f'- Highs recorded in {span(hi)}. Warmest: ' + '; '.join(f'{fmt(v)}F in {y}' for y, v in sorted(hi, key=lambda x: -x[1])[:3]))
        if lo:
            L(f'- Lows recorded in {span(lo)}. Coldest: ' + '; '.join(f'{fmt(v)}F in {y}' for y, v in sorted(lo, key=lambda x: x[1])[:3]))
        if sn:
            big = [(y, v) for y, v in sn if v >= 0.1]
            L(f'- Snowfall recorded in {span(sn)}. Measurable snow (0.1 in or more) fell in {len(big)} of them' +
              ('. Most: ' + '; '.join(f'{fmt(v)} in in {y}' for y, v in sorted(big, key=lambda x: -x[1])[:3]) if big else ''))
        deep = [(y, v) for y, v in dp if v >= 1]
        if deep:
            L(f'- Snow on the ground recorded in {span(dp)}. Deepest: ' + '; '.join(f'{fmt(v)} in in {y}' for y, v in sorted(deep, key=lambda x: -x[1])[:3]))

        rdb = [l.split('\t') for l in get_text(f"https://waterservices.usgs.gov/nwis/dv/?sites={HIST['usgs']}&parameterCd=00060&statCd=00003"
                                                 f"&startDT=1900-01-01&endDT={den:%Y-%m-%d}&format=rdb").splitlines() if l and not l.startswith('#')]
        iq = next(i for i, c in enumerate(rdb[0]) if c.endswith('_00060_00003'))
        flows = []
        for c in rdb[2:]:
            if len(c) > iq and c[2][5:] == md:
                try:
                    flows.append((int(c[2][:4]), float(c[iq])))
                except ValueError:
                    pass
        if flows:
            srt = sorted(v for _, v in flows); n = len(srt)
            med = srt[n // 2] if n % 2 else (srt[n // 2 - 1] + srt[n // 2]) / 2
            L(f'San Juan River at the USGS gauge in town, daily average flow on {label}, {span(flows)}:')
            L('- Highest: ' + '; '.join(f'{fmt(v)} cfs in {y}' for y, v in sorted(flows, key=lambda x: -x[1])[:3]))
            L('- Lowest: ' + '; '.join(f'{fmt(v)} cfs in {y}' for y, v in sorted(flows, key=lambda x: x[1])[:3]))
            L(f'- Middle of all those years (median): {fmt(round(med))} cfs')
            try:
                iv = get(f"https://waterservices.usgs.gov/nwis/iv/?format=json&sites={HIST['usgs']}&parameterCd=00060", headers={'User-Agent': UA['User-Agent']})
                last = iv['value']['timeSeries'][0]['values'][0]['value'][-1]
                q, when = float(last['value']), iso(last['dateTime'])
                t = when.astimezone(timezone(timedelta(hours=-7))).strftime('%a %b %d, %I:%M %p MST')
                age_h = (now - when).total_seconds() / 3600
                if age_h <= 3:
                    above = sum(1 for v in srt if v < q)
                    L(f'- Current reading ({t}): {fmt(round(q))} cfs, more than the daily average on {label} in {above} of those {n} years')
                else:   # e.g. the gauge iced up in the cold: don't present an old reading as today's
                    L(f'- No current river reading: the gauge has not reported since {t} (about {round(age_h)} hours ago), '
                      f'so do not compare today\'s river with the record.')
            except Exception as e:
                print(f'(live river reading unavailable: {e})')
        return h if len(h['lines']) > 1 else None
    except Exception as e:
        print(f'(Pagosa history unavailable, skipping "on this day": {e})')
        return None


def history_source(h):
    return ('\n\n========== ON THIS DAY IN PAGOSA - ' + h['label'] + ' (separate item, once a day) ==========\n' + '\n'.join(h['lines']))


def afd_core(text):
    """Keep the forecasters' discussion; drop the header, aviation and warnings boilerplate."""
    keep = [p.strip() for p in re.split(r'\n(?=\.[A-Z])', text or '')
            if p[:40].upper().startswith(('.KEY MESSAGES', '.SHORT TERM', '.LONG TERM', '.DISCUSSION', '.SYNOPSIS', '.UPDATE'))]
    return ('\n\n'.join(keep) or text or '')[:9000]


def metar_temps(raw):
    """(temp C, dewpoint C) from a raw METAR: the precise T-group (T11281189 = -12.8/-18.9) or else the M13/M19 group."""
    m = re.search(r'\bT([01])(\d{3})([01])(\d{3})\b', raw or '')
    if m:
        return ((-1 if m[1] == '1' else 1) * int(m[2]) / 10, (-1 if m[3] == '1' else 1) * int(m[4]) / 10)
    m = re.search(r'\s(M?\d{2})/(M?\d{2})?\s', raw or '')
    if m:
        f = lambda x: None if not x else (-int(x[1:]) if x.startswith('M') else int(x))
        return f(m[1]), f(m[2])
    return None, None


def obs_line(p):
    t = iso(p['timestamp']).astimezone(timezone(timedelta(hours=-7))).strftime('%a %I:%M %p MST')
    vis = (p.get('visibility') or {}).get('value')
    tc, dc = (p.get('temperature') or {}).get('value'), (p.get('dewpoint') or {}).get('value')
    if tc is None or dc is None:            # NWS sometimes hasn't filled these in yet; the raw report has them
        rt, rd = metar_temps(p.get('rawMessage'))
        tc = rt if tc is None else tc
        dc = rd if dc is None else dc
    fmt = lambda c: '?' if c is None else f'{c2f(c)}F'
    return (f"{t}: {p.get('textDescription') or 'no weather reported'}, temp {fmt(tc)}, "
            f"dewpoint {fmt(dc)}, visibility {round(vis / 1609.34) if vis is not None else '?'} mi"
            + (f" | {p['rawMessage']}" if p.get('rawMessage') else ''))


# ---------- Radar + satellite pictures for Claude to look at ----------
# Iowa Environmental Mesonet's map maker draws the NWS radar mosaic over the GOES infrared satellite picture, with state
# and county lines, for any 5-minute time. Three pictures an hour apart let Claude see what is falling, where it is
# heading and how fast. A yellow dot marks Pagosa Springs. Any failure just means a forecast without pictures.
IMG_BBOX = (-113.0, 34.0, -103.0, 40.5)   # west, south, east, north: Arizona/Utah to the Front Range, Albuquerque to I-70
IMG_W, IMG_H = 800, 600
IMG_PLACES = [('Pagosa Springs', 37.2695, -107.0098), ('Wolf Creek Pass', 37.483, -106.802), ('Durango', 37.2753, -107.8801),
              ('Farmington', 36.7281, -108.2187), ('Flagstaff', 35.1983, -111.6513), ('Grand Junction', 39.0639, -108.5506),
              ('Albuquerque', 35.0844, -106.6504)]


def img_xy(lat, lon):
    w, s_, e, n = IMG_BBOX   # the map maker draws plain latitude/longitude, so pixels are linear in both
    return round((lon - w) / (e - w) * IMG_W), round((n - lat) / (n - s_) * IMG_H)


def mark_places(png):
    """Draws a yellow dot on Pagosa and small labeled dots on a few towns, if Pillow is installed; otherwise returns the picture as is."""
    try:
        import io
        from PIL import Image, ImageDraw
    except ImportError:
        return png, False
    im = Image.open(io.BytesIO(png)).convert('RGB')
    d = ImageDraw.Draw(im)
    for name, lat, lon in IMG_PLACES:
        x, y = img_xy(lat, lon)
        r = 7 if name == 'Pagosa Springs' else 3
        d.ellipse([x - r, y - r, x + r, y + r], fill=(246, 195, 68) if name == 'Pagosa Springs' else (255, 255, 255), outline=(0, 0, 0), width=2)
        d.text((x + r + 3, y - 6), name, fill=(255, 240, 120) if name == 'Pagosa Springs' else (255, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0))
    out = io.BytesIO(); im.save(out, 'PNG', optimize=True)
    return out.getvalue(), True


def fetch_pictures(paths, host='mesonet.agron.iastate.edu'):
    """Downloads several pictures from one server over a single kept-open connection, a moment apart, retrying a dropped
    connection after a pause. Iowa State's server refuses rapid back-to-back new connections from one computer."""
    import http.client, time
    out, conn = [], None
    for i, path in enumerate(paths):
        if i:
            time.sleep(2)
        for attempt in range(3):
            try:
                if conn is None:
                    conn = http.client.HTTPSConnection(host, timeout=40)
                conn.request('GET', path, headers={'User-Agent': UA['User-Agent'], 'Accept': 'image/png,*/*'})
                r = conn.getresponse()
                body = r.read()
                if r.status != 200:
                    raise ValueError(f'HTTP {r.status}')
                out.append(body)
                break
            except Exception as e:
                if conn:
                    conn.close()
                conn = None
                if attempt == 2:
                    raise ValueError(f'picture {i + 1} of {len(paths)}: {e}')
                time.sleep(5 * (attempt + 1))
    if conn:
        conn.close()
    return out


def gather_images(now):
    """[(label, png bytes)], oldest first: satellite + radar now-ish, 1 hour before and 2 hours before."""
    t0 = (now - timedelta(minutes=10)).replace(second=0, microsecond=0)
    t0 -= timedelta(minutes=t0.minute % 5)   # the newest 5-minute radar mosaic that is surely finished
    imgs, marked = [], True
    times = [t0 - timedelta(minutes=back) for back in (120, 60, 0)]
    paths = [('/GIS/radmap.php?layers[]=goes&goes_sector=CONUS&goes_product=IR&layers[]=nexrad&layers[]=uscounties&bbox='
              + ','.join(str(v) for v in IMG_BBOX) + f'&width={IMG_W}&height={IMG_H}&ts=' + t.strftime('%Y%m%d%H%M')) for t in times]
    for back, t, png in zip((120, 60, 0), times, fetch_pictures(paths)):
        if png[:8] != b'\x89PNG\r\n\x1a\n' or len(png) < 20000:
            raise ValueError(f'radar picture for {t:%H:%M}Z looks wrong ({len(png)} bytes)')
        png, ok = mark_places(png)
        marked = marked and ok
        local = t.astimezone(timezone(timedelta(hours=-7)))
        imgs.append((local.strftime('%I:%M %p').lstrip('0').lower() + ' MST' + (' (latest)' if back == 0 else f' ({back // 60} hour{"s" if back > 60 else ""} earlier)'), png))
    return imgs, marked


def images_source(imgs, marked):
    px = {n: img_xy(la, lo) for n, la, lo in IMG_PLACES}
    where = ("Pagosa Springs is the yellow dot; other towns are white dots with their names" if marked else
             f"there are no town markers; Pagosa Springs is at pixel x={px['Pagosa Springs'][0]}, y={px['Pagosa Springs'][1]}, Durango at x={px['Durango'][0]}, y={px['Durango'][1]}")
    return ('\n\nRADAR + SATELLITE PICTURES (the images above, oldest first: ' + '; '.join(l for l, _ in imgs) + ').\n'
            'Each is the GOES infrared satellite picture (white and light gray = cloud; the brighter, the higher and colder the tops; '
            'in winter cold ground also shows as flat light gray, so trust bright, textured areas as cloud) '
            'with the NWS radar mosaic on top (blue/green = light rain or snow, yellow/red = heavy), over Arizona, Utah, New Mexico and '
            f'Colorado, with state and county lines; {where}. North is up; each picture is about 550 miles across.\n')


def build_source(d):
    names = {'KPSO': 'Pagosa Springs airport (KPSO, in town)', 'KDRO': 'Durango (KDRO, west)', 'KCEZ': 'Cortez (KCEZ, far west)',
             'KFMN': 'Farmington NM (KFMN, southwest)', 'KTEX': 'Telluride (KTEX, northwest)'}
    obs_txt = '\n'.join(f"{names.get(s, s)}:\n" + ('\n'.join('  ' + obs_line(p) for p in ps) or '  (no data)') for s, ps in d['obs'].items())
    tab = table_text(d['table'])
    hours = [f"{iso(p['startTime']).astimezone(timezone(timedelta(hours=-7))).strftime('%a %I %p')} {p['temperature']}F, {p['shortForecast']}, precip "
             f"{((p.get('probabilityOfPrecipitation') or {}).get('value') or 0)}%" for p in d['hr']['periods'][:36]]
    al = [f"{a['properties']['event']}: {a['properties']['headline']}" for a in d['alerts']]
    return ('NOW: ' + d['now'].astimezone(timezone(timedelta(hours=-7))).strftime('%A %b %d %Y, %I:%M %p MST') +
            '\n\nLATEST STATION READINGS (newest first):\n' + obs_txt +
            '\n\nSNOW TOTALS FOR PAGOSA (town) FROM EACH SOURCE, starting this hour:\n' + tab +
            '\n\nSAN JUAN RIVER IN TOWN (USGS gauge):\n' + ('\n'.join(d.get('river') or []) or 'No river data') +
            '\n\nACTIVE ALERTS:\n' + ('\n'.join(al) or 'None') +
            '\n\nNWS 7-DAY FORECAST FOR PAGOSA SPRINGS:\n' + '\n'.join(f"{p['name']}: {p['detailedForecast']}" for p in d['fc']['periods']) +
            '\n\nNWS HOURLY, NEXT 36 HOURS (Pagosa time, MST):\n' + '\n'.join(hours) +
            '\n\nNWS GRAND JUNCTION FORECASTER DISCUSSION (whole region):\n' + afd_core(d['afd'].get('productText')) +
            (wc_source(d['wc']) if d.get('wc') else '') +
            '\n\n========== ACTIVITY LIST for "what\'s good today" (the visitor center\'s categories; pick only from these, spelled exactly) ==========\n' +
            '; '.join(ACTIVITIES))


def table_text(table):
    return '\n'.join(f"{k}: next 24 h {v['snow24']} in, next 48 h {v['snow48']} in" + (f" (water {v['water48']} in)" if v.get('water48') is not None else '')
                     for k, v in table.items())


def wc_source(w):
    d = w['daily']; h = w['hourly']
    day = lambda k: ', '.join(f"{t[5:10]} {v:g}" for t, v in d.get(k, [])) or 'no data'
    def mst(t):   # station clock (UTC-8) -> Pagosa time (MST, UTC-7)
        return (datetime.strptime(t[:16], '%Y-%m-%d %H:%M') + timedelta(hours=-7 - WC['tz'])).strftime('%m-%d %I %p')
    hr = lambda k: ', '.join(f"{mst(t)} {v:g}" for i, (t, v) in enumerate(h.get(k, [])) if i % 3 == 0 or i == len(h.get(k, [])) - 1) or 'no data'
    return ('\n\n========== WOLF CREEK SKI AREA (separate call; base about 10,300 ft, summit about 11,900 ft) ==========' +
            '\n\nWOLF CREEK SUMMIT SNOTEL (10,930 ft, 2.3 km from the ski area). Depth sensors wobble about an inch, and fresh snow settles.' +
            '\nDaily snow depth (in): ' + day('SNWD') + '\nDaily snow water (in): ' + day('WTEQ') +
            '\nLast 36 hours, every 3 hours, Pagosa time (MST) - depth (in): ' + hr('SNWD') + '\n  water (in): ' + hr('WTEQ') +
            '\n\nSNOW TOTALS AT THE WOLF CREEK SKI AREA FROM EACH SOURCE, starting this hour:\n' + table_text(w['table']) +
            '\n\nNWS 7-DAY FORECAST FOR THE WOLF CREEK SKI AREA:\n' + '\n'.join(f"{p['name']}: {p['detailedForecast']}" for p in w['fc']['periods']) +
            ('\n\nNWS PUEBLO FORECASTER DISCUSSION (covers Wolf Creek Pass):\n' + afd_core(w['afd'].get('productText'))[:6000] if w['afd'].get('productText') else '') +
            roads_source(w.get('roads')))



def roads_source(r):
    """CDOT's report for US 160 over Wolf Creek Pass, as text for Claude. Empty if unavailable or stale."""
    if not r or not r.get('fetched_at') or r.get('stale') or len(r.get('missing') or []) >= 3:
        return ''
    den = timezone(timedelta(hours=-7))
    when = lambda ms: datetime.fromtimestamp(ms / 1000, den).strftime('%a %I:%M %p') if ms else 'time not given'
    names = {'roadClosures': 'CLOSURE', 'chainLaws': 'CHAIN/TRACTION LAW', 'winterDriving': 'ROAD CONDITIONS', 'roadReports': 'TRAFFIC', 'roadWork': 'ROAD WORK'}
    lines = [f"- {names.get(i['layer'], i['layer'])} ({i.get('where') or 'on the pass'}, CDOT updated {when(i.get('updated'))}): {i.get('condition')}"
             for i in r.get('items', [])]
    return ('\n\nWOLF CREEK PASS ROAD, US 160 between Pagosa Springs and South Fork (CDOT COtrip, checked ' + when(r['fetched_at']) + '):\n' +
            ('\n'.join(lines) if lines else 'CDOT reports no winter driving conditions, closures, chain laws or traffic problems on this stretch.'))


PROMPT = """You are making the forecast for a local website in Pagosa Springs, Colorado (town about 7,100 ft; Wolf Creek Pass to the northeast).
Below is live data: station readings in town and upwind, snow totals from the NWS and four computer models, and the NWS forecast and forecaster discussion.

Make your OWN call for snow in town, like an experienced local forecaster would. Weigh the evidence:
- What is actually happening now: is anything falling in town or upwind (Durango, Cortez, Farmington, Telluride)? A big gap between temperature and dewpoint means dry air, and early snow often evaporates before it reaches the ground.
- Where the models agree or split, and which fits the current readings. The HRRR is short-range and high-detail; the others see further ahead.
- Local quirks: the nearest radars (Grand Junction, Albuquerque) can't see low-level snow over Pagosa well; showers and narrow bands can hit one spot hard and miss the next.
You may go below every source if the evidence says so, but don't go above the wettest source.
If no snow is expected, say so and give zeros.

RADAR AND SATELLITE PICTURES: if the data has a RADAR + SATELLITE PICTURES section, look at the pictures it describes. Compare them
oldest to newest to see where rain, snow and cloud are, which way they are moving and whether they are heading for Pagosa.
Use them mostly for what is happening now and the next several hours (timing: when it starts or ends), and to check whether the
models' story is playing out. Remember radar overshoots low snow near Pagosa, so a blank radar over town is not proof nothing is
falling; check the town readings. Don't let the pictures push your snow totals above the wettest source. Describe what you see in
words only (for example "a band over northern Arizona drifting northeast"), with no new numbers such as speeds or distances.
Put that in "radar": one sentence, at most 30 words, or an empty string if there are no pictures or nothing worth saying.

Also write a short plain-English forecast for the next few days (temperatures, wind, cold, roads), using the NWS numbers.

Rules: use only the data below. Any temperature or other number in your text must be copied from the data or be one of your own snow numbers. Write other quantities in words. Friendly and direct, no hype, no emoji.

WOLF CREEK: if the data has a WOLF CREEK SKI AREA section, also make your own call for new snow at the ski area, for skiers,
the same careful way (weigh the SNOTEL station's recent depth and water changes, the models and the NWS; mountain snow is
very different from town, so don't mix the two). Same limits: don't go above the wettest Wolf Creek source. If there is no
such section, set "wolf_creek" to null.
If there is a WOLF CREEK PASS ROAD section, you may mention the pass road in a few words in the Wolf Creek summary, only as
CDOT reports it (for example "CDOT reports icy, snow-packed spots on the pass"). Don't predict road conditions, and never
call the road safe, clear or fine unless CDOT's own words say so.

WHAT'S GOOD TODAY: pick the four to eight activities from the ACTIVITY LIST that suit today best in Pagosa, given the
weather, snow, river and the time of year, for locals and visitors. Pick as many as genuinely fit today; don't pad the list. Only pick things that really happen in Pagosa at this
time of year. Give each a short reason tied to today's conditions (at most 20 words). Never call the river, ice, roads or
backcountry "safe", and don't give safety advice; say what conditions are like and let people decide. Use the activity
names exactly as listed.

ON THIS DAY: if the data has an ON THIS DAY IN PAGOSA section, write one or two sentences (at most 60 words) for locals
about the most interesting fact or two in it: a record, a big snow, how today's river compares. Use only facts from that
section, with their years. Warm and plain, no exclamation marks. If there is no such section, set "on_this_day" to null.

Reply with JSON only:
{"headline": "<at most 12 words>",
 "snow": {"next24": {"low": <inches>, "best": <inches>, "high": <inches>}, "next48": {"low": <inches>, "best": <inches>, "high": <inches>}},
 "confidence": "low" | "medium" | "high",
 "why": ["<reason, at most 25 words>", ... up to 4],
 "summary": "<the next few days, at most 90 words>",
 "watch_for": "<one sentence, or empty string>",
 "radar": "<one sentence on what the radar and satellite pictures show, or empty string>",
 "wolf_creek": {"headline": "<at most 12 words, for skiers>",
                "snow": {"next24": {"low": <inches>, "best": <inches>, "high": <inches>}, "next48": {"low": <inches>, "best": <inches>, "high": <inches>}},
                "confidence": "low" | "medium" | "high",
                "summary": "<conditions for skiers over the next few days: new snow, cold, wind; at most 60 words>"},
 "on_this_day": "<one or two sentences, or null>",
 "picks": [{"activity": "<exact name from the ACTIVITY LIST>", "why": "<at most 20 words>"}, ... four to eight]}

DATA:
"""


def ask_claude(source, images=None):
    return ask_claude_raw(PROMPT + source, images)


def ask_claude_raw(prompt, images=None):
    import base64
    content = [{'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': base64.b64encode(png).decode()}} for _, png in (images or [])]
    content.append({'type': 'text', 'text': prompt})
    body = json.dumps({'model': MODEL, 'max_tokens': MAX_TOKENS, 'messages': [{'role': 'user', 'content': content}]}).encode()
    req = urllib.request.Request('https://api.anthropic.com/v1/messages', data=body, headers={
        'x-api-key': os.environ['ANTHROPIC_API_KEY'], 'anthropic-version': '2023-06-01', 'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=180) as r:
        resp = json.loads(r.read().decode('utf-8'))
    if resp.get('stop_reason') == 'max_tokens':
        raise RuntimeError(f'Claude ran out of room (max_tokens {MAX_TOKENS}) before finishing its answer')
    text = ''.join(b.get('text', '') for b in resp.get('content', []) if b.get('type') == 'text').strip()
    text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text)
    return json.loads(text), resp.get('usage', {})


NUM = re.compile(r'(?<![\w.])-?\d+(?:\.\d+)?')


def num_forms(x):
    """'0.5', '.5', '0.50'... all the ways a snow number might be written."""
    x = float(x)
    out = {f'{x:g}', f'{x:.1f}', f'{x:.2f}'}
    out |= {s[1:] for s in out if s.startswith('0.')}
    if x == int(x):
        out.add(str(int(x)))
    return out


def snow_checks(snow, table, res, allowed, tag):
    for win in ('next24', 'next48'):
        s = (snow or {}).get(win) or {}
        try:
            lo, best, hi = (float(s[k]) for k in ('low', 'best', 'high'))
        except Exception:
            res.append((False, f'{tag}{win}: low/best/high are numbers'))
            continue
        res.append((0 <= lo <= best <= hi, f'{tag}{win}: 0 <= low {lo:g} <= best {best:g} <= high {hi:g}'))
        col = 'snow24' if win == 'next24' else 'snow48'
        wettest = max([v[col] for v in table.values() if v.get(col) is not None] or [0])
        res.append((best <= wettest + 0.5, f'{tag}{win}: best {best:g} is no more than wettest source {wettest:g} + 0.5'))
        res.append((hi <= max(wettest * 1.5, wettest + 1), f'{tag}{win}: high {hi:g} is within reach of wettest source {wettest:g}'))
        for x in (lo, best, hi):
            allowed |= num_forms(x)


def check_wc(w, source, wc_table):
    """Checks for the Wolf Creek call alone; failing them drops only the Wolf Creek part."""
    res = []
    okw = (isinstance(w, dict) and all(isinstance(w.get(k), str) for k in ('headline', 'summary', 'confidence')) and isinstance(w.get('snow'), dict))
    res.append((okw, 'Wolf Creek call has the expected fields'))
    if not okw:
        return res
    res.append((len(w['headline'].split()) <= 15 and len(w['summary'].split()) <= 80, 'Wolf Creek headline/summary short enough'))
    res.append((w['confidence'] in ('low', 'medium', 'high'), 'Wolf Creek confidence is low/medium/high'))
    allowed = set(NUM.findall(source))
    allowed |= {n.lstrip('-') for n in allowed}
    snow_checks(w['snow'], wc_table, res, allowed, 'Wolf Creek ')
    for n in NUM.findall(w['headline'] + ' ' + w['summary']):
        res.append((n in allowed, f'Wolf Creek number {n} comes from the data or its own estimate'))
    res.append((not re.search(r'\bsafe(ly|ty)?\b', w['headline'] + ' ' + w['summary'], re.I), 'Wolf Creek call makes no safety claims'))
    return res


def check_picks(picks, source):
    """Checks for "what's good today"; failing them drops only the picks."""
    res = [(isinstance(picks, list) and 4 <= len(picks) <= 8 and all(isinstance(p, dict) for p in picks), 'picks: four to eight')]
    if not res[0][0]:
        return res
    names = [p.get('activity') for p in picks]
    res.append((all(n in ACTIVITIES for n in names), 'picks: every activity is on the visitor-center list (' + ', '.join(map(str, names)) + ')'))
    res.append((len(set(names)) == len(names), 'picks: no repeats'))
    allowed = set(NUM.findall(source)) | {n.lstrip('-') for n in NUM.findall(source)}
    for p in picks:
        w = p.get('why')
        res.append((isinstance(w, str) and 0 < len(w.split()) <= 25, f"picks: reason for {p.get('activity')} is short"))
        if isinstance(w, str):
            res.append((not re.search(r'\bsafe(ly|ty)?\b', w, re.I), f"picks: no safety claims in {p.get('activity')}"))
            for n in NUM.findall(w):
                res.append((n in allowed, f"picks: number {n} comes from the data"))
    return res


def check_otd(text, source):
    res = [(isinstance(text, str) and 0 < len(text.split()) <= 70, '"on this day" is one or two short sentences')]
    if res[0][0]:
        allowed = set(NUM.findall(source)) | {n.lstrip('-') for n in NUM.findall(source)}
        for n in NUM.findall(text):
            res.append((n in allowed, f'"on this day" number {n} comes from the records'))
    return res


def check(ai, source, table):
    res = []
    ok_shape = (isinstance(ai, dict) and all(isinstance(ai.get(k), str) for k in ('headline', 'summary', 'watch_for', 'confidence'))
                and isinstance(ai.get('why'), list) and isinstance(ai.get('snow'), dict))
    res.append((ok_shape, 'reply has the expected fields'))
    if not ok_shape:
        return res
    for k, lim in (('headline', 15), ('summary', 120), ('watch_for', 40)):
        res.append((len(ai[k].split()) <= lim, f'{k} is {lim} words or fewer'))
    res.append((1 <= len(ai['why']) <= 4 and all(isinstance(w, str) and len(w.split()) <= 35 for w in ai['why']), 'why: 1-4 short reasons'))
    res.append((ai['confidence'] in ('low', 'medium', 'high'), 'confidence is low/medium/high'))
    allowed = set(NUM.findall(source))
    allowed |= {n.lstrip('-') for n in allowed}
    snow_checks(ai['snow'], table, res, allowed, 'town ')
    radar = ai.get('radar') or ''
    res.append((isinstance(radar, str) and len(radar.split()) <= 40, 'radar note is one short sentence (or empty)'))
    text = ' '.join([ai['headline'], ai['summary'], ai['watch_for'], radar if isinstance(radar, str) else ''] + ai['why'])
    for n in NUM.findall(text):
        res.append((n in allowed, f'number {n} in text comes from the data or its own estimate'))
    return res


SKIP_IF_NEWER_MIN = 150


def recent_forecast_minutes():
    """Minutes since the saved forecast was made, or None."""
    try:
        with open(OUT, encoding='utf-8') as f:
            g = json.load(f).get('generated')
        return (datetime.now(timezone.utc) - iso(g)).total_seconds() / 60
    except Exception:
        return None


def main():
    run_by = os.environ.get('RUN_BY', 'manual')
    age = recent_forecast_minutes()
    if run_by in ('schedule', 'worker') and age is not None and age < SKIP_IF_NEWER_MIN:
        print(f'Skipping: started by {run_by}, and the saved forecast is only {age:.0f} minutes old (limit {SKIP_IF_NEWER_MIN}).')
        return 0
    print(f'Started by {run_by}; saved forecast age: ' + (f'{age:.0f} min' if age is not None else 'none'))
    d = gather()
    source = build_source(d)
    try:
        old = json.load(open(OUT, encoding='utf-8'))
    except Exception:
        old = {}
    today = d['now'].astimezone(timezone(timedelta(hours=-7))).strftime('%Y-%m-%d')
    o = old.get('on_this_day') or {}
    otd = o if (o.get('date') == today and o.get('v') == OTD_VERSION) else None   # already written today (by this version): reuse it
    hist = None if otd else gather_history(d['now'])
    if hist:
        source += history_source(hist)
    images, source_text = [], source   # the answer drafts below get the text without the picture section (they get no pictures)
    if os.environ.get('NO_RADAR_IMAGES') != '1':
        try:
            images, marked = gather_images(d['now'])
            source += images_source(images, marked)
            print(f'Radar pictures: {len(images)} ({", ".join(l for l, _ in images)}); towns marked: {marked}; {sum(len(p) for _, p in images) // 1024} KB')
        except Exception as e:
            images = []
            print(f'Radar pictures: none this run ({e}); forecasting from the numbers only')
    if not os.environ.get('ANTHROPIC_API_KEY'):
        print('No ANTHROPIC_API_KEY set, so this is a dry run. This is what Claude would be given:\n')
        print(source)
        if images and os.environ.get('SAVE_RADAR_IMAGES'):
            for i, (lab, png) in enumerate(images):
                open(f'radar_{i}.png', 'wb').write(png)
            print('Saved the pictures as radar_0.png, radar_1.png, radar_2.png')
        return 0
    ai, usage = ask_claude(source, images)
    results = check(ai, source, d['table'])
    for ok, what in results:
        print(('ok   ' if ok else 'FAIL ') + what)
    if not all(ok for ok, _ in results):
        print('Not publishing; keeping the previous forecast.\n' + json.dumps(ai, indent=2))
        return 1
    wc_ok = False
    if d.get('wc') and ai.get('wolf_creek') is not None:
        wres = check_wc(ai['wolf_creek'], source, d['wc']['table'])
        for ok, what in wres:
            print(('ok   ' if ok else 'FAIL ') + what)
        wc_ok = all(ok for ok, _ in wres)
        if not wc_ok:
            print('Wolf Creek call failed its checks, so it is left out this time (town forecast still published):\n' + json.dumps(ai['wolf_creek'], indent=2))
    elif d.get('wc'):
        print('Claude gave no Wolf Creek call this time.')
    picks = None
    if ai.get('picks') is not None:
        pres = check_picks(ai['picks'], source)
        for ok, what in pres:
            print(('ok   ' if ok else 'FAIL ') + what)
        if all(ok for ok, _ in pres):
            picks = [{'activity': p['activity'], 'why': p['why'].strip(), 'link': VP + str(ACTIVITIES[p['activity']])} for p in ai['picks']]
        else:
            print('"What\'s good today" failed its checks, so it is left out this time.')
    if hist:
        if ai.get('on_this_day') is not None:
            ores = check_otd(ai['on_this_day'], source)
            for ok, what in ores:
                print(('ok   ' if ok else 'FAIL ') + what)
            if all(ok for ok, _ in ores):
                otd = {'date': hist['date'], 'label': hist['label'], 'text': ai['on_this_day'].strip(), 'v': OTD_VERSION}
            else:
                print('"On this day" failed its checks, so it is left out; the next run today will try again.')
        else:
            print('Claude gave no "on this day" item; the next run today will try again.')

    home = (d['obs'].get(HOME) or [{}])[0]
    out = {
        'generated': d['now'].strftime('%Y-%m-%dT%H:%M:%SZ'),
        'model': MODEL,
        'nws_updated': d['nws_updated'],
        'afd_issued': d['afd_issued'],
        'headline': ai['headline'].strip(),
        'snow': {w: {k: round(float(ai['snow'][w][k]), 1) for k in ('low', 'best', 'high')} for w in ('next24', 'next48')},
        'confidence': ai['confidence'],
        'why': [w.strip() for w in ai['why']],
        'summary': ai['summary'].strip(),
        'watch_for': ai['watch_for'].strip(),
        'radar': (ai.get('radar') or '').strip() if images else '',
        'radar_images': len(images),
        'sources': d['table'],
        'wolf_creek': None if not wc_ok else {
            'headline': ai['wolf_creek']['headline'].strip(), 'confidence': ai['wolf_creek']['confidence'], 'summary': ai['wolf_creek']['summary'].strip(),
            'snow': {w: {k: round(float(ai['wolf_creek']['snow'][w][k]), 1) for k in ('low', 'best', 'high')} for w in ('next24', 'next48')},
            'sources': d['wc']['table']},
        'on_this_day': otd,
        'picks': picks,
        'now': {'time': home.get('timestamp'), 'temp_f': c2f((home.get('temperature') or {}).get('value')),
                'dewpoint_f': c2f((home.get('dewpoint') or {}).get('value')), 'text': home.get('textDescription') or ''},
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, indent=2, ensure_ascii=False); f.write('\n')

    # keep a running log so storms can be scored against what actually fell
    try:
        log = json.load(open(LOG, encoding='utf-8'))
    except Exception:
        log = []
    entry = {k: out[k] for k in ('generated', 'model', 'snow', 'confidence', 'sources', 'radar_images')}
    entry['tokens_in'] = usage.get('input_tokens')   # so the cost of the pictures is on record
    if out['wolf_creek']:
        entry['wolf_creek'] = {k: out['wolf_creek'][k] for k in ('snow', 'confidence', 'sources')}
    log.append(entry)
    with open(LOG, 'w', encoding='utf-8') as f:
        json.dump(log[-1500:], f, separators=(',', ':')); f.write('\n')

    print(f"Saved. Tokens in/out: {usage.get('input_tokens')}/{usage.get('output_tokens')}")
    print(json.dumps(out, indent=2))

    # Draft answers for Pagosa Talk's "Ask a local" (an admin approves each one). Never affects the forecast.
    try:
        import talk_answers
        print(talk_answers.answer_questions(source_text, out, ask_claude_raw))
    except Exception as e:
        print(f'answers: failed ({e}); the forecast above is saved and unaffected')
    return 0


if __name__ == '__main__':
    sys.exit(main())
