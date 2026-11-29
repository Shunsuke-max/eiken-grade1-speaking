"""Hash-bound human review service for the local dashboard.

Review JSON remains the canonical artifact accepted by pipeline.release.
The lock serializes dashboard writers; do not run the legacy CLI review writer
concurrently with this service.
"""
from __future__ import annotations

from datetime import datetime, timezone
import fcntl
import os
from pathlib import Path
import tempfile

from dashboard.catalog import HASH, scan, workspace
from pipeline.__main__ import canonical, digest
from pipeline.release import review

class ReviewConflict(ValueError):
    pass

def _hash(value):
    if not isinstance(value,str) or not HASH.fullmatch(value):
        raise ValueError("Invalid artifact ID")

def _write(root,decision):
    blob=canonical(decision)
    key=digest(blob)
    parent=root/"reviews"
    parent.mkdir(mode=0o700,exist_ok=True)
    if parent.is_symlink() or not parent.is_dir():
        raise ValueError("Invalid reviews directory")
    directory=parent/key
    directory.mkdir(mode=0o700,exist_ok=True)
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Invalid review directory")
    dest=directory/"review.json"
    # Publish a complete file without replacing an existing decision.
    fd,name=tempfile.mkstemp(prefix=".review-",dir=directory)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(blob)
            f.flush()
            os.fsync(f.fileno())
        try:
            os.link(name,dest)
        except FileExistsError:
            if dest.is_symlink() or not dest.is_file() or dest.read_bytes()!=blob:
                raise ReviewConflict("Existing decision differs")
    finally:
        Path(name).unlink(missing_ok=True)
    return key

def submit(root,run_id,evaluation_id,expected_hash,decision,reviewer,reason,rights,
           candidate=None,confirmed=False):
    """Validate fresh input and write one immutable decision; never publish."""
    for value in (run_id,evaluation_id,expected_hash): _hash(value)
    if confirmed is not True:
        raise ValueError("Explicit human confirmation required")
    if not isinstance(reviewer,str) or not reviewer.strip() or len(reviewer)>120:
        raise ValueError("Reviewer ID required (up to 120 characters)")
    if not isinstance(reason,str) or not reason.strip() or len(reason)>4000:
        raise ValueError("Review reason required (up to 4000 characters)")
    root=workspace(root)
    parent=root/"operations"
    parent.mkdir(mode=0o700,exist_ok=True)
    if parent.is_symlink() or not parent.is_dir():
        raise ValueError("Invalid operations directory")
    fd=os.open(parent/"review.lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        c=scan(root)
        if any(x["layer"] in ("reviews","evaluations") for x in c.errors):
            raise ReviewConflict("Review/evaluation artifacts contain errors; inspect before writing")
        if run_id not in c.artifacts["silver"]:
            raise ReviewConflict("Silver input unavailable or changed")
        q=next((q for q in c.review_queue(run_id) if q["id"]==evaluation_id),None)
        if q is None or digest(canonical(q["evaluation"]))!=expected_hash:
            raise ReviewConflict("Evaluation changed or does not match Silver input")
        ev=q["evaluation"]
        if decision=="reject" and rights!="not_approved":
            raise ValueError("Rejection cannot confirm publication rights")
        result=review(ev,decision,reviewer.strip(),reason.strip(),rights,candidate)
        existing=q["reviews"]
        if existing:
            # A duplicate submission is idempotent; a changed decision is never overwritten.
            if len(existing)==1 and all(existing[0].get(k)==v for k,v in result.items()):
                return digest(canonical(existing[0]))
            raise ReviewConflict("Evaluation already has a decision")
        if decision=="approve" and any(r["record_id"]==ev["record_id"] and r["decision"]=="approve"
                                       for r in c.artifacts["reviews"].values()):
            raise ReviewConflict("Another evaluation of the same source record is already approved")
        result["silver_run_id"]=run_id
        result["reviewed_at"]=datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        return _write(root,result)
    finally:
        os.close(fd)
