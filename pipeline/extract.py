#!/usr/bin/env python3
"""Step 2: turn raw HN comments into candidate videos.

For every YouTube video id linked in a comment we collect who linked it, in
which thread, and a cleaned snippet. Self-promotion and spam are removed, and
each video gets a score based on the number of *distinct* HN users who
recommended it (one vote per user per video).
"""
import html, json, os, re
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(__file__), "..")
RAW = os.path.join(ROOT, "data", "raw", "comments.jsonl")
OUT = os.path.join(ROOT, "data", "candidates.json")

VID = re.compile(
    r"(?:youtube(?:-nocookie)?\.com/(?:watch\?(?:[^\s\"'<>]*?&)?v=|embed/|v/|live/)"
    r"|youtu\.be/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])")
TAG = re.compile(r"<[^>]+>")
WS = re.compile(r"\s+")

# a commenter talking about their own video / channel
SELF = re.compile(
    r"\b(my|our) (own )?(youtube )?(channel|video|vlog|talk|presentation|"
    r"lecture|series|course|demo|playlist|podcast|stream)\b|\bI (made|recorded|"
    r"filmed|uploaded|created|produced|gave|did) (a|this|the|an|my)\b|"
    r"\b(please )?(like and )?subscribe\b|\bshameless(ly)? plug\b|\bself[- ]promo",
    re.I)
# language that signals a genuine recommendation
REC = re.compile(
    r"recommend|must[- ]watch|worth (a |the )?(watch|your time|watching)|"
    r"(great|excellent|fantastic|amazing|brilliant|wonderful|superb|fascinating|"
    r"favorite|favourite|classic|best|good|nice|lovely|incredible|awesome|"
    r"interesting|informative|insightful|enlightening) (talk|lecture|video|"
    r"documentary|explanation|series|intro|introduction|presentation|channel|"
    r"overview|course|tutorial|keynote|interview|demo)|check (it )?out|"
    r"highly|watch this|you (should|might|may) (enjoy|like|watch)|"
    r"changed (my|the way)|blew my mind|eye[- ]opening|gem|definitive|"
    r"I love (this|that)|one of the best|if you have (time|\d+ ?min)",
    re.I)


def clean(text):
    t = html.unescape(TAG.sub(" ", (text or "").replace("<p>", "\n")))
    return WS.sub(" ", t).strip()


def main():
    videos = defaultdict(lambda: {"votes": {}, "threads": set()})
    n_comments = 0
    with open(RAW) as f:
        for line in f:
            try:
                c = json.loads(line)
            except json.JSONDecodeError:  # partially written last line
                continue
            raw = html.unescape(c.get("comment_text") or "")
            ids = list(dict.fromkeys(VID.findall(raw)))
            if not ids:
                continue
            n_comments += 1
            text = clean(raw)
            selfpromo = bool(SELF.search(text))
            rec = bool(REC.search(text))
            author = c.get("author") or "?"
            for vid in ids:
                v = videos[vid]
                prev = v["votes"].get(author)
                entry = {
                    "id": c["objectID"], "t": c["created_at_i"],
                    "story": c.get("story_id"), "st": c.get("story_title") or "",
                    "x": text[:700], "rec": rec, "self": selfpromo,
                    "list": len(ids),
                }
                # keep each user's most recommendation-like comment
                if prev is None or (rec and not prev["rec"]) or (
                        prev["self"] and not selfpromo):
                    v["votes"][author] = entry
                if c.get("story_id"):
                    v["threads"].add(c["story_id"])

    # authors who self-promote anywhere get their votes on that video dropped;
    # authors who post the same video into many threads are treated as spam
    out = []
    for vid, v in videos.items():
        good = {a: e for a, e in v["votes"].items() if not e["self"]}
        if not good:
            continue
        n = len(good)
        recs = sum(1 for e in good.values() if e["rec"])
        # "recommended by a few people": 3+ distinct users, or 2 where at least
        # one of them uses recommending language
        if n < 2 or (n == 2 and not recs):
            continue
        quotes = sorted(good.items(), key=lambda kv: (
            not kv[1]["rec"], kv[1]["list"] > 3, -len(kv[1]["x"])))
        out.append({
            "id": vid, "n": n, "recs": recs,
            "first": min(e["t"] for e in good.values()),
            "last": max(e["t"] for e in good.values()),
            "threads": len(v["threads"]),
            "authors": sorted(good),
            "stories": sorted({e["st"] for e in good.values() if e["st"]})[:6],
            "quotes": [{"by": a, "cid": e["id"], "t": e["t"], "st": e["st"],
                        "x": e["x"]} for a, e in quotes[:5]],
        })
    out.sort(key=lambda v: (-v["n"], -v["recs"], -v["last"]))
    with open(OUT, "w") as f:
        json.dump(out, f)
    hist = defaultdict(int)
    for v in out:
        hist[min(v["n"], 10)] += 1
    print(f"{n_comments} comments with YouTube links, {len(videos)} distinct "
          f"videos, {len(out)} candidates")
    print("recommender histogram (n: videos):", dict(sorted(hist.items())))


if __name__ == "__main__":
    main()
