import copy
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from dashboard.catalog import REPO,scan
from dashboard.demo import generate
from dashboard.review_service import submit,ReviewConflict
from pipeline.__main__ import canonical,digest
from pipeline.release import release

class ReviewTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()
        self.run=generate(self.root)
        # Synthetic demo is initially approved. Create an unreviewed test workspace.
        shutil.rmtree(self.root/"reviews")
        shutil.rmtree(self.root/"gold")
        c=scan(self.root)
        self.eid,self.ev=next(iter(c.artifacts["evaluations"].items()))
        self.expected=digest(canonical(self.ev))
        self.candidate=copy.deepcopy(self.ev["result"]["candidate"])
        self.base={"schemaVersion":1,"collection":"conversation","categories":[{"id":"experience","label":"経験"}],"records":[]}

    def send(self,**overrides):
        args={"root":self.root,"run_id":self.run,"evaluation_id":self.eid,"expected_hash":self.expected,
              "decision":"approve","reviewer":"reviewer-test","reason":"Checked wording and rights",
              "rights":"original","candidate":self.candidate,"confirmed":True}
        args.update(overrides)
        return submit(**args)

    def test_edit_approve_release_compatible_and_original_preserved(self):
        original=(self.root/"evaluations"/self.eid/"evaluation.json").read_bytes()
        self.candidate["meaning"]="準備が整っています。"
        rid=self.send()
        self.assertEqual(rid,self.send())
        c=scan(self.root)
        self.assertEqual(c.errors,[])
        decision=c.artifacts["reviews"][rid]
        self.assertEqual(decision["candidate"],self.candidate)
        self.assertEqual(decision["silver_run_id"],self.run)
        self.assertTrue(decision["reviewed_at"].endswith("+00:00"))
        self.assertEqual(decision["candidate_sha256"],digest(canonical(self.candidate)))
        self.assertEqual(c.review_queue(self.run)[0]["state"],"承認済み")
        self.assertEqual(original,(self.root/"evaluations"/self.eid/"evaluation.json").read_bytes())
        collection,_=release(self.base,[(self.ev,decision)])
        self.assertEqual(collection["records"][0]["meaning"],self.candidate["meaning"])
        self.assertNotIn("reviewer",collection["records"][0])
        self.assertFalse((self.root/"gold").exists())

    def test_missing_confirmation_rights_and_invalid_candidate(self):
        for args in ({"confirmed":False},{"rights":"not_approved"},{"reviewer":""},{"reason":" "},
                     {"candidate":{**self.candidate,"examples":[]}},{"decision":"reject","candidate":None}):
            with self.assertRaises(ValueError): self.send(**args)
        self.assertFalse((self.root/"reviews").exists())

    def test_rejection_and_conflict(self):
        rid=self.send(decision="reject",candidate=None,rights="not_approved")
        c=scan(self.root)
        self.assertEqual(c.review_queue(self.run)[0]["state"],"却下")
        self.assertIsNone(c.artifacts["reviews"][rid]["candidate"])
        with self.assertRaises(ReviewConflict): self.send()
        self.assertEqual(len(scan(self.root).artifacts["reviews"]),1)

    def test_stale_and_corrupt_inputs(self):
        with self.assertRaises(ReviewConflict): self.send(expected_hash="f"*64)
        (self.root/"silver"/self.run/"normalized.jsonl").write_bytes(b"{}\n")
        with self.assertRaises(ReviewConflict): self.send()
        self.assertFalse((self.root/"reviews").exists())

    def test_concurrent_different_decisions(self):
        def attempt(decision):
            try:
                return self.send(decision=decision,candidate=self.candidate if decision=="approve" else None,
                                 rights="original" if decision=="approve" else "not_approved")
            except ReviewConflict:
                return "conflict"
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(attempt,["approve","reject"]))
        self.assertEqual(results.count("conflict"),1)
        self.assertEqual(len(scan(self.root).artifacts["reviews"]),1)

    def test_multiple_models_same_source_approval_blocked(self):
        self.send()
        other=copy.deepcopy(self.ev)
        other["metadata"]["model_digest"]="different-model"
        eid=digest(canonical(other["metadata"]))
        directory=self.root/"evaluations"/eid
        directory.mkdir()
        (directory/"evaluation.json").write_bytes(canonical(other))
        with self.assertRaises(ReviewConflict): self.send(evaluation_id=eid,expected_hash=digest(canonical(other)))

    def test_streamlit_edit_and_approve(self):
        from streamlit.testing.v1 import AppTest
        with patch.dict(os.environ,{"EXPRESSION_LAB_WORKSPACE":str(self.root)}):
            app=AppTest.from_file(str(REPO/"dashboard"/"app.py"),default_timeout=30).run()
            app.sidebar.radio[0].set_value("Review Workspace").run()
            next(w for w in app.radio if w.label=="判断").set_value("承認").run()
            self.assertFalse(app.exception)
            next(w for w in app.text_input if w.label=="英語表現").set_value("I'm all set.")
            next(w for w in app.text_input if w.label=="レビュー担当者ID").set_value("test")
            next(w for w in app.text_area if w.label=="判断理由・修正内容・権利確認の根拠").set_value("確認済み")
            next(w for w in app.selectbox if w.label=="公開権利").set_value("original")
            next(w for w in app.checkbox if w.label=="この判断と対象データを確認しました。").check()
            next(w for w in app.button if w.label=="承認を保存").click().run()
            self.assertFalse(app.exception)
            c=scan(self.root)
            self.assertEqual(len(c.artifacts["reviews"]),1)
            self.assertEqual(next(iter(c.artifacts["reviews"].values()))["candidate"]["phrase"],"I'm all set.")

if __name__=="__main__":
    unittest.main()
