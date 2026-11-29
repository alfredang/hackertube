#!/usr/bin/env python3
"""Step 5: build the static site data.

site/data/videos.json        compact list of every kept video (loaded on start)
site/data/topics.json        taxonomy with per-topic counts
site/data/v/<shard>.json     HN comments + related ids per video (lazy-loaded)
site/data/hackertube-export.json  full dataset export (for your own agent)
"""
import json, math, os, sys, time
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(__file__))
from taxonomy import TAXONOMY, TOPIC_GROUP, TOPIC_LABEL  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")
D = lambda *p: os.path.join(ROOT, "data", *p)  # noqa: E731
SITE = os.path.join(ROOT, "site", "data")
SHARDS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"


def shard(vid):
    # hex of the first char: case-safe on case-insensitive filesystems (a.json vs A.json)
    return f"{ord(vid[0]):02x}"


def main():
    cands = {c["id"]: c for c in json.load(open(D("candidates.json")))}
    meta = json.load(open(D("meta.json")))
    enrich = {}
    if os.path.exists(D("enrich.jsonl")):
        for line in open(D("enrich.jsonl")):
            r = json.loads(line)
            enrich[r["id"]] = r
    use_llm = bool(enrich)

    now = time.time()
    videos, detail = [], {}
    for vid, c in cands.items():
        m = meta.get(vid) or {}
        if not m.get("ok") or m.get("live"):
            continue
        e = enrich.get(vid)
        if use_llm and (e is None or not e.get("keep")):
            continue
        strength = (e or {}).get("strength", {})
        # at least two different commenters Claude judged as genuinely recommending it
        if use_llm and sum(1 for s in strength.values() if s >= 1) < 2:
            continue
        quotes = []
        for q in c["quotes"]:
            s = strength.get(q["by"], strength.get("@" + q["by"], 1))
            quotes.append({**q, "s": s})
        votes = {a: strength.get(a, strength.get("@" + a, 1)) for a in c["authors"]}
        recommenders = [a for a, s in votes.items() if s > 0] or c["authors"]
        n = len(recommenders)
        if n == 0:
            continue
        # score: strength-weighted distinct recommenders, a little credit for
        # being recommended across many threads/years, nothing for raw views
        span_years = (c["last"] - c["first"]) / (365 * 86400)
        score = sum(max(s, 0) for s in votes.values()) + 0.5 * math.log1p(c["threads"]) \
            + 0.3 * math.log1p(span_years)
        quotes.sort(key=lambda q: (-q["s"], -len(q["x"])))
        videos.append({
            "id": vid, "t": m["title"], "c": m["channel"],
            "d": m.get("dur"), "v": m.get("views"), "lk": m.get("likes"),
            "p": m.get("published"),
            "ty": (e or {}).get("type", "other"),
            "tp": (e or {}).get("topics", []), "tg": (e or {}).get("tags", []),
            "s": (e or {}).get("summary", ""), "w": (e or {}).get("why", ""),
            "e": bool((e or {}).get("evergreen")),
            "n": n, "sc": round(score, 2),
            "f": time.gmtime(c["first"]).tm_year, "l": c["last"],
            "y2": time.gmtime(c["last"]).tm_year,
        })
        detail[vid] = {"q": quotes, "authors": recommenders,
                       "stories": c["stories"], "threads": c["threads"]}

    videos.sort(key=lambda v: -v["sc"])
    ids = {v["id"] for v in videos}
    byid = {v["id"]: v for v in videos}

    # ---- related videos: co-recommended by the same people / in same threads
    by_author, by_story, by_chan, by_topic = (defaultdict(set) for _ in range(4))
    for v in videos:
        dt = detail[v["id"]]
        for a in dt["authors"]:
            by_author[a].add(v["id"])
        for q in dt["q"]:
            by_story[q["st"]].add(v["id"])
        by_chan[v["c"]].add(v["id"])
        for t in v["tp"]:
            by_topic[t].add(v["id"])
    for v in videos:
        sc = Counter()
        dt = detail[v["id"]]
        for a in dt["authors"]:
            if len(by_author[a]) < 400:  # prolific linkers carry little signal
                for o in by_author[a]:
                    sc[o] += 3 / math.log2(2 + len(by_author[a]))
        for q in dt["q"]:
            if q["st"] and len(by_story[q["st"]]) < 200:
                for o in by_story[q["st"]]:
                    sc[o] += 2
        for o in by_chan[v["c"]]:
            sc[o] += 1.5
        for t in v["tp"]:
            for o in by_topic[t]:
                sc[o] += 0.6
        sc.pop(v["id"], None)
        rel = sorted(sc, key=lambda o: (-sc[o] - 0.05 * byid[o]["sc"]))[:24]
        dt["r"] = rel

    # ---- write
    os.makedirs(os.path.join(SITE, "v"), exist_ok=True)
    for old in os.listdir(os.path.join(SITE, "v")):
        os.remove(os.path.join(SITE, "v", old))
    # summaries live in the lazy shards; the startup list stays small
    slim = [{k: x for k, x in v.items() if k not in ("s", "w")} for v in videos]
    json.dump(slim, open(os.path.join(SITE, "videos.json"), "w"), separators=(",", ":"))
    shards = defaultdict(dict)
    for vid, dt in detail.items():
        if vid in ids:
            v = byid[vid]
            shards[shard(vid)][vid] = {"q": dt["q"], "r": dt["r"], "th": dt["threads"],
                                       "s": v["s"], "w": v["w"]}
    for k, val in shards.items():
        json.dump(val, open(os.path.join(SITE, "v", f"{k}.json"), "w"), separators=(",", ":"))
    counts = Counter(t for v in videos for t in v["tp"])
    topics = [{"group": g, "topics": [{"slug": s, "label": l, "n": counts.get(s, 0)}
                                      for s, l in ts.items() if counts.get(s, 0)]}
              for g, ts in TAXONOMY.items()]
    json.dump(topics, open(os.path.join(SITE, "topics.json"), "w"), separators=(",", ":"))

    export = {
        "about": "HackerTube dataset: YouTube videos recommended in Hacker News comments. "
                 "Each video lists the HN comments (with ids) that recommended it. "
                 "Build your own version: https://news.ycombinator.com/item?id=<cid> links each comment.",
        "generated": time.strftime("%Y-%m-%d"),
        "fields": {"t": "title", "c": "channel", "d": "duration s", "v": "views", "p": "upload date",
                   "ty": "type", "tp": "topic slugs", "tg": "tags", "s": "summary", "w": "why HN recommends it",
                   "e": "evergreen", "n": "distinct HN recommenders", "sc": "score",
                   "comments": "HN comments: by, cid, t (unix), st (thread title), x (text), s (strength 0-2)"},
        "topics": {s: {"label": TOPIC_LABEL[s], "group": TOPIC_GROUP[s]} for s in TOPIC_LABEL},
        "videos": [{**v, "comments": detail[v["id"]]["q"]} for v in videos],
    }
    json.dump(export, open(os.path.join(SITE, "hackertube-export.json"), "w"), separators=(",", ":"))

    years = [v["f"] for v in videos]
    print(f"{len(videos)} videos (LLM-filtered: {use_llm}), {len(counts)} topics, "
          f"first recommended {min(years)}-{max(years)}, "
          f"{sum(len(detail[v['id']]['q']) for v in videos)} comments")


if __name__ == "__main__":
    main()
