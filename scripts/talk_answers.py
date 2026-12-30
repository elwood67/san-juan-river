"""Claude's draft answers for Pagosa Talk's "Ask a local" board.

Run by ai_forecast.py after it saves a forecast. Asks the Pagosa Talk Worker for approved visitor questions that nobody
has answered, writes a short draft for each from the same live data the forecast used, and sends the drafts back to the
Worker. Drafts wait in the moderation queue: nothing goes on the site until an admin approves it.

Needs TALK_BOT_TOKEN (the same value as the Worker's BOT_TOKEN secret). Without it, this does nothing.
Created by Dave Tuggle.
"""
import json
import os
import re
import urllib.request

TALK = os.environ.get('TALK_API', 'https://pagosa-talk.knightspursuit.workers.dev')
MAX_ANSWER = 900
LINKS_OK = ('visitpagosasprings.com', 'cotrip.org', 'weather.gov', 'avalanche.state.co.us', 'fs.usda.gov',
            'waterdata.usgs.gov', 'pagosanow.com', 'elwood67.github.io')
ALWAYS_OK_NUMBERS = {'511', '160', '84', '1'}   # CDOT's 511 line, US 160, US 84; "1" for things like "1 more"
NUM = re.compile(r'(?<![\w.])-?\d+(?:\.\d+)?')
URL = re.compile(r'https?://[^\s)\]]+|www\.[^\s)\]]+', re.I)

# Facts checked by hand. Add to this list whenever a draft gets something basic wrong.
KNOWN_FACTS = [
    'Wolf Creek Ski Area is at the top of Wolf Creek Pass on US 160, about a mile EAST of the Continental Divide, so from '
    'Pagosa Springs you drive over the summit to reach it. It is 23 miles from Pagosa Springs and 18 miles from South Fork.',
    'US 160 is the road from Pagosa Springs over Wolf Creek Pass to South Fork.',
]

PROMPT = """You are Claude, the AI that writes forecasts for the "Pagosa River, Weather & Snow" website about Pagosa Springs,
Colorado. Visitors have asked questions on the site's "Ask a local" board. Write a short draft answer to each one. An admin
reads every draft and may edit or delete it before anything is posted, and approved answers show with an "AI" badge.

Rules:
- Answer from the LIVE DATA below and from well-established general knowledge of the area (geography, the San Juan River,
  Wolf Creek Pass, public lands, the seasons). Your answer must agree with "TODAY'S PUBLISHED FORECAST".
- Never invent changing facts: no business hours, prices, phone numbers, addresses, event dates, or whether something is
  open today, unless the live data says so. Say where to check instead.
- Don't name or recommend private businesses (restaurants, lodging, shops, guides, outfitters, hot springs resorts, ski
  shops). Talk about kinds of places, and point people to the visitor center's listings at visitpagosasprings.com. Public
  places are fine: trails, parks, the river, the pass, the national forest, the town.
- Never say a road, trail, river crossing or activity is safe, and don't promise conditions. For roads, report what CDOT
  says and point to cotrip.org or 511. For avalanche terrain, point to avalanche.state.co.us.
- Only use numbers that appear in the live data or in the question. Links only to: """ + ', '.join(LINKS_OK) + """.
- Speak as Claude, the site's AI. Don't pretend to live here or to have been somewhere. Don't sign your answer; the site
  already labels it as Claude's.
- Plain, friendly, 1 to 4 sentences, under 600 characters. No markdown.
- If a post isn't really a question, is spam, or you can't add anything useful, skip it and say why in a few words.

Reply with JSON only, no other text:
{"answers": [{"id": <question id>, "answer": "<draft>"} or {"id": <question id>, "skip": "<reason>"}, ...]}

KNOWN FACTS (checked; use these over your own memory):
""" + "\n".join("- " + f for f in KNOWN_FACTS) + """
If you're not sure of a location or route detail and it isn't in the live data or these facts, leave it out.

QUESTIONS:
"""


def talk(path, body=None, token=None, timeout=30):
    req = urllib.request.Request(TALK + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'authorization': 'Bearer ' + token, 'content-type': 'application/json',
                                          'user-agent': 'pagosa-forecast-bot'},
                                 method='POST' if body is not None else 'GET')
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode('utf-8') or '{}')


def check_answer(text, allowed_text):
    """(ok, reasons). Same spirit as the forecast's checks: drop a draft rather than send a bad one."""
    reasons = []
    if not isinstance(text, str) or len(text.strip()) < 10:
        return False, ['empty']
    if len(text) > MAX_ANSWER:
        reasons.append(f'too long ({len(text)} chars)')
    if re.search(r'\bsafe(ly|ty)?\b', text, re.I):
        reasons.append('safety claim')
    for u in URL.findall(text):
        host = re.sub(r'^(https?://)?(www\.)?', '', u, flags=re.I).split('/')[0].lower().rstrip('.,')
        if not any(host == d or host.endswith('.' + d) for d in LINKS_OK):
            reasons.append(f'link not allowed: {host}')
    allowed = set(NUM.findall(allowed_text)) | ALWAYS_OK_NUMBERS
    for n in NUM.findall(URL.sub(' ', text)):
        if n not in allowed and n.lstrip('-') not in allowed:
            reasons.append(f'number {n} not in the data')
    return not reasons, reasons


def answer_questions(source, published, ask_claude_raw):
    """source: the forecast's live-data text. published: the forecast just saved (dict).
    ask_claude_raw(prompt) -> (parsed_json, usage). Returns a short status string."""
    token = os.environ.get('TALK_BOT_TOKEN')
    if not token:
        return 'answers: TALK_BOT_TOKEN not set, skipping'
    status, j = talk('/api/bot/questions', token=token)
    if status != 200:
        return f'answers: could not read questions ({status} {j.get("error", "")})'
    qs = j.get('questions') or []
    if not qs:
        return 'answers: no unanswered questions'
    pub = {k: published.get(k) for k in ('headline', 'summary', 'watch_for', 'wolf_creek', 'picks', 'now')}
    qtext = '\n'.join(f'- id {q["id"]}, from "{q["name"]}": {q["body"]}' for q in qs)
    prompt = (PROMPT + qtext + '\n\nTODAY\'S PUBLISHED FORECAST:\n' + json.dumps(pub, ensure_ascii=False) +
              '\n\nLIVE DATA:\n' + source)
    ai, usage = ask_claude_raw(prompt)
    by_id = {q['id']: q for q in qs}
    sent, dropped, skipped = 0, 0, 0
    for a in (ai or {}).get('answers', []):
        q = by_id.get(a.get('id'))
        if not q:
            continue
        if a.get('skip'):
            skipped += 1
            print(f'answers: skipped question {q["id"]}: {a["skip"]}')
            continue
        text = (a.get('answer') or '').strip()
        text = re.sub(r'\s*[-\u2013\u2014]+\s*Claude\b[^\n]{0,40}$', '', text).strip()   # drop a sign-off like "- Claude, the site's AI"
        ok, why = check_answer(text, source + ' ' + json.dumps(pub) + ' ' + q['body'] + ' ' + ' '.join(KNOWN_FACTS))
        if not ok:
            dropped += 1
            print(f'answers: dropped draft for question {q["id"]} ({"; ".join(why)}): {text}')
            continue
        st, r = talk('/api/bot/draft', {'parent_id': q['id'], 'body': text}, token=token)
        if st == 200:
            sent += 1
            print(f'answers: draft sent for question {q["id"]}: {text}')
        else:
            print(f'answers: Worker refused draft for {q["id"]}: {st} {r.get("error", "")}')
    return (f'answers: {len(qs)} question(s), {sent} draft(s) sent, {dropped} dropped, {skipped} skipped. '
            f'Tokens in/out: {usage.get("input_tokens")}/{usage.get("output_tokens")}')
