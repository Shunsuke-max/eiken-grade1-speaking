"""Measure local LLM issue detection against human-labeled evaluation artifacts."""
from __future__ import annotations
import argparse
from pathlib import Path
from pipeline.__main__ import canonical,digest,private_workspace,read_json,write_once
from pipeline.evaluate import CHECKS,validate_result
from pipeline.benchmark import metrics

def quality_report(evaluations, labels):
    if labels.get("fully_labeled") is not True or labels.get("split") not in ("validation","test"):
        raise ValueError("A fully labeled validation/test set is required")
    expected=labels["records"]
    if not expected or not isinstance(expected,list):
        raise ValueError("No labels")
    lookup={}
    for ev in evaluations:
        key=digest(canonical(ev))
        if key in lookup: raise ValueError("Duplicate evaluation")
        validate_result(ev["result"])
        if ev.get("result_sha256")!=digest(canonical(ev["result"])):
            raise ValueError("Evaluation integrity failure")
        lookup[key]=ev
    label_keys=[r["evaluation_sha256"] for r in expected]
    if len(set(label_keys))!=len(label_keys) or set(label_keys)!=set(lookup):
        raise ValueError("Labels and evaluation artifacts must match exactly")
    result={}
    for check in CHECKS:
        predicted_fail,truth_fail=[],[]
        known=covered=correct=0
        for r in expected:
            key=r["evaluation_sha256"]
            if set(r["checks"])!=set(CHECKS) or any(v not in ("pass","fail","unknown") for v in r["checks"].values()):
                raise ValueError("Invalid human labels")
            truth=r["checks"][check]
            pred=lookup[key]["result"]["checks"][check]
            if truth=="unknown": continue
            known+=1
            if truth=="fail": truth_fail.append(key)
            if pred=="fail": predicted_fail.append(key)
            if pred!="unknown":
                covered+=1
                correct+=int(pred==truth)
        result[check]={**metrics(predicted_fail,truth_fail),"human_labeled":known,
                       "model_decided":covered,"coverage":covered/known if known else None,
                       "accuracy_when_decided":correct/covered if covered else None}
    return {"split":labels["split"],"labels_sha256":digest(canonical(labels)),
            "evaluations":len(evaluations),"checks":result}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True)
    p.add_argument("--labels",required=True)
    p.add_argument("--evaluation",action="append",required=True)
    a=p.parse_args()
    root=private_workspace(a.workspace)
    report=quality_report([read_json(p) for p in a.evaluation],read_json(a.labels))
    report["algorithm_sha256"]=digest(Path(__file__).read_bytes())
    from pipeline import benchmark
    report["metrics_code_sha256"]=digest(Path(benchmark.__file__).read_bytes())
    blob=canonical(report)
    path=root/"benchmarks"/digest(blob)/"quality_report.json"
    write_once(path,blob)
    print(path)

if __name__=="__main__":
    main()
