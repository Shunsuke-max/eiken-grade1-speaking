"""Local utterance-level experiment. Official test is accessed only with explicit --final-test."""
import argparse, hashlib, json, math
from pathlib import Path
import numpy as np
from scipy.stats import pearsonr, spearmanr
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import Ridge
from sklearn.ensemble import HistGradientBoostingRegressor

TARGETS=("accuracy","completeness","fluency","prosodic","total")
BASE=["agreement"]
GOP=BASE+["substitutionRate","deletionRate","insertionRate","marginMean","marginP10","marginNegativeFraction","targetLogProbMean","alignmentLogProbPerFrame"]
ALL=GOP+["referencePhonesPerSecond","observedPhonesPerSecond","quietFraction","quietIntervalsPerSecond","energyActiveFraction","voicedFrameFraction","pitchRangeSemitones","pitchChangeMean"]
REPO=Path(__file__).resolve().parents[1]
def outside(p):
    p=Path(p).resolve()
    if p==REPO or REPO in p.parents: raise ValueError("Keep experiment outputs and inputs outside repo")
    return p
def read_rows(p,split):
    p=outside(p)
    rows=[json.loads(l) for l in p.read_text().splitlines() if l.strip()]
    manifest=json.loads(Path(str(p)+".manifest.json").read_text())
    if manifest["split"]!=split or len(rows)!=manifest["expected"] or len({r["id"] for r in rows})!=len(rows): raise ValueError("Incomplete or duplicate extraction")
    if manifest["successful"]!=sum(r["status"]=="ok" for r in rows): raise ValueError("manifest count mismatch")
    for r in rows:
        if r["split"]!=split or r["schemaVersion"]!=1 or r["status"] not in ("ok","abstain"): raise ValueError("row contract mismatch")
        if not r["speaker"] or any(not isinstance(r["labels"][k],(int,float)) or not math.isfinite(r["labels"][k]) or not 0<=r["labels"][k]<=10 for k in TARGETS): raise ValueError("invalid label")
    return rows,manifest
def groups(rows):
    speakers=sorted({r["speaker"] for r in rows},key=lambda s:hashlib.sha256(("speech762-val-v1:"+s).encode()).hexdigest())
    if len(speakers)<5: raise ValueError("Need at least five speakers")
    val=set(speakers[:max(1,round(.2*len(speakers)))])
    return [r for r in rows if r["speaker"] not in val],[r for r in rows if r["speaker"] in val]
def matrix(rows,keys):
    return np.array([[np.nan if r["features"].get(k) is None else r["features"][k] for k in keys] for r in rows],dtype=float)
def target(rows,k):
    return np.array([r["labels"][k] for r in rows],dtype=float)
def metrics(y,p):
    def corr(fn):
        if len(y)<3 or np.ptp(y)==0 or np.ptp(p)==0:return None
        value=float(fn(y,p).statistic)
        return value if math.isfinite(value) else None
    return {"n":len(y),"pearson":corr(pearsonr),"spearman":corr(spearmanr),"mae":float(np.mean(abs(y-p))),"rmse":float(np.sqrt(np.mean((y-p)**2)))}
def coverage(rows):
    ok=[r for r in rows if r["status"]=="ok" and isinstance(r.get("features",{}).get("agreement"),(int,float))]
    return ok,{"attempted":len(rows),"eligible":len(ok),"coverage":len(ok)/len(rows) if rows else None,"speakers":len({r["speaker"] for r in rows}),"missingFeatures":{k:sum(r["features"].get(k) is None for r in ok) for k in ALL}}
def run(training,evaluation):
    train,train_cov=coverage(training);ev,ev_cov=coverage(evaluation)
    if len(train)<5 or len(ev)<3:raise ValueError("Too few successful examples")
    result={}
    for k in TARGETS:
        y=target(train,k);truth=target(ev,k)
        result[k]={"mean":metrics(truth,np.full(len(ev),y.mean())),"raw_agreement":metrics(truth,matrix(ev,BASE)[:,0]*10)}
        for name,keys in [("ridge_baseline",BASE),("ridge_gop",GOP),("ridge_all",ALL),("histgb_all",ALL)]:
            x=matrix(train,keys);z=matrix(ev,keys)
            model=HistGradientBoostingRegressor(max_iter=100,max_leaf_nodes=15,l2_regularization=1,random_state=762) if name=="histgb_all" else make_pipeline(SimpleImputer(strategy="median",add_indicator=True,keep_empty_features=True),StandardScaler(),Ridge(alpha=10))
            model.fit(x,y);prediction=np.clip(model.predict(z),0,10)
            result[k][name]=metrics(truth,prediction)
    return {"training":train_cov,"evaluation":ev_cov,"metrics":result}
def main():
    p=argparse.ArgumentParser();p.add_argument("--train",required=True);p.add_argument("--output",required=True);p.add_argument("--final-test");a=p.parse_args()
    train,m=read_rows(a.train,"train")
    tr,val=groups(train)
    report={"schemaVersion":1,"mode":"validation","featureVersion":m["featureVersion"],"validation":run(tr,val)}
    if a.final_test:
        test,t=read_rows(a.final_test,"test")
        if any(m[k]!=t[k] for k in ("modelSha256","labelsSha256","backend","featureVersion")):raise ValueError("Provenance mismatch")
        if m["limit"]!=0 or t["limit"]!=0 or len(train)!=2500 or len(test)!=2500:raise ValueError("Final benchmark requires complete official partitions")
        if {r["speaker"] for r in train}&{r["speaker"] for r in test} or {r["id"] for r in train}&{r["id"] for r in test}:raise ValueError("Train/test overlap")
        report["mode"]="final_test_fixed_models";report["test"]=run(train,test)
    with outside(a.output).open("x") as f:json.dump(report,f,indent=2,allow_nan=False)
if __name__=="__main__":main()
