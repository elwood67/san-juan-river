#!/usr/bin/env python3
"""Scorecard for Claude's town snow calls, graded against what volunteers measured.

Writes scorecard.json for the Weather page. Runs after each forecast run; a failure here never affects the forecast.

How a day is graded ("the morning of D"):
  - Measured: the middle (median) of the CoCoRaHS volunteers' 24-hour new-snow reports within about 9 miles of downtown,
    for the 24 hours to about 7 am on D (the same "Typical" number the Weather page shows). Needs at least 3 reports.
  - Forecast: the earliest forecast run between midnight and 9 am the day before (normally the 4:41 am run), and its
    "next 24 hours" snow for town. Every model in that run's comparison table is graded the same way.
  The two windows line up to within about two hours (forecast from ~4:45 am, measurements to ~7 am).

A "snow day" is one where the measured snow or the forecast was half an inch or more; the rest are "dry days".
On snow days a call counts as close if it was within an inch of what was measured.

    python scripts/scorecard.py                      reads ai-forecast-log.json, fetches the reports, writes scorecard.json
    python scripts/scorecard.py --obs reports.json 2026-12-20   a saved ACIS reply whose first value is for that date (testing)
"""
import json, sys, statistics, urllib.request
from datetime import datetime, timedelta, timezone

LOG, OUT = 'ai-forecast-log.json', 'scorecard.json'
ACIS = 'https://data.rcc-acis.org/MultiStnData'
BBOX = '-107.15,37.15,-106.9,37.35'          # same area as the Weather page's "Snow measured around town"
MST = timezone(timedelta(hours=-7))           # Pagosa runs on MST all winter; close enough year-round for picking a run
SNOW_DAY, CLOSE, MIN_REPORTS = 0.5, 1.0, 3
NAMES = {'NWS forecast': 'NWS', 'HRRR (short-range, high-detail)': 'HRRR', 'NWS model blend': 'NWS model blend',
         'European': 'European', 'GFS': 'GFS'}


def val(x):
    """ACIS value -> inches: 'T' (trace) counts as 0.05, 'M' (missing) as None."""
    s = str(x[0] if isinstance(x, list) else x).strip()
    if s == 'T':
        return 0.05
    try:
        return float(s.rstrip('A'))   # 'A' marks an accumulated value; use it as reported
    except ValueError:
        return None


def measured(acis, dates):
    """{date: (median, n)} for each morning."""
    out = {}
    for i, d in enumerate(dates):
        v = [val(st['data'][i]) for st in acis.get('data', []) if i < len(st['data'])]
        v = [x for x in v if x is not None]
        if len(v) >= MIN_REPORTS:
            out[d] = (round(statistics.median(v), 2), len(v))
    return out


def morning_runs(log):
    """{local date of the run: entry}, keeping the earliest run between midnight and 9 am each day."""
    runs = {}
    for e in log:
        try:
            t = datetime.fromisoformat(e['generated'].replace('Z', '+00:00')).astimezone(MST)
        except Exception:
            continue
        if t.hour >= 9 or 'snow' not in e:
            continue
        k = t.date().isoformat()
        if k not in runs or t < runs[k][0]:
            runs[k] = (t, e)
    return {k: v[1] for k, v in runs.items()}


def grade(log, acis, dates):
    obs, runs = measured(acis, dates), morning_runs(log)
    days = []
    for d in dates:
        prev = (datetime.fromisoformat(d) - timedelta(days=1)).date().isoformat()
        if d not in obs or prev not in runs:
            continue
        e = runs[prev]
        try:
            calls = {'Claude': float(e['snow']['next24']['best'])}
        except (KeyError, TypeError, ValueError):
            continue
        for k, short in NAMES.items():
            s = (e.get('sources') or {}).get(k)
            if s and isinstance(s.get('snow24'), (int, float)):
                calls[short] = s['snow24']
        days.append({'date': d, 'measured': obs[d][0], 'reports': obs[d][1], 'calls': {k: round(v, 1) for k, v in calls.items()},
                     'run': e['generated']})
    summary = {}
    for who in ['Claude'] + list(NAMES.values()):
        rows = [(x['calls'][who], x['measured']) for x in days if who in x['calls']]
        if not rows:
            continue
        snow = [(f, m) for f, m in rows if f >= SNOW_DAY or m >= SNOW_DAY]
        dry = [(f, m) for f, m in rows if not (f >= SNOW_DAY or m >= SNOW_DAY)]
        summary[who] = {'days': len(rows), 'snow_days': len(snow), 'close': sum(abs(f - m) <= CLOSE for f, m in snow),
                        'avg_miss': round(sum(abs(f - m) for f, m in snow) / len(snow), 1) if snow else None,
                        'dry_days': len(dry)}
    return days, summary


def main():
    log = json.load(open(LOG, encoding='utf-8'))
    first = min(datetime.fromisoformat(e['generated'].replace('Z', '+00:00')).astimezone(MST).date() for e in log)
    today = datetime.now(MST).date()
    dates = [(first + timedelta(days=i)).isoformat() for i in range(1, (today - first).days + 1)]
    if '--obs' in sys.argv:   # --obs FILE FIRST-DATE: a saved ACIS reply and the date its first value is for
        i = sys.argv.index('--obs')
        acis, start = json.load(open(sys.argv[i + 1])), sys.argv[i + 2]
        dates = [(datetime.fromisoformat(start) + timedelta(days=k)).date().isoformat() for k in range(max(len(x['data']) for x in acis['data']))]
    else:
        body = json.dumps({'bbox': BBOX, 'elems': [{'name': 'snow'}], 'sdate': dates[0], 'edate': dates[-1], 'meta': 'name'}).encode()
        req = urllib.request.Request(ACIS, data=body, headers={'Content-Type': 'application/json', 'User-Agent': 'PagosaRiverWeatherSnow/1.0'})
        acis = json.load(urllib.request.urlopen(req, timeout=30))
    days, summary = grade(log, acis, dates)
    out = {'updated': datetime.now(timezone.utc).isoformat(timespec='minutes'), 'rules': {'snow_day': SNOW_DAY, 'close': CLOSE, 'min_reports': MIN_REPORTS},
           'days': days[-60:], 'summary': summary}
    with open(OUT, 'w') as f:
        json.dump(out, f, indent=1)
    c = summary.get('Claude')
    print(f'Scorecard: {len(days)} mornings graded.', (f"Claude: {c['close']} of {c['snow_days']} snow days within 1\", {c['dry_days']} dry days" if c else 'Nothing to grade yet.'))
    for x in days[-7:]:
        print(f"  {x['date']}: measured {x['measured']}\" ({x['reports']} reports), Claude {x['calls']['Claude']}\"")


if __name__ == '__main__':
    main()
