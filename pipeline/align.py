"""Monotonic alignment of precomputed bilingual similarities. Never applies corrections."""
from __future__ import annotations

import argparse
import math
from pathlib import Path

from pipeline.__main__ import canonical, digest, private_workspace, read_json, write_once

def align_scores(scores, threshold=0.65, gap_penalty=0.0):
    """Return ordered (English index, Japanese index, similarity) candidates.

    A pair below threshold is forbidden. Gaps preserve unmatched rows.
    The threshold is an illustrative configurable score, not calibrated probability.
    """
    if not math.isfinite(threshold) or not -1 <= threshold <= 1:
        raise ValueError("Threshold must be between -1 and 1")
    if not math.isfinite(gap_penalty) or gap_penalty < 0:
        raise ValueError("Gap penalty must be nonnegative")
    n = len(scores)
    m = len(scores[0]) if n else 0
    if any(len(row) != m for row in scores):
        raise ValueError("Similarity matrix must be rectangular")
    if any(not isinstance(s, (int, float)) or not math.isfinite(s) or not -1 <= s <= 1 for row in scores for s in row):
        raise ValueError("Invalid cosine similarity")
    # Use two numeric rows and a byte per traceback cell instead of storing
    # the entire numeric dynamic-programming matrix.
    trace = [bytearray(m+1) for _ in range(n+1)]
    previous = [-gap_penalty*j for j in range(m+1)]
    for j in range(1, m+1):
        trace[0][j] = 2
    for i in range(1, n+1):
        current = [-gap_penalty*i] + [0.0]*m
        trace[i][0] = 1
        for j in range(1, m+1):
            s = scores[i-1][j-1]
            up = previous[j] - gap_penalty
            left = current[j-1] - gap_penalty
            match = previous[j-1] + s - threshold if s > threshold else -math.inf
            # Deterministic tie-breaking: prefer gaps to zero-margin matches.
            if match > up and match > left:
                current[j], trace[i][j] = match, 3
            elif up >= left:
                current[j], trace[i][j] = up, 1
            else:
                current[j], trace[i][j] = left, 2
        previous = current
    pairs = []
    i, j = n, m
    while i or j:
        step = trace[i][j]
        if step == 3:
            pairs.append((i-1, j-1, scores[i-1][j-1]))
            i, j = i-1, j-1
        elif step == 1:
            i -= 1
        elif step == 2:
            j -= 1
        else:
            raise RuntimeError("Invalid traceback")
    return list(reversed(pairs))

def proposals(payload, threshold=0.65, gap_penalty=0.0):
    """Input is a frozen score artifact with ordered source-cell references."""
    en, ja, scores = payload["english_rows"], payload["japanese_rows"], payload["scores"]
    for rows in (en, ja):
        if any(type(row) is not int or row < 1 for row in rows) or rows != sorted(set(rows)):
            raise ValueError("Source rows must be strictly increasing positive integers")
    if len(scores) != len(en) or any(len(row) != len(ja) for row in scores):
        raise ValueError("Score dimensions must match source rows")
    matches = align_scores(scores, threshold, gap_penalty)
    return {
        "status": "review_required",
        "source_score_sha256": digest(canonical(payload)),
        "threshold": threshold,
        "gap_penalty": gap_penalty,
        "matches": [{"english_row": en[i], "japanese_row": ja[j],
                     "similarity": score, "row_offset": ja[j]-en[i],
                     "status": "candidate"} for i, j, score in matches],
        "unmatched_english_rows": [row for i, row in enumerate(en) if i not in {x[0] for x in matches}],
        "unmatched_japanese_rows": [row for j, row in enumerate(ja) if j not in {x[1] for x in matches}],
    }

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace", required=True)
    p.add_argument("--scores", required=True)
    p.add_argument("--threshold", type=float, default=0.65)
    p.add_argument("--gap-penalty", type=float, default=0.0)
    args = p.parse_args()
    workspace = private_workspace(args.workspace)
    payload = read_json(args.scores)
    output = proposals(payload, args.threshold, args.gap_penalty)
    output["algorithm_sha256"] = digest(Path(__file__).read_bytes())
    blob = canonical(output)
    path = workspace / "alignment" / digest(blob) / "proposals.json"
    write_once(path, blob)
    print(path)

if __name__ == "__main__":
    main()
