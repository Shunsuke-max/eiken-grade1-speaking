"""Evaluate alignment against frozen, fully labeled bilingual row pairs."""
from __future__ import annotations
import argparse
from pathlib import Path
from pipeline.__main__ import canonical,digest,private_workspace,read_json,write_once
from pipeline.align import proposals

def metrics(predicted, truth):
    p,t=set(predicted),set(truth)
    tp,fp,fn=len(p&t),len(p-t),len(t-p)
    precision=tp/(tp+fp) if tp+fp else None
    recall=tp/(tp+fn) if tp+fn else None
    f1=2*tp/(2*tp+fp+fn) if 2*tp+fp+fn else None
    return {"tp":tp,"fp":fp,"fn":fn,"precision":precision,"recall":recall,"f1":f1}

def benchmark(scores, labels, thresholds):
    if labels.get("fully_labeled") is not True:
        raise ValueError("Benchmark requires fully labeled evaluation subset including unmatched rows")
    if any(scores.get(k)!=labels.get(k) for k in ("snapshot_id","sheet")) or not scores.get("snapshot_id") or not scores.get("sheet"):
        raise ValueError("Snapshot or sheet mismatch")
    en,ja=labels["english_rows"],labels["japanese_rows"]
    if any(not isinstance(rows,list) or any(type(r) is not int or r<1 for r in rows) or rows!=sorted(set(rows)) for rows in (en,ja)):
        raise ValueError("Invalid label row lists")
    if not en or not ja:
        raise ValueError("Evaluation subset must contain both languages")
    if not set(en)<=set(scores["english_rows"]) or not set(ja)<=set(scores["japanese_rows"]):
        raise ValueError("Labels refer to absent score rows")
    truth=[tuple(x) for x in labels["pairs"]]
    if any(len(x)!=2 or x[0] not in en or x[1] not in ja for x in truth):
        raise ValueError("Invalid reference pair")
    if len({a for a,b in truth})!=len(truth) or len({b for a,b in truth})!=len(truth):
        raise ValueError("Reference must be one-to-one")
    ei={r:i for i,r in enumerate(scores["english_rows"])}
    ji={r:i for i,r in enumerate(scores["japanese_rows"])}
    subset={"english_rows":en,"japanese_rows":ja,"scores":[[scores["scores"][ei[a]][ji[b]] for b in ja] for a in en]}
    results=[{"method":"same_row",**metrics([(r,r) for r in en if r in ja],truth)}]
    for threshold in sorted(set(thresholds)):
        out=proposals(subset,threshold)
        results.append({"method":"monotonic_embedding","threshold":threshold,
                        **metrics([(m["english_row"],m["japanese_row"]) for m in out["matches"]],truth)})
    return {"score_sha256":digest(canonical(scores)),"labels_sha256":digest(canonical(labels)),
            "split":labels.get("split","unspecified"),"english_count":len(en),"japanese_count":len(ja),
            "reference_pairs":len(truth),"results":results}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True)
    p.add_argument("--scores",required=True)
    p.add_argument("--labels",required=True)
    p.add_argument("--threshold",type=float,action="append",required=True)
    args=p.parse_args()
    root=private_workspace(args.workspace)
    report=benchmark(read_json(args.scores),read_json(args.labels),args.threshold)
    report["algorithm_sha256"]=digest(Path(__file__).read_bytes())
    from pipeline import align
    report["alignment_sha256"]=digest(Path(align.__file__).read_bytes())
    blob=canonical(report)
    path=root/"benchmarks"/digest(blob)/"report.json"
    write_once(path,blob)
    print(path)

if __name__=="__main__":
    main()
