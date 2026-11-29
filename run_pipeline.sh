#!/usr/bin/env bash
# Rebuild HackerTube's data from scratch (each step is resumable/cached).
#   YOUTUBE_API_KEY=... ./run_pipeline.sh     # optional key adds duration/views/upload date
set -euo pipefail
cd "$(dirname "$0")"
python3 pipeline/fetch_hn.py    # 1. every HN comment linking YouTube (Algolia HN API)
python3 pipeline/extract.py     # 2. video ids, distinct recommenders, spam/self-promo filter
python3 pipeline/metadata.py    # 3. YouTube metadata (Data API if key, else oEmbed)
python3 pipeline/enrich.py      # 4. Claude Sonnet: keep/drop, summary, type, topics, tags
python3 pipeline/build.py       # 5. static JSON for the site + dataset export
echo "Done. Preview: cd site && python3 -m http.server 8811"
