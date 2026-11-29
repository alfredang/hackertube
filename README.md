# HackerTube

A YouTube-style site where every video was recommended by Hacker News commenters. No algorithmic slop, no accounts,
no tracking. Inspired by [Andrej Karpathy's HackerTube](https://karpathy.bearblog.dev/hacker-tube/).

## Live Demo

**https://alfredang.github.io/hackertube/**

![HackerTube — home screen](screenshot.png)

**10,894 videos** recommended by at least two different HN users · **38,780** HN comments · **2007–2026** ·
**112 topics** in 15 areas

## Features

- **Only HN-recommended videos.** 280,965 HN comments that link to YouTube were mined. Self-promotion, spam and passing
  citations were removed, and each video was scored by how many *different* people recommended it.
- **Claude-curated.** Claude Sonnet read each of 15,590 candidate videos together with its HN comments. It kept only
  genuine recommendations and wrote the summary, the "why HN recommends it" line, the type, topics, tags and an
  evergreen flag.
- **Mid-video thumbnails.** Cards use `hq2.jpg`, the frame from the middle of the video, instead of the uploader's
  clickbait thumbnail.
- **For You without an account.** The feed is computed in your browser from what you watch, like and hide
  (localStorage). It mixes HN classics, hidden gems, recent picks, deep cuts, topic exploration and
  "Because you watched …".
- **Watch page.** Shows the HN comments that recommended the video, rated *Strongly recommends* / *Recommends* /
  *Mentions* and linked to HN, plus a co-recommended **Up next** list (same people, same threads) with autoplay.
- **Browse.** Filters for upload date, type, duration, hidden gems (under 100K YouTube views) and evergreen, plus
  sorts by HN score, recency, upload date, views, like ratio and recommender count, 112 topic pages and search. Liked,
  History and Watch later pages.
- **Keyboard shortcuts.** Press `?` for the list (`/` search, `j`/`k` move, `l` like, `w` later, `x` not interested,
  `n` next, `r` random, `d` dark mode, `g h`/`g b`/`g c` navigation). Dark mode is included.
- **Data export.** Download `site/data/hackertube-export.json`, the full dataset (videos, topics, summaries and the
  HN comments that recommended each one), and give it to your own agent to build your own version.

## Tech

A fully static site: vanilla JavaScript, CSS and JSON, with no framework, no build step and no server. Hash routing
(`#/watch/<id>`) lets it run on any static host. A Python data pipeline produces the JSON. The YouTube IFrame API
(`youtube-nocookie.com`) plays the videos.

## Run locally

```bash
git clone https://github.com/alfredang/hackertube.git
cd hackertube/site && python3 -m http.server 8811   # open http://localhost:8811
```

## Build your own with Claude

Paste this prompt into [Claude Code](https://claude.com/claude-code), in an empty folder, to have it build HackerTube
from scratch and run it on localhost. It takes about 1–2 hours, most of it the data steps.

```text
Build "HackerTube": a YouTube-style website that shows only YouTube videos recommended in Hacker News comments,
and run it on http://localhost:8811.

DATA PIPELINE (Python 3, standard library only, every step cached and resumable):
1. Fetch every HN comment that links to YouTube from the public Algolia HN Search API
   (https://hn.algolia.com/api/v1/search_by_date, tags=comment, queries "youtube.com" and "youtu.be",
   hitsPerPage=1000, typoTolerance=false). Algolia returns at most 1000 hits per request, so walk back in time
   with numericFilters=created_at_i<=X. Save to data/raw/comments.jsonl.
2. HTML-unescape each comment and extract YouTube video ids (watch?v=, youtu.be/, embed/, v/, live/).
   Count DISTINCT HN users per video (one vote per user). Drop self-promotion ("my channel", "I made a video",
   "subscribe"). Keep videos with 3+ distinct recommenders, or 2 where at least one comment uses recommending
   language ("highly recommend", "great talk", "worth watching", ...).
3. Get YouTube metadata. If YOUTUBE_API_KEY is set, use the YouTube Data API v3 videos.list in batches of 50:
   title, channel, upload date, duration, views, likes, embeddable. Otherwise use keyless oEmbed
   (https://www.youtube.com/oembed). Drop deleted, private and non-embeddable videos.
4. Have Claude Sonnet (headless: claude -p --model sonnet --tools "" --strict-mcp-config) read each video in
   batches of 40 with its title, channel and up to 3 HN comments. It returns JSON per video: keep (a genuine
   recommendation, not a citation, spam or meme), type (talk/lecture/explainer/tutorial/documentary/interview/
   demo/commentary/comedy/music), 1-3 topics from a fixed taxonomy of about 110 topics in 15 groups, 3-6 tags,
   a one-sentence summary, a "Recommended as ..." line, an evergreen flag, and a 0/1/2 strength per commenter.
   Keep only videos with at least 2 commenters rated 1 or higher.
5. Build static JSON in site/data/: videos.json (compact list), topics.json, 64 lazy-loaded shards with each
   video's HN comments, summary and related ids, and a full dataset export. Related videos are those
   co-recommended by the same users or in the same HN threads, then the same channel and shared topics.
   Score = strength-weighted distinct recommenders.

WEBSITE (static, vanilla JS/CSS, no framework, hash routing so it works on GitHub Pages):
- YouTube-like layout: top search bar, left sidebar (Home, Browse, Longs, Categories, Liked, History,
  Watch later, Settings & data, About), responsive card grid, dark mode, HN-orange accent.
- Thumbnails use the middle frame https://i.ytimg.com/vi/<id>/hq2.jpg, not the uploader's thumbnail.
- Home "For You" without accounts: the state (history, likes, hidden videos, topic and channel affinity) lives in
  localStorage. Mix labelled sources: "An HN classic", "Hidden gem", "Recent on HN", "Deep cut",
  "Explore: <area>", "Random pick", "Because you watched ...", "More <topic>".
- Watch page: youtube-nocookie player via the IFrame API with autoplay of the next video; title, channel,
  "N HN recommenders · recommended in K threads, years"; Like / Watch later / Not interested / Share /
  YouTube buttons; summary, why, topic chips and tags; the HN comments with author, year, thread title,
  strength label and "View on HN" link (the video's own URL replaced by "▶ this video"); "Up next" list.
- Browse filters (upload date, type, duration, hidden gems, evergreen) and sorts (best, recently recommended,
  upload date, views, like ratio, most recommenders); topic pages; search over title, channel, tags and topics.
- Keyboard shortcuts with a "?" help panel: / search, j/k/arrows move, Enter open, Esc back, n next, l like,
  w watch later, x not interested, r random, y open on YouTube, d dark mode, g+h/b/c/l/y/w navigation.
- Settings page: export/import/reset personal data, and a download link for the full dataset.

Finish by serving site/ with python3 -m http.server 8811, then open it in a browser and check the home page,
a watch page and the keyboard shortcuts work.
```

Or skip the data steps: clone this repo, which already contains the built `site/data/`, and run the two commands above.

## Rebuild the data

```bash
./run_pipeline.sh          # each step is cached and resumable
```

| Step | Script | What it does |
|---|---|---|
| 1 | `pipeline/fetch_hn.py` | Fetches every HN comment linking to YouTube from the public [Algolia HN Search API](https://hn.algolia.com/api) |
| 2 | `pipeline/extract.py` | Extracts video ids, counts distinct recommenders, filters spam and self-promotion; keeps videos with 3+ recommenders, or 2 with recommending language |
| 3 | `pipeline/metadata.py` | Gets metadata from the YouTube Data API v3 if a key is set, otherwise from keyless oEmbed; drops deleted, private and non-embeddable videos |
| 4 | `pipeline/enrich.py` | Runs `claude -p --model sonnet` in batches of 40: keep/drop, strength per commenter, summary, type, topics, tags, evergreen |
| 5 | `pipeline/build.py` | Requires 2+ genuine recommenders, scores the videos, computes related videos, writes `site/data/*.json` and the export |

**YouTube metadata:** step 3 reads `YOUTUBE_API_KEY` from the environment, from the project `.env` (git-ignored) or
from `~/.hackertube_env`. Create the key in Google Cloud with *YouTube Data API v3* enabled, and restrict the key to
that API. A full run uses about 320 of the 10,000 free daily quota units. Without a key, the pipeline falls back to
oEmbed and the site hides the duration and upload-date filters and the view-based sorts.

## Project structure

```
hackertube/
├── site/                     # the static website (deployed to GitHub Pages)
│   ├── index.html
│   ├── app.js                # router, For You engine, watch page, keyboard shortcuts
│   ├── style.css
│   └── data/
│       ├── videos.json       # compact list of all videos (loaded at start)
│       ├── topics.json       # taxonomy with counts
│       ├── v/<hex>.json      # 64 lazy-loaded shards: HN comments, summary, related ids
│       └── hackertube-export.json
├── pipeline/                 # data pipeline (steps 1-5) + taxonomy.py
├── run_pipeline.sh
└── .github/workflows/deploy-pages.yml
```

Raw pipeline data (`data/`, about 300 MB) is not committed. `run_pipeline.sh` regenerates it.

## Deployment

On every push to `main`, the GitHub Actions workflow `.github/workflows/deploy-pages.yml` publishes `site/` to
GitHub Pages.

## Acknowledgements

- Idea: [Andrej Karpathy — HackerTube](https://karpathy.bearblog.dev/hacker-tube/)
- Data: Hacker News comments via the [Algolia HN Search API](https://hn.algolia.com/api); videos and metadata from YouTube
- Curation: Claude (Anthropic)

Powered by [Tertiary Infotech Academy Pte Ltd](https://www.tertiaryinfotech.com/)
