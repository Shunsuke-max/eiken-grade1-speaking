"""Human review and explicit, local-only Gold release for the conversation collection."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import re
from pipeline.__main__ import canonical,digest,normalize,private_workspace,read_json,write_once
from pipeline.evaluate import validate_candidate,validate_result,nonempty

def load_evaluation(path):
    evaluation=read_json(path)
    if evaluation.get("status")!="review_required" or not nonempty(evaluation.get("record_id")):
        raise ValueError("Invalid evaluation")
    validate_result(evaluation["result"])
    if evaluation.get("result_sha256")!=digest(canonical(evaluation["result"])):
        raise ValueError("Evaluation result hash mismatch")
    return evaluation

def review(evaluation, decision, reviewer, reason, rights, candidate=None):
    if decision not in ("approve","reject") or not nonempty(reviewer) or not nonempty(reason):
        raise ValueError("Explicit reviewer, decision and reason required")
    if decision=="approve":
        if rights not in ("original","permission_confirmed","public_domain"):
            raise ValueError("Publication rights must be explicitly confirmed")
        candidate=validate_candidate(candidate if candidate is not None else evaluation["result"]["candidate"])
    else:
        if candidate is not None: raise ValueError("Rejected records cannot have an edited candidate")
        rights="not_approved"
    return {"evaluation_sha256":digest(canonical(evaluation)), "record_id":evaluation["record_id"],
            "decision":decision,"reviewer":reviewer,"reason":reason,"rights":rights,
            "candidate":candidate,"candidate_sha256":digest(canonical(candidate)) if candidate is not None else None}

def validate_collection(collection):
    if collection.get("schemaVersion")!=1 or collection.get("collection")!="conversation":
        raise ValueError("Expected conversation schema v1")
    categories=collection["categories"]
    if not isinstance(categories,list) or any(not isinstance(c,dict) or not nonempty(c.get("id")) or not nonempty(c.get("label")) for c in categories):
        raise ValueError("Invalid categories")
    cats={c["id"] for c in categories}
    if len(cats)!=len(categories): raise ValueError("Duplicate categories")
    ids,phrases=set(),set()
    for r in collection["records"]:
        rid=r.get("id")
        if not isinstance(rid,str) or not re.fullmatch(r"c\d{3,}",rid) or rid in ids:
            raise ValueError("Invalid or duplicate expression ID")
        ids.add(rid)
        if not nonempty(r.get("phrase")) or not nonempty(r.get("meaning")) or not nonempty(r.get("usage")):
            raise ValueError("Missing expression text")
        key=normalize(r["phrase"])
        if key in phrases: raise ValueError("Duplicate expression")
        phrases.add(key)
        if r.get("category") not in cats or r.get("register") not in ("casual","neutral","polite"):
            raise ValueError("Invalid category/register")
        examples=r.get("examples")
        if not isinstance(examples,list) or not examples or any(not all(nonempty(e.get(k)) for k in ("en","ja","question")) for e in examples):
            raise ValueError("Invalid examples")
        p=r.get("practice")
        if not isinstance(p,dict) or not all(nonempty(p.get(k)) for k in ("cue","partner","answer")) or not any(e["en"]==p["answer"] and e["question"]==p["partner"] for e in examples):
            raise ValueError("Invalid practice example")
    group_ids=set()
    for g in collection.get("comparisonGroups",[]):
        if not nonempty(g.get("id")) or g["id"] in group_ids or not nonempty(g.get("label")) or not nonempty(g.get("intent")):
            raise ValueError("Invalid comparison group")
        group_ids.add(g["id"])
        members=g["members"]
        refs=[m["expressionId"] for m in members]
        if len(refs)<2 or len(refs)!=len(set(refs)) or not set(refs)<=ids or not all(nonempty(m.get("distinction")) for m in members):
            raise ValueError("Invalid comparison references")
    return collection

def release(base, pairs):
    # Base remains intact. IDs assigned after current maximum in deterministic
    # source-ID order. Subsequent releases must use the previous release as base.
    base=validate_collection(base)
    out=json.loads(canonical(base))
    records=out["records"]
    existing={normalize(r["phrase"]) for r in records}
    cats={c["id"] for c in out["categories"]}
    max_id=max((int(r["id"][1:]) for r in records),default=0)
    reviewed=set()
    audit=[]
    for evaluation,decision in sorted(pairs,key=lambda pair:pair[0]["record_id"]):
        if decision.get("evaluation_sha256")!=digest(canonical(evaluation)) or decision.get("record_id")!=evaluation["record_id"]:
            raise ValueError("Review does not match exact evaluation")
        validate_result(evaluation["result"])
        if evaluation.get("result_sha256")!=digest(canonical(evaluation["result"])):
            raise ValueError("Evaluation integrity failure")
        if not nonempty(decision.get("reviewer")) or not nonempty(decision.get("reason")):
            raise ValueError("Missing review metadata")
        source_id=decision["record_id"]
        if source_id in reviewed: raise ValueError("Multiple review decisions for same record")
        reviewed.add(source_id)
        if decision.get("decision")=="reject": continue
        if decision.get("decision")!="approve" or decision.get("rights") not in ("original","permission_confirmed","public_domain"):
            raise ValueError("Unapproved publication")
        c=validate_candidate(decision["candidate"])
        if decision.get("candidate_sha256")!=digest(canonical(c)):
            raise ValueError("Approved candidate modified")
        key=normalize(c["phrase"])
        if key in existing: raise ValueError("Duplicate expression: resolve before release")
        if c["category"] not in cats: raise ValueError("Category absent from base")
        existing.add(key)
        max_id+=1
        e=c["examples"][0]
        rid=f"c{max_id:03d}"
        records.append({"id":rid,**c,"practice":{"cue":c["meaning"],"partner":e["question"],"answer":e["en"]}})
        audit.append({"expression_id":rid,"record_id":source_id,"review_sha256":digest(canonical(decision)),
                      "evaluation_sha256":decision["evaluation_sha256"],"candidate_sha256":decision["candidate_sha256"]})
    if not audit: raise ValueError("No approved candidates")
    validate_collection(out)
    return out,audit

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True)
    sub=p.add_subparsers(dest="command",required=True)
    r=sub.add_parser("review")
    r.add_argument("--evaluation",required=True)
    r.add_argument("--decision",choices=["approve","reject"],required=True)
    r.add_argument("--reviewer",required=True)
    r.add_argument("--reason",required=True)
    r.add_argument("--rights",choices=["original","permission_confirmed","public_domain","not_approved"],default="not_approved")
    r.add_argument("--edited-candidate",help="Optional manually edited candidate JSON")
    g=sub.add_parser("release")
    g.add_argument("--base",required=True,help="Current published conversation.json or previous release")
    g.add_argument("--pair",nargs=2,action="append",required=True,metavar=("EVALUATION","REVIEW"))
    a=p.parse_args()
    root=private_workspace(a.workspace)
    if a.command=="review":
        decision=review(load_evaluation(a.evaluation),a.decision,a.reviewer,a.reason,a.rights,read_json(a.edited_candidate) if a.edited_candidate else None)
        blob=canonical(decision)
        path=root/"reviews"/digest(blob)/"review.json"
        write_once(path,blob)
        print(path)
    else:
        base=read_json(a.base)
        pairs=[(load_evaluation(e),read_json(r)) for e,r in a.pair]
        collection,audit=release(base,pairs)
        public=canonical(collection)
        manifest={"base_sha256":digest(canonical(base)), "public_sha256":digest(public),
                  "release_code_sha256":digest(Path(__file__).read_bytes()),
                  "added":len(audit),"audit":audit}
        blob=canonical(manifest)
        directory=root/"gold"/digest(blob)
        write_once(directory/"conversation.json",public)
        write_once(directory/"private_manifest.json",blob)
        print(directory/"conversation.json")
        print("Local release only. Inspect diff and submit a separate PR for conversation.json; never copy private_manifest.json.")

if __name__=="__main__":
    main()
