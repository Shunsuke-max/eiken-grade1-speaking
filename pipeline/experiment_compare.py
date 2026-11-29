"""Paired source-level comparisons for imported model outputs."""
from __future__ import annotations
from pipeline.__main__ import canonical,digest
from pipeline.evaluate import CHECKS
from pipeline.quality_benchmark import quality_report
from pipeline.benchmark import benchmark
from pipeline.provider_import import load_batch,put
from dashboard.catalog import scan,safe_bytes,workspace,HASH

def compare(root,batch_id,labels,groups):
    root=workspace(root)
    batch=load_batch(root,batch_id)
    records={r["record_id"]:r["source_sha256"] for r in batch["records"]}
    if not isinstance(labels,dict) or set(labels)!={"batch_id","split","fully_labeled","records"} or labels["batch_id"]!=batch_id or labels["fully_labeled"] is not True or labels["split"] not in ("validation","test"):
        raise ValueError("Labels must match batch and be fully labeled")
    truth={}
    for row in labels["records"]:
        if set(row)!={"record_id","source_sha256","checks"} or row["record_id"] in truth or records.get(row["record_id"])!=row["source_sha256"]:
            raise ValueError("Label identity mismatch")
        if set(row["checks"])!=set(CHECKS) or any(v not in ("pass","fail","unknown") for v in row["checks"].values()):
            raise ValueError("Invalid human labels")
        truth[row["record_id"]]=row["checks"]
    if set(truth)!=set(records): raise ValueError("Incomplete labels")
    c=scan(root)
    available=c.artifacts["evaluations"]
    if not isinstance(groups,dict) or not groups: raise ValueError("Select comparison groups")
    results=[]
    for name,ids in sorted(groups.items()):
        if not isinstance(name,str) or not name.strip() or not isinstance(ids,list) or len(ids)!=len(set(ids)):
            raise ValueError("Invalid group")
        chosen=[available[i] for i in ids]
        sources={}
        identities=set()
        for e in chosen:
            m=e["metadata"]; rid=e["record_id"]
            if m.get("batch_id")!=batch_id or records.get(rid)!=m.get("source_sha256") or rid in sources:
                raise ValueError("Evaluation group does not match unique batch records")
            identities.add((m.get("provider"),m.get("model_label"),m.get("response_sha256"),m.get("spec_sha256"),m.get("mode"),m.get("response_id")))
            sources[rid]=e
        if set(sources)!=set(records) or len(identities)!=1: raise ValueError("Mixed or incomplete evaluation group")
        provider,model,response_hash,spec_hash,mode,response_id=identities.pop()
        adapted={"fully_labeled":True,"split":labels["split"],"records":[
            {"evaluation_sha256":digest(canonical(sources[rid])),"checks":truth[rid]} for rid in sorted(truth)]}
        report=quality_report(chosen,adapted)
        errors=[]
        for rid,e in sorted(sources.items()):
            for check in CHECKS:
                expected,pred=truth[rid][check],e["result"]["checks"][check]
                if expected!="unknown" and expected!=pred:
                    errors.append({"record_id":rid,"check":check,"expected":expected,"predicted":pred})
        results.append({"name":name,"provider":provider,"model":model,"identity_verified":False,
                        "response_sha256":response_hash,"spec_sha256":spec_hash,"mode":mode,"response_id":response_id,
                        "evaluation_ids":sorted(ids),"checks":report["checks"],"errors":errors})
    return {"batch_id":batch_id,"labels_sha256":digest(canonical(labels)),"split":labels["split"],
            "record_count":len(records),"groups":results}

def save_comparison(root,batch_id,labels,groups):
    root=workspace(root)
    result=compare(root,batch_id,labels,groups)
    from pathlib import Path
    from pipeline import quality_benchmark, benchmark
    result["code_sha256"]={p.name:digest(p.read_bytes()) for p in (Path(__file__),Path(quality_benchmark.__file__),Path(benchmark.__file__))}
    blob=canonical(result)
    key=digest(blob)
    put(root,"experiments",key,"labels.json",canonical(labels))
    return put(root,"experiments",key,"comparison.json",blob)

def label_template(batch):
    return {"batch_id":batch["batch_id"],"split":"validation","fully_labeled":False,
            "records":[{"record_id":r["record_id"],"source_sha256":r["source_sha256"],
                        "checks":dict.fromkeys(CHECKS,"unknown")} for r in batch["records"]]}

def group_imports(c,batch_id):
    groups={}
    for key,e in c.artifacts["evaluations"].items():
        m=e["metadata"]
        if m.get("batch_id")==batch_id and m.get("mode") in ("manual_import","siwc_direct"):
            label=(m["provider"]+(" (direct)" if m["mode"]=="siwc_direct" else ""),m["model_label"],digest(canonical([m["response_sha256"],m.get("response_id")])))
            groups.setdefault(label,[]).append(key)
    return groups
