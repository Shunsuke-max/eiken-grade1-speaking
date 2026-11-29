"""Single local worker. No arbitrary commands, shell, approval or publishing."""
from __future__ import annotations
import argparse
import fcntl
import os
from pathlib import Path
import re
import subprocess
import sys
import time

from dashboard.catalog import REPO
from dashboard.jobs import Store,input_artifact

def command(root,stage,params,env):
    source=input_artifact(root,stage,params)
    base=[sys.executable,"-u","-m"]
    common=["--workspace",str(root)]
    if stage=="clean":
        args=base+["pipeline"]+common+["run","--snapshot",str(source)]
        dictionary=root/"inputs"/"words.txt"
        if dictionary.exists() or dictionary.is_symlink():
            from dashboard.catalog import safe_bytes
            safe_bytes(root,dictionary)
            args+=["--dictionary",str(dictionary)]
        return args
    if stage=="align":
        return base+["pipeline.align"]+common+["--scores",str(source),"--threshold",str(params["threshold"])]
    if stage=="embed":
        model=env.get("EXPRESSION_LAB_MODEL_DIR")
        if not model: raise ValueError("Missing local embedding model configuration")
        path=Path(model).expanduser().resolve(strict=True)
        if not path.is_dir() or path==REPO or REPO in path.parents:
            raise ValueError("Model directory must be outside repository")
        return base+["pipeline.embed"]+common+["--snapshot",str(source),"--model-dir",str(path),"--threshold",str(params["threshold"])]
    if stage=="evaluate":
        model=env.get("EXPRESSION_LAB_OLLAMA_MODEL","")
        if env.get("OLLAMA_NO_CLOUD")!="1" or not re.fullmatch(r"[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)",model) or "cloud" in model.casefold():
            raise ValueError("Configure local-only Ollama and exact model name:tag")
        return base+["pipeline.evaluate"]+common+["--records",str(source),"--model",model,
                                 "--offset",str(params["offset"]),"--limit",str(params["limit"])]
    raise ValueError("Unsupported stage")

def run_job(store,job,lock_fd,env=None):
    env=dict(os.environ if env is None else env)
    # Do not propagate Sheets or commercial API credentials into worker subprocesses.
    for key in list(env):
        if key in ("GOOGLE_SHEETS_ACCESS_TOKEN","OPENAI_API_KEY","ANTHROPIC_API_KEY","GEMINI_API_KEY"):
            env.pop(key)
    child=None
    try:
        args=command(store.root,job["stage"],job["params"],env)
        with store.connect() as db:
            store.event(db,job["id"],"Input integrity checked; starting fixed pipeline command")
        # Child retains worker lock if its parent is killed, preventing concurrent recovery.
        child=subprocess.Popen(args,cwd=REPO,env=env,stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                               pass_fds=(lock_fd,),start_new_session=True)
        completed=0
        for raw in child.stdout:
            # Pipeline CLIs print artifact paths. Only record validated path shape, not text.
            try:
                path=Path(raw.decode("utf-8").strip())
                if path.is_absolute() and path.is_relative_to(store.root) and path.exists():
                    rel=path.relative_to(store.root)
                    if len(rel.parts) in (2,3) and rel.parts[0] in ("silver","alignment","embedding","evaluations") and re.fullmatch(r"[0-9a-f]{64}",rel.parts[1]):
                        completed+=1
                        with store.connect() as db:
                            store.event(db,job["id"],f"Artifact output observed ({completed})")
            except (UnicodeError,ValueError,OSError):
                continue
        code=child.wait()
        store.finish(job["id"],"succeeded" if code==0 else "failed",code,None if code==0 else "nonzero_exit")
    except (KeyboardInterrupt,SystemExit):
        if child is not None and child.poll() is None:
            child.terminate()
            try: child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        store.finish(job["id"],"interrupted",error="worker_stopped")
        raise
    except Exception as exc:
        if child is not None and child.poll() is None:
            child.kill()
            child.wait()
        store.finish(job["id"],"failed",error=type(exc).__name__)
    finally:
        if child is not None and child.stdout is not None: child.stdout.close()

def worker(store,once=False,poll=2):
    path=store.path.parent/"worker.lock"
    fd=os.open(path,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        try: fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError: raise RuntimeError("Another worker holds this workspace lock")
        store.recover()
        while True:
            job=store.claim()
            if job: run_job(store,job,fd)
            if once: return
            if not job: time.sleep(poll)
    finally:
        # Do not explicitly unlock: an orphan child may still hold the same open description.
        os.close(fd)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True)
    p.add_argument("--once",action="store_true",help="Process at most one job and exit")
    a=p.parse_args()
    try: worker(Store(a.workspace),once=a.once)
    except KeyboardInterrupt: return 130
    except (ValueError,OSError,RuntimeError):
        print("Worker could not start; check workspace or existing worker.",file=sys.stderr)
        return 1
    return 0

if __name__=="__main__":
    raise SystemExit(main())
