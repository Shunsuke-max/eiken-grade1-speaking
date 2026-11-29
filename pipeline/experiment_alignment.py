"""Reproducible threshold sweeps across frozen score matrices."""
from pathlib import Path
from dashboard.catalog import workspace,safe_bytes,HASH
from pipeline.provider_import import put,json_obj
from pipeline.__main__ import canonical,digest
from pipeline import benchmark,align

def sweep(root,score_ids,labels,thresholds):
    root=workspace(root)
    if not isinstance(score_ids,list) or not score_ids or len(score_ids)!=len(set(score_ids)) or len(score_ids)>10:
        raise ValueError("Select 1–10 distinct matrices")
    if labels.get("split") not in ("validation","test"): raise ValueError("Explicit validation/test split required")
    if not thresholds or len(thresholds)>50 or any(type(t) not in (int,float) or not 0<=t<=1 for t in thresholds):
        raise ValueError("Invalid thresholds")
    reports=[]
    for sid in sorted(score_ids):
        if not isinstance(sid,str) or not HASH.fullmatch(sid): raise ValueError("Invalid score ID")
        scores=json_obj(safe_bytes(root,root/"embedding"/sid/"scores.json"))
        if digest(canonical(scores))!=sid: raise ValueError("Score integrity failure")
        report=benchmark.benchmark(scores,labels,thresholds)
        reports.append({"score_id":sid,"model":scores.get("metadata",{}),"results":report["results"]})
    result={"labels_sha256":digest(canonical(labels)),"split":labels["split"],
            "snapshot_id":labels["snapshot_id"],"sheet":labels["sheet"],"thresholds":sorted(set(thresholds)),
            "reports":reports,"code_sha256":{p.name:digest(p.read_bytes()) for p in
                (Path(__file__),Path(benchmark.__file__),Path(align.__file__))}}
    blob=canonical(result);key=digest(blob)
    put(root,"alignment_experiments",key,"labels.json",canonical(labels))
    return put(root,"alignment_experiments",key,"report.json",blob)
