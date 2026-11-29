import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock

from pipeline.__main__ import (
    build, canonical, digest, fetch_sheets, levenshtein, normalize,
    parse_range, private_workspace, profile, save_snapshot,
    spelling_candidates, validate_snapshot, write_once,
)

# Entirely synthetic fixture; never use real Google Sheets contents in public CI.
FIXTURE = {
    "source": "synthetic",
    "sheets": [
        {"name": "語彙", "start_row": 10, "rows": [["enviroment"], ["in a row"], [], ["in a row"]]},
        {"name": "暗唱例文", "start_row": 1, "rows": [
            ["英語", "日本語"],
            ["I’m ready.", "準備できました。"],
            ["Ｉ'm  ready.", ""],
            ["", "日本語だけの行"],
            ["I need a break.", "少し休憩が必要です。"],
        ]},
        {"name": "スラング", "start_row": 1, "rows": [["no worries", "気にしないで"]]},
        {"name": "英検１級スピーキング対策", "start_row": 1, "rows": [
            ["", "自分の立場", "理由①"],
            ["Should we recycle more?", "yes", "reduce waste"],
        ]},
        {"name": "unknown tab", "start_row": 1, "rows": [["excluded"]]},
    ],
}

class PipelineTest(unittest.TestCase):
    def test_normalization_is_idempotent(self):
        value = " Ｉ’m  READY. "
        self.assertEqual(normalize(value), "i'm ready.")
        self.assertEqual(normalize(normalize(value)), normalize(value))
        self.assertNotEqual(normalize("Let's eat!"), normalize("Let's eat?"))

    def test_source_snapshot_is_content_addressed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first, path = save_snapshot(FIXTURE, root)
            second, same_path = save_snapshot(FIXTURE, root)
            self.assertEqual((first, path), (second, same_path))
            self.assertEqual(path.read_bytes(), canonical(FIXTURE))
            self.assertEqual(json.loads(path.read_text()), FIXTURE)
            self.assertEqual(first, digest(canonical(FIXTURE)))

    def test_immutable_artifact_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data"
            write_once(path, b"a")
            with self.assertRaises(ValueError):
                write_once(path, b"b")
            self.assertEqual(path.read_bytes(), b"a")

    def test_profile_flags_without_deleting_or_rewriting(self):
        records, issues, counts = profile(FIXTURE, "fixture", {"environment", "row"})
        self.assertEqual(len(records), 9)
        self.assertEqual(len({r["record_id"] for r in records}), 9)
        self.assertEqual(counts["語彙"]["blank"], 1)
        self.assertEqual(counts["暗唱例文"]["header"], 1)
        self.assertEqual(counts["暗唱例文"]["paired"], 2)
        self.assertEqual(counts["暗唱例文"]["english_only"], 1)
        self.assertEqual(counts["暗唱例文"]["japanese_only"], 1)
        self.assertEqual(counts["unknown tab"]["excluded"], 1)
        self.assertEqual([r["source_ref"]["row"] for r in records if r["kind"] == "vocabulary"], [10, 11, 13])
        original = next(r for r in records if r["en"] == "enviroment")
        self.assertEqual(original["raw_cells"], ["enviroment"])
        suggestion = next(i for i in issues if i["code"] == "spelling_candidate")
        self.assertEqual(suggestion["details"]["candidates"][0], "environment")
        self.assertEqual(original["publication_status"], "blocked")
        self.assertEqual(sum(i["code"] == "exact_normalized_duplicate" for i in issues), 4)
        self.assertTrue(any(i["code"] == "missing_english" for i in issues))
        topic = next(r for r in records if r["kind"] == "topic")
        self.assertEqual(topic["ja"], "")
        self.assertEqual(topic["raw_cells"][1:], ["yes", "reduce waste"])

    def test_edit_distance(self):
        self.assertEqual(levenshtein("enviroment", "environment"), 1)
        self.assertEqual(levenshtein("", "abc"), 3)
        self.assertEqual(spelling_candidates("enviroment", {"environment", "cat"}), ["environment"])

    def test_rebuild_and_output_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _, path = save_snapshot(FIXTURE, root)
            directory, report = build(path, root)
            before = {p.name: p.read_bytes() for p in directory.iterdir()}
            second, second_report = build(path, root)
            self.assertEqual(directory, second)
            self.assertEqual(report, second_report)
            self.assertEqual(before, {p.name: p.read_bytes() for p in second.iterdir()})
            manifest = json.loads(before["run_manifest.json"])
            for name, expected in manifest["output_sha256"].items():
                self.assertEqual(digest(before[name]), expected)
            self.assertEqual(report["publication_ready"], 0)
            self.assertEqual(report["linguistic_validation"], "not_performed")
            words = root / "words.txt"
            words.write_text("environment\nrow\n", encoding="utf-8")
            changed, changed_report = build(path, root, words)
            self.assertNotEqual(directory, changed)
            self.assertEqual(changed_report["spelling_check"], "candidate_only")

    def test_validate_input(self):
        with self.assertRaises(ValueError):
            validate_snapshot({"source": "x", "sheets": [{"name": "a", "start_row": 0, "rows": []}]})
        with self.assertRaises(ValueError):
            validate_snapshot({"source": "x", "sheets": [
                {"name": "a", "start_row": 1, "rows": []},
                {"name": "a", "start_row": 1, "rows": []},
            ]})

    def test_workspace_must_be_outside_repository(self):
        with self.assertRaises(ValueError):
            private_workspace(Path(__file__).resolve().parent)

    def test_fetch_is_read_only_and_preserves_row_positions(self):
        self.assertEqual(parse_range("'暗唱例文'!A10:B20"), ("暗唱例文", 10))
        self.assertEqual(parse_range("'O''Brien'!A1:B2"), ("O'Brien", 1))
        with self.assertRaises(ValueError):
            parse_range("A:B")
        mock = MagicMock()
        mock.__enter__.return_value.read.return_value = json.dumps({"valueRanges": [
            {"values": [["one"], [], ["two"]]},
        ]})
        with patch("pipeline.__main__.urlopen", return_value=mock) as fetch:
            payload = fetch_sheets("dummy-id", ["'語彙'!A10:B20"], "fake-token")
            request = fetch.call_args.args[0]
            self.assertEqual(request.get_method(), "GET")
            self.assertEqual(request.get_header("Authorization"), "Bearer fake-token")
            self.assertEqual(payload["sheets"][0]["rows"], [["one"], [], ["two"]])
            self.assertEqual(payload["sheets"][0]["start_row"], 10)

if __name__ == "__main__":
    unittest.main()
