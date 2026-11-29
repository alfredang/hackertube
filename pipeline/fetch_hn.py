#!/usr/bin/env python3
"""Step 1: download every Hacker News comment that links to YouTube.

Uses the public Algolia HN Search API (no key). Algolia returns at most 1000
hits per request, so we walk backwards in time with created_at_i filters.
Resumable: re-running continues from the oldest comment already saved.
"""
import json, os, sys, time, urllib.parse, urllib.request

OUT = os.path.join(os.path.dirname(__file__), "..", "data", "raw", "comments.jsonl")
QUERIES = ["youtube.com", "youtu.be"]
API = "https://hn.algolia.com/api/v1/search_by_date"
FIELDS = ("objectID", "author", "comment_text", "created_at_i", "story_id",
          "story_title", "story_url", "parent_id")


def get(params, tries=6):
    url = API + "?" + urllib.parse.urlencode(params)
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return json.load(r)
        except Exception as e:  # rate limit / transient
            wait = 5 * (i + 1)
            print(f"  retry in {wait}s: {e}", file=sys.stderr)
            time.sleep(wait)
    raise SystemExit("Algolia keeps failing; re-run later to resume.")


def load_state():
    seen, oldest = set(), {}
    if os.path.exists(OUT):
        with open(OUT) as f:
            for line in f:
                c = json.loads(line)
                seen.add(c["objectID"])
                q = c.get("_q")
                oldest[q] = min(oldest.get(q, 1 << 62), c["created_at_i"])
    return seen, oldest


def main():
    seen, oldest = load_state()
    print(f"resuming with {len(seen)} comments")
    with open(OUT, "a") as out:
        for q in QUERIES:
            upper = oldest.get(q, int(time.time()) + 86400)
            while True:
                d = get({"query": q, "tags": "comment", "hitsPerPage": 1000,
                         "typoTolerance": "false",
                         "numericFilters": f"created_at_i<={upper}"})
                hits = d.get("hits", [])
                if not hits:
                    break
                new = 0
                for h in hits:
                    if h["objectID"] in seen:
                        continue
                    seen.add(h["objectID"])
                    rec = {k: h.get(k) for k in FIELDS}
                    rec["_q"] = q
                    out.write(json.dumps(rec) + "\n")
                    new += 1
                out.flush()
                low = min(h["created_at_i"] for h in hits)
                print(f"[{q}] {time.strftime('%Y-%m-%d', time.gmtime(low))} "
                      f"+{new} total={len(seen)}", flush=True)
                # step strictly older when a page brought nothing new
                upper = low if new and low < upper else low - 1
                if len(hits) < 1000 and new == 0:
                    break
                time.sleep(0.4)
    print(f"done: {len(seen)} comments -> {OUT}")


if __name__ == "__main__":
    main()
