"""Durable local job queue. SQLite stores metadata, never source text or credentials."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import re
import sqlite3
import uuid

from dashboard.catalog import workspace, HASH, safe_bytes, read_artifact
from pipeline.__main__ import canonical, digest

STAGES=("clean","align","embed","evaluate")
TERMINAL=("succeeded","failed","interrupted")
SCHEMA="""
CREATE TABLE IF NOT EXISTS jobs (
 id TEXT PRIMARY KEY, stage TEXT NOT NULL CHECK(stage IN ('clean','align','embed','evaluate')),
 params TEXT NOT NULL, fingerprint TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('queued','running','succeeded','failed','interrupted')),
 created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT,
 retry_of TEXT REFERENCES jobs(id), exit_code INTEGER, error TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_job ON jobs(fingerprint)
 WHERE state IN ('queued','running');
CREATE TABLE IF NOT EXISTS events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id),
 at TEXT NOT NULL, message TEXT NOT NULL
);
"""

def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")

def validate(stage, params):
    if stage not in STAGES or not isinstance(params,dict):
        raise ValueError("Unsupported job")
    required={"clean":{"snapshot_id"}, "align":{"score_id","threshold"},
              "embed":{"snapshot_id","threshold"}, "evaluate":{"run_id","offset","limit"}}[stage]
    if set(params)!=required:
        raise ValueError("Invalid job parameters")
    for key,value in params.items():
        if key.endswith("_id") and (not isinstance(value,str) or not HASH.fullmatch(value)):
            raise ValueError("Invalid artifact ID")
    if "threshold" in params and (type(params["threshold"]) not in (int,float) or not 0<=params["threshold"]<=1):
        raise ValueError("Invalid threshold")
    if stage=="evaluate" and (type(params["offset"]) is not int or params["offset"]<0 or
                              type(params["limit"]) is not int or not 1<=params["limit"]<=100):
        raise ValueError("Invalid evaluation range")
    return params

def input_artifact(root,stage,params):
    validate(stage,params)
    if stage in ("clean","embed"):
        layer,key,name="bronze",params["snapshot_id"],"snapshot.json"
    elif stage=="align":
        layer,key,name="embedding",params["score_id"],"scores.json"
    else:
        layer,key,name="silver",params["run_id"],"run_manifest.json"
    folder=root/layer/key
    # Check exact input again before execution, not just when selected in UI.
    read_artifact(root,layer,folder,name)
    return folder/("normalized.jsonl" if stage=="evaluate" else name)

class Store:
    def __init__(self,root):
        self.root=workspace(root)
        directory=self.root/"operations"
        directory.mkdir(mode=0o700,exist_ok=True)
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError("Invalid operations directory")
        self.path=directory/"jobs.sqlite3"
        if self.path.is_symlink() or (self.path.exists() and not self.path.is_file()):
            raise ValueError("Invalid job database")
        with self.connect() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def connect(self):
        db=sqlite3.connect(self.path,timeout=10)
        db.row_factory=sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA busy_timeout=10000")
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def event(db,job,message):
        db.execute("INSERT INTO events(job_id,at,message) VALUES (?,?,?)",(job,now(),message))

    def enqueue(self,stage,params,retry_of=None):
        validate(stage,params)
        input_artifact(self.root,stage,params)
        encoded=canonical(params).decode()
        fingerprint=digest(canonical({"stage":stage,"params":params}))
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if retry_of is not None:
                prior=db.execute("SELECT * FROM jobs WHERE id=?",(retry_of,)).fetchone()
                if prior is None or prior["state"] not in ("failed","interrupted") or prior["fingerprint"]!=fingerprint:
                    raise ValueError("Only identical failed/interrupted jobs may be retried")
            active=db.execute("SELECT id FROM jobs WHERE fingerprint=? AND state IN ('queued','running')",(fingerprint,)).fetchone()
            if active:
                return active["id"]
            job=uuid.uuid4().hex
            db.execute("INSERT INTO jobs(id,stage,params,fingerprint,state,created_at,retry_of) VALUES (?,?,?,?,?,?,?)",
                       (job,stage,encoded,fingerprint,"queued",now(),retry_of))
            self.event(db,job,"Queued")
            return job

    def claim(self):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row=db.execute("SELECT * FROM jobs WHERE state='queued' ORDER BY created_at,id LIMIT 1").fetchone()
            if row is None: return None
            db.execute("UPDATE jobs SET state='running',started_at=? WHERE id=?",(now(),row["id"]))
            self.event(db,row["id"],"Worker claimed job")
            return {**dict(row),"state":"running","params":json.loads(row["params"])}

    def finish(self,job,state,exit_code=None,error=None):
        if state not in TERMINAL: raise ValueError("Invalid terminal state")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            changed=db.execute("UPDATE jobs SET state=?,finished_at=?,exit_code=?,error=? WHERE id=? AND state='running'",
                               (state,now(),exit_code,error,job)).rowcount
            if changed!=1: raise ValueError("Job is not running")
            self.event(db,job,{"succeeded":"Command completed","failed":"Command failed","interrupted":"Execution interrupted"}[state])

    def recover(self):
        # Call only while holding the exclusive worker lock.
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            ids=[r[0] for r in db.execute("SELECT id FROM jobs WHERE state='running'")]
            for job in ids:
                db.execute("UPDATE jobs SET state='interrupted',finished_at=?,error='worker_lost' WHERE id=?",(now(),job))
                self.event(db,job,"Previous worker stopped before recording completion")
            return len(ids)

    def list(self,limit=200):
        with self.connect() as db:
            return [{**dict(r),"params":json.loads(r["params"])} for r in db.execute(
                "SELECT * FROM jobs ORDER BY created_at DESC,id DESC LIMIT ?",(limit,))]

    def events(self,job):
        with self.connect() as db:
            return [dict(r) for r in db.execute("SELECT at,message FROM events WHERE job_id=? ORDER BY seq",(job,))]

    def retry(self,job):
        with self.connect() as db:
            r=db.execute("SELECT * FROM jobs WHERE id=?",(job,)).fetchone()
        if r is None: raise ValueError("Unknown job")
        return self.enqueue(r["stage"],json.loads(r["params"]),retry_of=job)
