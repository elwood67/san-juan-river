# PagosaNow: handoff notes

**For a new chat with Claude:** "Read NOTES.md in my san-juan-river repo (PC copy: C:\Users\davet\river\san-juan-river) and pick up from there."
Keep this file current: when something big changes, ask Claude to update it.

Live site: https://pagosanow.com (GitHub Pages, repo elwood67/san-juan-river). The old address
elwood67.github.io/san-juan-river forwards here. Created by Dave Tuggle.

## Pages

| Page | File | What it is |
|---|---|---|
| Home | index.html | Right-now tiles, What's good today, local news, Pagosa Talk reports, About box |
| River | river.html | USGS 09342500 gauge, flood stages, NWS forecast, flow year, flood-width map (map/) |
| Weather & Roads | weather.html | Claude's call, NWS 7-day, radar + future radar, Wolf Creek Pass cameras and CDOT roads |
| Snow & Ski | snow.html | Wolf Creek SNOTEL snowpack, snow map, avalanche, powder board |
| Eat & Drink | eat.html | Restaurant list (edit PLACES/SITES in assets/eat.js), Featured spots, "Own a restaurant?" form |
| Talk | talk.html | Message board; posts go through the Cloudflare Worker and Claude's moderator |

Shared code: assets/site.js (most pages), assets/site.css, assets/talk.js, assets/eat.js, assets/stars.js.
**Cache tag:** every page loads assets with `?v=YYYYMMDDx`. Bump it on every page when site.js/site.css change
(eat.js has its own tag on eat.html).

## The forecast workflow (GitHub Actions)

`.github/workflows/ai-forecast.yml`, started 3 times a day by a Cloudflare cron (about 4:41 am, 11:43 am, 5:47 pm
Pagosa time) through the Talk Worker. Steps, in order:
1. `scripts/resort_snow.py`: resorts' own snow reports → resort-snow.json
2. `scripts/news.py`: Town, County and Pagosa Daily Post RSS → news.json (filters out opinion and national politics)
3. `scripts/eat_links.py`: weekly website/menu check → eat-links.json
4. `scripts/ai_forecast.py`: live data + Claude → ai-forecast.json, log; also runs `scripts/talk_answers.py` (draft answers for Ask a local)
5. `scripts/scorecard.py`: grades Claude's snow calls → scorecard.json
6. `scripts/home_static.py` + `scripts/eat_static.js`: write the headlines, news and restaurant list into index.html
   and eat.html as plain HTML, so Google sees them (the browser still redraws them live)
7. Commits it all, then `git pull --rebase` and push

Every step except 4 is "never stops the forecast" (continue-on-error).
**Claude can't write into `.github` from the chat.** Workflow changes arrive as `scripts\ai-forecast.yml`; move it with
`Move-Item scripts\ai-forecast.yml .github\workflows\ai-forecast.yml -Force`.

## Pagosa Talk (Cloudflare Worker)

- Code: `talk/worker.js`, pasted into the Cloudflare dashboard editor (Worker `pagosa-talk`, D1 database). Admin page: the Worker's `/admin`.
- Claude moderator (Haiku): approves clear posts, holds anything unclear; posts with a link are always held. Discord pings ✅/⏸️.
- Advertising inquiries (`/api/leads`) are saved in the admin page and pinged to Discord 💼.
- Reply alerts: visitors' own posts are remembered in their browser; a "💬 new replies" bar shows on every page.

## Secrets (names only, never paste values in chat)

- **Cloudflare Worker:** ADMIN_PASSWORD, GH_TOKEN, BOT_TOKEN, DISCORD_WEBHOOK, ANTHROPIC_API_KEY (its own key). ALLOWED_ORIGINS is a plain variable.
- **GitHub repo:** ANTHROPIC_API_KEY, TALK_BOT_TOKEN (same value as BOT_TOKEN). Optional variable AI_MODEL.
- Dave adds and changes secrets himself; Claude never types keys or passwords.

## Domain, search and accounts

- pagosanow.com is registered at Cloudflare (auto-renews yearly). DNS: 4 A records 185.199.108-111.153 plus CNAME www →
  elwood67.github.io, all "DNS only". GitHub Pages custom domain is set, Enforce HTTPS is on.
- **Google Search Console:** Domain property verified; sitemap.xml submitted; robots.txt allows all.
  - Titles and descriptions target real searches (Pagosa Springs weather, San Juan River level, Wolf Creek snow report,
    Wolf Creek Pass cameras, Pagosa Springs restaurants).
  - The domain's old owners (2005 land sales, 2020-21 spam pages) left nothing indexed. Leave old URLs as 404s and never redirect them.
- Visitor counts: GoatCounter (elwood67.goatcounter.com); Eat & Drink button clicks are counted as events.
- Facebook Page "PagosaNow" is set up, with visitor posts turned off. Instagram @pagosanow is not claimed yet.
- News: the Pagosa SUN said no to using its headlines; it stays off the site.

## How changes get delivered

Claude stages the PC copy, checks it matches what was last delivered, writes the new files into the PC folder, and
re-checks them byte for byte. Then Dave pushes:

```powershell
cd C:\Users\davet\river\san-juan-river
git add -A
git commit -m "what changed"
git pull --rebase
git push
```

**Always end with `git pull --rebase` then `git push`**, because the forecast bot commits several times a day.
If Pages gets stuck "waiting for another serialized run", cancel it in Actions and push an empty commit
(`git commit --allow-empty -m "rebuild"`).

## Open to-do list

- **Search Console:** Request indexing for river, home, weather and snow (it errored on Dec 31; retry).
- **Links from other sites:** Jen is asking the Chamber, visitor center and others to link to PagosaNow.
- **Instagram:** claim @pagosanow.
- **Restaurants:**
  - Is PS Chocolates still open?
  - Maybe add Hidden Track, Caldwell's Liberty Bar, Santy's Taco Shop.
  - The Choke Cherry Tree's website security certificate has expired, so its link is hidden.
- **Later:**
  - Sheriff news (no arrests).
  - A daily Facebook post draft.
  - More for paying advertisers.
  - Push notifications for Talk.
  - Optional courtesy note to Bill Hudson (Pagosa Daily Post).
