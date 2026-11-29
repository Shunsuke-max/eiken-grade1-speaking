"""Run a single permission-gated RSS collection and mining cycle.

Use launchd/cron for scheduling. No automatic external AI submission,
human approval, promotion or publication.
"""
import argparse
from datetime import datetime,timezone
from pathlib import Path
from pipeline.mining import collect,save_mining
from pipeline.provider_import import json_obj,put
from pipeline.__main__ import canonical,digest
from dashboard.catalog import workspace

def cycle(root,sources,confirmed=False,fetcher=None):
    if confirmed is not True: raise ValueError("Explicit collection consent required")
    root=workspace(root)
    report=collect(root,sources) if fetcher is None else collect(root,sources,fetcher)
    mining=save_mining(root)
    result={"at":datetime.now(timezone.utc).isoformat(),"sources":report,"mining_id":mining.parent.name}
    blob=canonical(result)
    path=put(root,"collection_runs",digest(blob),"report.json",blob)
    return path,result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True);p.add_argument("--sources",required=True)
    p.add_argument("--confirm-network",action="store_true")
    a=p.parse_args()
    if not a.confirm_network: p.error("Confirm approved RSS collection")
    path,result=cycle(a.workspace,json_obj(Path(a.sources).read_bytes())["sources"],True)
    print(path)
    return int(any(x["state"]=="failed" for x in result["sources"]))

if __name__=="__main__": raise SystemExit(main())
