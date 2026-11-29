"""Private, deterministic ingestion and profiling for the expression corpus."""
from __future__ import annotations

import argparse
import csv
import difflib
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import unicodedata
from collections import defaultdict
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
FORMAT_VERSION = 1
DEFAULT_RANGES = (
    "'語彙'!A1:B1233",
    "'暗唱例文'!A1:B2161",
    "'スラング'!A1:B1000",
    "'英検１級スピーキング対策'!A1:F1000",
)
KINDS = {
    "語彙": "vocabulary",
    "暗唱例文": "memorization",
    "スラング": "slang",
    "英検１級スピーキング対策": "topic",
}
HEADER_PAIRS = {("英語", "日本語"), ("english", "japanese")}
TOKEN = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?")

def canonical(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")

def digest(value):
    return hashlib.sha256(value).hexdigest()

def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))

def write_once(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        if path.read_bytes() != content:
            raise ValueError("Existing immutable artifact differs; do not overwrite")
        return
    # Exclusive creation prevents silently overwriting a previous snapshot.
    with path.open("xb") as stream:
        stream.write(content)

def private_workspace(path):
    path = Path(path).expanduser().resolve()
    if path == ROOT or ROOT in path.parents:
        raise ValueError("Workspace must be outside the public repository")
    path.mkdir(parents=True, exist_ok=True)
    return path

def text(value):
    if value is None:
        return ""
    return str(value).strip()

def normalize(value):
    value = unicodedata.normalize("NFKC", text(value))
    value = value.translate(str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"'}))
    return re.sub(r"\s+", " ", value).strip().casefold()

def validate_snapshot(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("source"), str) or not payload["source"].strip():
        raise ValueError("Snapshot requires a non-empty source")
    sheets = payload.get("sheets")
    if not isinstance(sheets, list) or not sheets:
        raise ValueError("Snapshot requires sheets")
    names = set()
    for sheet in sheets:
        name = sheet.get("name")
        if not isinstance(name, str) or not name.strip() or name in names:
            raise ValueError("Sheet names must be non-empty and unique")
        names.add(name)
        if type(sheet.get("start_row")) is not int or sheet["start_row"] < 1:
            raise ValueError("start_row must be a positive integer")
        if not isinstance(sheet.get("rows"), list) or not all(isinstance(row, list) for row in sheet["rows"]):
            raise ValueError("rows must be a list of cell lists")
        if any(isinstance(cell, (dict, list)) for row in sheet["rows"] for cell in row):
            raise ValueError("Cells must be scalar values")

def save_snapshot(payload, workspace):
    validate_snapshot(payload)
    blob = canonical(payload)
    snapshot_id = digest(blob)
    path = workspace / "bronze" / snapshot_id / "snapshot.json"
    write_once(path, blob)
    return snapshot_id, path

def parse_range(spec):
    # Require a named tab and an explicitly bounded A1 range starting in column A.
    match = re.fullmatch(r"(?:'((?:[^']|'')+)'|([^!']+))!A([1-9]\d*):([A-Z]+)([1-9]\d*)", spec)
    if not match:
        raise ValueError("Range must look like '暗唱例文'!A1:B2000")
    name = (match[1].replace("''", "'") if match[1] else match[2])
    start, end = int(match[3]), int(match[5])
    if end < start:
        raise ValueError("Range end precedes start")
    return name, start

def fetch_sheets(spreadsheet_id, ranges, token):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", spreadsheet_id):
        raise ValueError("Invalid spreadsheet ID")
    specs = [parse_range(r) for r in ranges]
    if len({name for name, _ in specs}) != len(specs):
        raise ValueError("Use one range per sheet")
    if not token:
        raise ValueError("Set GOOGLE_SHEETS_ACCESS_TOKEN with read-only Sheets scope")
    query = urlencode([("ranges", r) for r in ranges] + [
        ("majorDimension", "ROWS"), ("valueRenderOption", "FORMATTED_VALUE")])
    url = "https://sheets.googleapis.com/v4/spreadsheets/" + quote(spreadsheet_id, safe="") + "/values:batchGet?" + query
    req = Request(url, headers={"Authorization": "Bearer " + token})
    with urlopen(req, timeout=60) as response:
        body = json.load(response)
    values = body.get("valueRanges", [])
    if len(values) != len(specs):
        raise ValueError("Unexpected number of returned ranges")
    payload = {
        "source": "google-sheets:" + spreadsheet_id,
        "sheets": [
            {"name": name, "start_row": start, "requested_range": spec, "rows": value.get("values", [])}
            for (name, start), spec, value in zip(specs, ranges, values)
        ],
    }
    validate_snapshot(payload)
    return payload

def load_dictionary(path):
    if path is None:
        return set(), None
    blob = Path(path).read_bytes()
    words = {normalize(line) for line in blob.decode("utf-8-sig").splitlines() if line.strip() and not line.lstrip().startswith("#")}
    if not words:
        raise ValueError("Dictionary is empty")
    return words, digest(blob)

def levenshtein(a, b):
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        current = [i]
        for j, y in enumerate(b, 1):
            current.append(min(previous[j] + 1, current[j-1] + 1, previous[j-1] + (x != y)))
        previous = current
    return previous[-1]

def spelling_candidates(word, dictionary, limit=3):
    # difflib is a fast shortlist; exact edit distance ranks the shortlist.
    shortlist = difflib.get_close_matches(word, sorted(dictionary), n=12, cutoff=0.70)
    ranked = [(levenshtein(word, candidate), candidate) for candidate in shortlist]
    return [candidate for distance, candidate in sorted(ranked) if distance <= 2][:limit]

def profile(payload, snapshot_id, dictionary=None):
    validate_snapshot(payload)
    dictionary = dictionary or set()
    records, issues = [], []
    groups = defaultdict(list)
    counts = {}
    spell_cache = {}
    def issue(record, code, severity, details=None):
        issues.append({"record_id": record["record_id"], "code": code, "severity": severity, "details": details or {}})
    for sheet in payload["sheets"]:
        name = sheet["name"]
        kind = KINDS.get(name, "unsupported")
        stats = {"nonempty": 0, "blank": 0, "header": 0, "english": 0, "japanese": 0, "paired": 0, "english_only": 0, "japanese_only": 0, "other_only": 0, "excluded": 0}
        counts[name] = stats
        for row_no, cells in enumerate(sheet["rows"], sheet["start_row"]):
            if not any(text(cell) for cell in cells):
                stats["blank"] += 1
                continue
            if kind == "memorization" and len(cells) >= 2 and (normalize(cells[0]), normalize(cells[1])) in HEADER_PAIRS:
                stats["header"] += 1
                continue
            if kind == "topic" and not text(cells[0]) and len(cells) >= 2 and text(cells[1]) == "自分の立場":
                stats["header"] += 1
                continue
            stats["nonempty"] += 1
            if kind == "unsupported":
                stats["excluded"] += 1
                continue
            en = text(cells[0]) if cells else ""
            ja = text(cells[1]) if len(cells) > 1 and kind != "topic" else ""
            stats["english"] += bool(en)
            stats["japanese"] += bool(ja)
            stats["paired"] += bool(en and ja)
            stats["english_only"] += bool(en and not ja)
            stats["japanese_only"] += bool(ja and not en)
            stats["other_only"] += bool(not en and not ja)
            raw_ref = {"snapshot_id": snapshot_id, "sheet": name, "row": row_no}
            record = {
                "record_id": digest(canonical(raw_ref)),
                "source_ref": raw_ref,
                "kind": kind,
                "raw_cells": cells,
                "en": en,
                "ja": ja,
                "normalized_key": normalize(en),
                "review_status": "unreviewed",
                "publication_status": "blocked",
            }
            records.append(record)
            if kind == "topic":
                if not en:
                    issue(record, "missing_topic", "error")
                continue
            if not en:
                issue(record, "missing_english", "error")
            if not ja and kind != "vocabulary":
                issue(record, "missing_translation", "warning")
            if en and not re.search(r"[A-Za-z]", en):
                issue(record, "english_script_unusual", "warning")
            if en:
                groups[record["normalized_key"]].append(record)
            if dictionary and kind == "vocabulary":
                for token in TOKEN.findall(normalize(en)):
                    if len(token) < 4 or token in dictionary:
                        continue
                    if token not in spell_cache:
                        spell_cache[token] = spelling_candidates(token, dictionary)
                    issue(record, "spelling_candidate" if spell_cache[token] else "dictionary_unknown", "warning",
                          {"token": token, "candidates": spell_cache[token]})
    for key, members in sorted(groups.items()):
        if len(members) > 1:
            ids = [r["record_id"] for r in members]
            for record in members:
                issue(record, "exact_normalized_duplicate", "warning", {"group": digest(key.encode("utf-8")), "member_ids": ids})
    # Reconcile the counts. Missing fields are data, not silently deleted.
    for name, stats in counts.items():
        if stats["nonempty"] != stats["paired"] + stats["english_only"] + stats["japanese_only"] + stats["other_only"] + stats["excluded"]:
            raise ValueError("Row count reconciliation failed")
    if len({r["record_id"] for r in records}) != len(records):
        raise ValueError("Duplicate source IDs")
    return records, issues, counts

def jsonl(records):
    return b"".join(canonical(r) for r in records)

def build(snapshot_path, workspace, dictionary_path=None):
    payload = read_json(snapshot_path)
    snapshot_id = digest(canonical(payload))
    dictionary, dictionary_hash = load_dictionary(dictionary_path)
    manifest = {
        "format_version": FORMAT_VERSION,
        "snapshot_id": snapshot_id,
        "pipeline_sha256": digest(Path(__file__).read_bytes()),
        "python_version": ".".join(map(str, sys.version_info[:3])),
        "unicode_version": unicodedata.unidata_version,
        "dictionary_sha256": dictionary_hash,
    }
    run_id = digest(canonical(manifest))
    records, issues, counts = profile(payload, snapshot_id, dictionary)
    issue_counts = defaultdict(int)
    for issue in issues:
        issue_counts[issue["code"]] += 1
    report = {
        "run_id": run_id, "source_counts": counts, "records": len(records),
        "issues": dict(sorted(issue_counts.items())),
        "issue_records": len({i["record_id"] for i in issues}),
        "publication_ready": 0,
        "linguistic_validation": "not_performed",
        "spelling_check": "candidate_only" if dictionary else "disabled",
    }
    outputs = {"normalized.jsonl": jsonl(records), "issues.jsonl": jsonl(issues), "quality_report.json": canonical(report)}
    manifest["output_sha256"] = {name: digest(blob) for name, blob in sorted(outputs.items())}
    directory = workspace / "silver" / run_id
    for name, blob in outputs.items():
        write_once(directory / name, blob)
    write_once(directory / "run_manifest.json", canonical(manifest))
    return directory, report

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", required=True, help="Private local directory outside repository")
    sub = parser.add_subparsers(dest="command", required=True)
    fetch = sub.add_parser("fetch", help="Read selected Google Sheets ranges and freeze snapshot")
    fetch.add_argument("--spreadsheet-id", required=True)
    fetch.add_argument("--range", action="append", dest="ranges")
    snap = sub.add_parser("snapshot", help="Freeze a local JSON payload or CSV")
    source = snap.add_mutually_exclusive_group(required=True)
    source.add_argument("--input")
    source.add_argument("--csv")
    snap.add_argument("--sheet")
    snap.add_argument("--start-row", type=int, default=1)
    run = sub.add_parser("run", help="Profile a frozen snapshot, never a live source")
    run.add_argument("--snapshot", required=True)
    run.add_argument("--dictionary", help="Optional local UTF-8 word list (one word per line)")
    args = parser.parse_args(argv)
    workspace = private_workspace(args.workspace)
    if args.command == "fetch":
        payload = fetch_sheets(args.spreadsheet_id, args.ranges or DEFAULT_RANGES, os.environ.get("GOOGLE_SHEETS_ACCESS_TOKEN"))
        _, path = save_snapshot(payload, workspace)
        print(path)
    elif args.command == "snapshot":
        if args.input:
            payload = read_json(args.input)
        else:
            if not args.sheet:
                parser.error("--csv requires --sheet")
            with Path(args.csv).open(encoding="utf-8-sig", newline="") as stream:
                rows = list(csv.reader(stream))
            payload = {"source": "local-csv", "sheets": [{"name": args.sheet, "start_row": args.start_row, "rows": rows}]}
        _, path = save_snapshot(payload, workspace)
        print(path)
    else:
        directory, report = build(args.snapshot, workspace, args.dictionary)
        print(directory)
        print(json.dumps({k: report[k] for k in ("records", "issue_records", "publication_ready")}, ensure_ascii=False))
    return 0

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, OSError) as exc:
        # Do not print remote response bodies or raw cell values.
        print("Pipeline failed: " + type(exc).__name__, file=sys.stderr)
        raise SystemExit(1)
