"""Create a clearly synthetic demo workspace without model downloads or credentials."""
from pathlib import Path
import argparse
import json

from pipeline.__main__ import save_snapshot,build,canonical,digest,write_once
from pipeline.embed import make_scores
from pipeline.align import proposals
from pipeline.evaluate import evaluate
from pipeline.benchmark import benchmark
from pipeline.quality_benchmark import quality_report
from pipeline.release import review,release
from dashboard.catalog import workspace

def hashed(root,layer,name,data):
    blob=canonical(data)
    dest=root/layer/digest(blob)/name
    write_once(dest,blob)
    return dest

def generate(root, pending_review=False):
    root=Path(root)
    payload={"source":"synthetic","sheets":[
        {"name":"語彙","start_row":1,"rows":[["enviroment"],["environment"],["environment"]]},
        {"name":"暗唱例文","start_row":1,"rows":[["英語","日本語"],
            ["I'm ready.","お先にどうぞ。"],["Let's start.","準備できました。"],["","始めましょう。"]]},
        {"name":"スラング","start_row":1,"rows":[["no worries","気にしないで。"]]}]}
    sid,path=save_snapshot(payload,root)
    dictionary=root/"demo-dictionary.txt"
    write_once(dictionary,b"environment\n")
    run,_=build(path,root,dictionary)
    table={"I'm ready.":[1,0,0],"Let's start.":[0,1,0],"お先にどうぞ。":[0,0,1],"準備できました。":[1,0,0],"始めましょう。":[0,1,0]}
    scores=make_scores(payload,"暗唱例文",lambda texts,batch:[table[t] for t in texts],{"model":"synthetic vectors, not actual inference"})
    hashed(root,"embedding","scores.json",scores)
    matches=proposals(scores)
    matches.update(snapshot_id=sid,sheet="暗唱例文")
    hashed(root,"alignment","proposals.json",matches)
    labels={"snapshot_id":sid,"sheet":"暗唱例文","fully_labeled":True,"split":"test",
            "english_rows":[2,3],"japanese_rows":[2,3,4],"pairs":[[2,3],[3,4]]}
    hashed(root,"benchmarks","report.json",benchmark(scores,labels,[0.5,0.65,0.8]))
    records=[json.loads(s) for s in (run/"normalized.jsonl").read_text().splitlines()]
    record=next(r for r in records if r["en"]=="I'm ready.")
    result={"checks":{"grammar":"pass","naturalness":"pass","translation":"fail","register":"unknown","dialogue":"unknown"},
        "issues":["合成例：英文と和訳が対応していません。"],"candidate":{
            "phrase":"I'm ready.","meaning":"準備ができています。","category":"experience","register":"neutral",
            "usage":"準備が整ったことを伝える。",
            "examples":[{"question":"Can we begin?","en":"I'm ready.","ja":"準備できています。"},
                        {"question":"Are you packed?","en":"Yes, I'm ready to go.","ja":"はい、出発の準備ができています。"}]}}
    ev_path=evaluate(record,root,"synthetic:demo","demo-digest","demo-version",
        lambda *_:{"done":True,"done_reason":"stop","message":{"content":json.dumps(result)}})
    ev=json.loads(ev_path.read_text())
    gold_labels={"fully_labeled":True,"split":"test","records":[{"evaluation_sha256":digest(canonical(ev)),"checks":result["checks"]}]}
    hashed(root,"benchmarks","quality_report.json",quality_report([ev],gold_labels))
    if pending_review:
        return run.name
    decision=review(ev,"approve","synthetic-reviewer","合成デモの承認例","original")
    hashed(root,"reviews","review.json",decision)
    base={"schemaVersion":1,"collection":"conversation","categories":[{"id":"experience","label":"経験"}],"records":[],"comparisonGroups":[]}
    collection,audit=release(base,[(ev,decision)])
    public=canonical(collection)
    manifest={"base_sha256":digest(canonical(base)),"public_sha256":digest(public),"added":len(audit),"audit":audit}
    blob=canonical(manifest)
    dest=root/"gold"/digest(blob)
    write_once(dest/"conversation.json",public)
    write_once(dest/"private_manifest.json",blob)
    return run.name

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True,help="New or existing empty directory outside repo")
    p.add_argument("--pending-review",action="store_true",help="Leave a synthetic candidate for interactive review; omit Gold")
    a=p.parse_args()
    root=workspace(a.workspace)
    if any(root.iterdir()):
        p.error("Demo requires an empty dedicated workspace")
    generate(root,pending_review=a.pending_review)
    print("Synthetic demo artifacts generated. No real data or model inference.")

if __name__=="__main__":
    main()
