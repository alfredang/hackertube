#!/usr/bin/env python3
"""Step 3: fetch YouTube metadata for every candidate video.

* With YOUTUBE_API_KEY set (Google Cloud -> YouTube Data API v3): title,
  channel, upload date, duration, views, likes, embeddable — 50 ids per call.
* Without a key: YouTube oEmbed (no key) for title + channel; deleted,
  private and non-embeddable videos are detected and dropped.

Results are cached in data/meta.json so the step is resumable and only new
ids are looked up on later runs.
"""
import json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.join(os.path.dirname(__file__), "..")
CAND = os.path.join(ROOT, "data", "candidates.json")
META = os.path.join(ROOT, "data", "meta.json")
def _key():
    if os.environ.get("YOUTUBE_API_KEY"):
        return os.environ["YOUTUBE_API_KEY"]
    # project .env (git-ignored) or ~/.hackertube_env: YOUTUBE_API_KEY=...
    for f in (os.path.join(ROOT, ".env"), os.path.expanduser("~/.hackertube_env")):
        if os.path.exists(f):
            for line in open(f):
                if line.startswith("YOUTUBE_API_KEY="):
                    return line.split("=", 1)[1].strip() or None
    return None


KEY = _key()
UA = {"User-Agent": "hackertube-pipeline/1.0"}


def get_json(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def iso_dur(s):
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", s or "")
    if not m:
        return None
    d, h, mi, se = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + se


def via_api(ids):
    url = "https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode({
        "part": "snippet,contentDetails,statistics,status",
        "id": ",".join(ids), "key": KEY, "maxResults": 50})
    found = {}
    for it in get_json(url).get("items", []):
        sn, st, cd, ss = it["snippet"], it.get("statistics", {}), it["contentDetails"], it["status"]
        found[it["id"]] = {
            "ok": ss.get("embeddable", True) and ss.get("privacyStatus") == "public",
            "title": sn["title"], "channel": sn["channelTitle"],
            "channelId": sn["channelId"], "published": sn["publishedAt"][:10],
            "dur": iso_dur(cd.get("duration")),
            "views": int(st["viewCount"]) if "viewCount" in st else None,
            "likes": int(st["likeCount"]) if "likeCount" in st else None,
            "desc": (sn.get("description") or "")[:500],
            "live": sn.get("liveBroadcastContent") != "none",
        }
    return {i: found.get(i, {"ok": False}) for i in ids}


def via_oembed(vid):
    url = "https://www.youtube.com/oembed?format=json&url=" + urllib.parse.quote(
        f"https://www.youtube.com/watch?v={vid}")
    for attempt in range(4):
        try:
            d = get_json(url)
            return vid, {"ok": True, "title": d["title"], "channel": d["author_name"],
                         "channelUrl": d.get("author_url")}
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403, 404):  # deleted / private / not embeddable
                return vid, {"ok": False, "why": e.code}
            time.sleep(2 * (attempt + 1))
        except Exception:
            time.sleep(2 * (attempt + 1))
    return vid, None  # transient failure: retry next run


def main():
    cands = json.load(open(CAND))
    meta = json.load(open(META)) if os.path.exists(META) else {}
    # with a key, upgrade entries that only have oEmbed data
    todo = [c["id"] for c in cands if c["id"] not in meta or (KEY and "dur" not in meta[c["id"]] and meta[c["id"]].get("ok"))]
    print(f"{len(todo)} ids to look up ({'YouTube Data API' if KEY else 'oEmbed, no API key'})")
    done = 0
    if KEY:
        for i in range(0, len(todo), 50):
            meta.update(via_api(todo[i:i + 50]))
            done += len(todo[i:i + 50])
            if i % 1000 == 0:
                print(f"  {done}/{len(todo)}", flush=True)
                json.dump(meta, open(META, "w"))
    else:
        with ThreadPoolExecutor(16) as ex:
            for vid, m in ex.map(via_oembed, todo):
                if m is not None:
                    meta[vid] = m
                done += 1
                if done % 1000 == 0:
                    print(f"  {done}/{len(todo)}", flush=True)
                    json.dump(meta, open(META, "w"))
    json.dump(meta, open(META, "w"))
    ok = sum(1 for c in cands if meta.get(c["id"], {}).get("ok"))
    print(f"available: {ok}/{len(cands)}")


if __name__ == "__main__":
    sys.exit(main())
