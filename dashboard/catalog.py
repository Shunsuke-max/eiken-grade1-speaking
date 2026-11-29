"""Read-only index of private pipeline artifacts. No network or write operations."""
from __future__ import annotations
from collections import Counter, defaultdict
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import re

from pipeline.__main__ import canonical, digest, validate_snapshot
from pipeline.evaluate import validate_result, validate_candidate
from pipeline.release import validate_collection

REPO = Path(__file__).resolve().parents[1]
HASH = re.compile(r"[0-9a-f]{64}")
MAX_BYTES = 128 * 1024 * 1024
LAYERS = {
    "bronze": ("snapshot.json",),
    "silver": ("run_manifest.json",),
    "embedding": ("scores.json",),
    "alignment": ("proposals.json",),
    "evaluations": ("evaluation.json",),
    "reviews": ("review.json",),
    "benchmarks": ("report.json", "quality_report.json"),
    "gold": ("private_manifest.json",),
}
SILVER_FILES = ("normalized.jsonl", "issues.jsonl", "quality_report.json")

def workspace(value):
    root = Path(value).expanduser().resolve(strict=True)
    # Also reject ancestors of the repo to avoid accidentally scanning a broad home directory.
    if not root.is_dir() or root == REPO or REPO in root.parents or root in REPO.parents:
        raise ValueError("Select an existing dedicated workspace outside the repository")
    return root

def safe_bytes(root, path):
    path = Path(path)
    if not path.is_relative_to(root) or path.resolve(strict=True) != path or not path.is_file():
        raise ValueError("Artifact must be a regular non-symlink file inside workspace")
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("Artifact exceeds size limit")
    with path.open("rb") as f:
        blob = f.read(MAX_BYTES + 1)
    if len(blob) > MAX_BYTES:
        raise ValueError("Artifact exceeds size limit")
    return blob

def obj(blob):
    data = json.loads(blob)
    if not isinstance(data, dict):
        raise ValueError("Expected JSON object")
    return data

def rows(blob):
    return [obj(line) for line in blob.splitlines() if line.strip()]

def count(value):
    if type(value) is not int or value < 0:
        raise ValueError("Expected nonnegative integer")
    return value

def verify_hash(blob, expected):
    if digest(blob) != expected:
        raise ValueError("SHA-256 mismatch")

@dataclass
class Catalog:
    root: Path
    artifacts: dict = field(default_factory=lambda: {key: {} for key in LAYERS})
    errors: list = field(default_factory=list)

    def silver(self, key):
        return self.artifacts["silver"][key]

    def review_queue(self, run_id):
        """Match the exact selected Silver record, not another snapshot/model input."""
        run = self.silver(run_id)
        record_map = {r["record_id"]: r for r in run["records"]}
        grouped = defaultdict(list)
        for review in self.artifacts["reviews"].values():
            grouped[review["evaluation_sha256"]].append(review)
        result = []
        for key, evaluation in self.artifacts["evaluations"].items():
            record = record_map.get(evaluation["record_id"])
            if record is None or digest(canonical(record)) != evaluation["metadata"]["source_sha256"]:
                continue
            decisions = [r for r in grouped[digest(canonical(evaluation))]
                         if r["record_id"] == evaluation["record_id"]]
            state = "未レビュー" if not decisions else ("判断競合" if len(decisions)>1 else
                     ("承認済み" if decisions[0]["decision"]=="approve" else "却下"))
            result.append({"id": key, "record": record, "evaluation": evaluation,
                           "reviews": decisions, "state": state})
        return result

def read_artifact(root, layer, folder, filename):
    key = folder.name
    blob = safe_bytes(root, folder / filename)
    data = obj(blob)
    if layer == "silver":
        manifest = data
        expected = manifest["output_sha256"]
        if set(expected) != set(SILVER_FILES):
            raise ValueError("Unexpected Silver outputs")
        identity = {k:v for k,v in manifest.items() if k!="output_sha256"}
        if digest(canonical(identity)) != key:
            raise ValueError("Silver run ID mismatch")
        contents = {}
        for name in SILVER_FILES:
            raw = safe_bytes(root, folder/name)
            verify_hash(raw, expected[name])
            contents[name] = raw
        records = rows(contents["normalized.jsonl"])
        issues = rows(contents["issues.jsonl"])
        report = obj(contents["quality_report.json"])
        ids = {r["record_id"] for r in records}
        if len(ids)!=len(records) or any(r["source_ref"]["snapshot_id"] != manifest["snapshot_id"] for r in records):
            raise ValueError("Invalid record identity")
        if any(i["record_id"] not in ids for i in issues):
            raise ValueError("Orphan issue")
        if report["run_id"]!=key or count(report["records"])!=len(records) or count(report["issue_records"])!=len({i["record_id"] for i in issues}):
            raise ValueError("Report count mismatch")
        if report["issues"] != dict(Counter(i["code"] for i in issues)):
            raise ValueError("Issue counts mismatch")
        # Source counts are per sheet, not corpus-wide unique expressions.
        for stats in report["source_counts"].values():
            if any(type(v) is not int or v<0 for v in stats.values()):
                raise ValueError("Invalid source count")
            if stats["nonempty"]!=sum(stats[k] for k in ("paired","english_only","japanese_only","other_only","excluded")):
                raise ValueError("Source count reconciliation failed")
        if sum(s["nonempty"]-s["excluded"] for s in report["source_counts"].values())!=len(records):
            raise ValueError("Source record count mismatch")
        return {"manifest":manifest,"report":report,"records":records,"issues":issues}
    if layer == "evaluations":
        if digest(canonical(data["metadata"]))!=key:
            raise ValueError("Evaluation cache key mismatch")
        if data["status"]!="review_required" or not isinstance(data["record_id"],str):
            raise ValueError("Invalid evaluation status")
        validate_result(data["result"])
        if digest(canonical(data["result"]))!=data["result_sha256"]:
            raise ValueError("Evaluation result hash mismatch")
        return data
    # All remaining artifacts use content SHA-256 as the directory name.
    verify_hash(canonical(data), key)
    if layer == "bronze":
        validate_snapshot(data)
    elif layer == "gold":
        public = safe_bytes(root, folder/"conversation.json")
        verify_hash(public, data["public_sha256"])
        collection = validate_collection(obj(public))
        audit = data["audit"]
        if count(data["added"]) != len(audit) or not {a["expression_id"] for a in audit} <= {r["id"] for r in collection["records"]}:
            raise ValueError("Invalid Gold audit references")
        return {"manifest":data,"collection":collection}
    elif layer == "reviews":
        if data["decision"] not in ("approve","reject") or not all(isinstance(data[k],str) and data[k].strip() for k in ("record_id","evaluation_sha256","reviewer","reason")):
            raise ValueError("Invalid review")
        if data["decision"]=="approve":
            validate_candidate(data["candidate"])
            if data["rights"] not in ("original","permission_confirmed","public_domain") or data["candidate_sha256"]!=digest(canonical(data["candidate"])):
                raise ValueError("Invalid approved candidate")
        elif data["candidate"] is not None or data["rights"]!="not_approved":
            raise ValueError("Invalid rejection")
    elif layer == "embedding":
        # Only keep summary, not the full quadratic matrix in memory.
        return {"snapshot_id":data["snapshot_id"],"sheet":data["sheet"],
                "english_count":len(data["english_rows"]),"japanese_count":len(data["japanese_rows"]),
                "neighbors":len(data.get("semantic_neighbors",[])),
                "metadata":data["metadata"]}
    elif layer == "alignment":
        if data["status"]!="review_required" or not all(isinstance(data[k],list) for k in ("matches","unmatched_english_rows","unmatched_japanese_rows")):
            raise ValueError("Invalid alignment")
    elif layer == "benchmarks":
        if not isinstance(data.get("split"),str) or not isinstance(data.get("results",data.get("checks")),(list,dict)):
            raise ValueError("Invalid benchmark")
    return data

def scan(value):
    root = workspace(value)
    catalog = Catalog(root)
    for layer, filenames in LAYERS.items():
        directory = root/layer
        if not directory.exists() and not directory.is_symlink():
            continue
        if directory.is_symlink() or not directory.is_dir():
            catalog.errors.append({"layer":layer,"id":"—","reason":"Invalid layer directory"})
            continue
        for folder in sorted(directory.iterdir(),key=lambda p:p.name):
            if not HASH.fullmatch(folder.name):
                continue
            try:
                if folder.is_symlink() or not folder.is_dir():
                    raise ValueError("Invalid artifact directory")
                found = [name for name in filenames if (folder/name).exists() or (folder/name).is_symlink()]
                if len(found)!=1:
                    raise ValueError("Incomplete or ambiguous artifact")
                catalog.artifacts[layer][folder.name] = read_artifact(root,layer,folder,found[0])
            except (ValueError, OSError, KeyError, TypeError, AttributeError, IndexError) as exc:
                # Do not echo raw source content or exception details into the UI.
                catalog.errors.append({"layer":layer,"id":folder.name[:12],"reason":type(exc).__name__})
    return catalog
