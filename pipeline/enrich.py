#!/usr/bin/env python3
"""Step 4: have Claude (Sonnet, via the headless `claude -p` CLI) read each
candidate video together with the HN comments that link it, and decide:

* keep     - is it genuinely recommended (not merely cited, mocked, spam or
             self-promotion)?
* type     - talk / lecture / explainer / ...
* topics   - 1-3 slugs from the fixed taxonomy
* tags     - a few short search tags
* summary  - one sentence on what the video is
* why      - one sentence on why HN users recommend it
* evergreen- still worth watching years later?
* strength - per commenter: 2 strongly recommends, 1 recommends, 0 just cites

Resumable: results are appended to data/enrich.jsonl.
Usage: python3 pipeline/enrich.py [--limit N] [--workers 6] [--model sonnet]
"""
import argparse, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.path.insert(0, os.path.dirname(__file__))
from taxonomy import TAXONOMY, TYPES, TOPIC_LABEL  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")
CAND = os.path.join(ROOT, "data", "candidates.json")
META = os.path.join(ROOT, "data", "meta.json")
OUT = os.path.join(ROOT, "data", "enrich.jsonl")
CLAUDE = os.environ.get("CLAUDE_BIN", os.path.expanduser("~/.local/bin/claude"))

TOPICS_TXT = "\n".join(f"- {s}: {l}" for g in TAXONOMY.values() for s, l in g.items())
SYSTEM = f"""You curate a video site built only from YouTube videos that Hacker News users recommended in comments.
For each video you get its title, channel and the HN comments that linked it. Return ONLY a JSON array, one object per video, no prose, no code fences:
{{"id": str, "keep": bool, "type": one of {TYPES}, "topics": [1-3 slugs], "tags": [3-6 short lowercase search tags],
 "summary": "<=30 words: what the video is, factual, no hype", "why": "<=25 words starting 'Recommended as' / 'Recommended for': why HN users point people to it",
 "evergreen": bool, "strength": {{"<commenter>": 0|1|2}}}}
keep=false when no commenter actually recommends watching it (only cited as evidence, criticised, mocked, a news clip used as a source),
or when it is spam, self-promotion, a dead/off-topic link, or shallow clickbait. Music, comedy and fun videos are fine when recommended.
strength: 2 = enthusiastic recommendation, 1 = recommends/points people to it, 0 = merely cites or disapproves.
evergreen=true when the content stays worth watching for years (not tied to a news cycle or product launch).
Topic slugs (use only these):
{TOPICS_TXT}"""


def load_done():
    done = {}
    if os.path.exists(OUT):
        for line in open(OUT):
            try:
                r = json.loads(line)
                done[r["id"]] = r
            except Exception:
                pass
    return done


def video_block(c, m):
    lines = [f"### id={c['id']}", f"title: {m.get('title')}", f"channel: {m.get('channel')}"]
    if m.get("desc"):
        lines.append(f"description: {m['desc'][:240]}")
    for q in c["quotes"][:3]:
        lines.append(f"- @{q['by']} (thread: {q['st'][:80]}): {q['x'][:320]}")
    return "\n".join(lines)


def run_batch(batch, model):
    prompt = "Videos:\n\n" + "\n\n".join(video_block(c, m) for c, m in batch)
    cmd = [CLAUDE, "-p", "--model", model, "--strict-mcp-config", "--setting-sources", "",
           "--tools", "", "--no-session-persistence", "--system-prompt", SYSTEM]
    for attempt in range(3):
        try:
            p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=600)
            txt = p.stdout.strip()
            txt = txt[txt.find("["): txt.rfind("]") + 1]
            res = json.loads(txt)
            ids = {c["id"] for c, _ in batch}
            out = []
            for r in res:
                if r.get("id") not in ids:
                    continue
                r["topics"] = [t for t in r.get("topics", []) if t in TOPIC_LABEL][:3]
                if r.get("type") not in TYPES:
                    r["type"] = "other"
                out.append(r)
            return out
        except Exception as e:
            err = e
    print(f"  batch failed: {err}", file=sys.stderr)
    return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--batch", type=int, default=25)
    ap.add_argument("--model", default="sonnet")
    a = ap.parse_args()

    cands = json.load(open(CAND))
    meta = json.load(open(META))
    done = load_done()
    todo = [(c, meta[c["id"]]) for c in cands
            if meta.get(c["id"], {}).get("ok") and c["id"] not in done]
    if a.limit:
        todo = todo[: a.limit]
    batches = [todo[i:i + a.batch] for i in range(0, len(todo), a.batch)]
    print(f"{len(done)} already enriched, {len(todo)} to go in {len(batches)} batches")
    n = 0
    with open(OUT, "a") as f, ThreadPoolExecutor(a.workers) as ex:
        futs = [ex.submit(run_batch, b, a.model) for b in batches]
        for fut in as_completed(futs):
            for r in fut.result():
                f.write(json.dumps(r) + "\n")
                n += 1
            f.flush()
            print(f"  enriched {n}/{len(todo)}", flush=True)
    print("done")


if __name__ == "__main__":
    main()
