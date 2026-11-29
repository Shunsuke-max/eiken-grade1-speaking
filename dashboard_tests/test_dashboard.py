import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json

from dashboard.catalog import scan, workspace, REPO
from dashboard.demo import generate,hashed
from pipeline.release import review

class CatalogTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.run=generate(self.root)

    def test_all_stages_and_exact_review_match(self):
        c=scan(self.root)
        self.assertEqual(c.errors,[])
        self.assertEqual({k:len(v) for k,v in c.artifacts.items()},
                         {"bronze":1,"silver":1,"embedding":1,"alignment":1,"evaluations":1,
                          "reviews":1,"benchmarks":2,"gold":1})
        self.assertEqual(c.silver(self.run)["report"]["records"],7)
        self.assertEqual([x["state"] for x in c.review_queue(self.run)],["承認済み"])
        ev=next(iter(c.artifacts["evaluations"].values()))
        decision=review(ev,"reject","synthetic-reviewer","conflicting review","not_approved")
        hashed(self.root,"reviews","review.json",decision)
        self.assertEqual(scan(self.root).review_queue(self.run)[0]["state"],"判断競合")

    def test_integrity_and_read_only(self):
        report=self.root/"silver"/self.run/"quality_report.json"
        before={p.relative_to(self.root):p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        scan(self.root)
        self.assertEqual(before,{p.relative_to(self.root):p.read_bytes() for p in self.root.rglob("*") if p.is_file()})
        report.write_bytes(b"{}")
        c=scan(self.root)
        self.assertNotIn(self.run,c.artifacts["silver"])
        self.assertEqual(c.errors[0]["layer"],"silver")

    def test_symlink_and_repository_boundary(self):
        with self.assertRaises(ValueError): workspace(REPO)
        with self.assertRaises(ValueError): workspace(REPO.parent)
        layer=self.root/"bronze"
        (layer/("a"*64)).symlink_to(REPO,target_is_directory=True)
        self.assertTrue(any(e["layer"]=="bronze" for e in scan(self.root).errors))

    def test_empty_workspace(self):
        with tempfile.TemporaryDirectory() as temp:
            c=scan(temp)
            self.assertFalse(any(c.artifacts.values()))
            self.assertEqual(c.errors,[])

class StreamlitTest(unittest.TestCase):
    def test_all_seven_views_and_empty_state(self):
        from streamlit.testing.v1 import AppTest
        with tempfile.TemporaryDirectory() as tmp:
            with patch.dict(os.environ,{"EXPRESSION_LAB_WORKSPACE":tmp}):
                app=AppTest.from_file(str(REPO/"dashboard"/"app.py"),default_timeout=30).run()
                self.assertFalse(app.exception)
                self.assertTrue(any("まだありません" in x.value for x in app.info))
                generate(Path(tmp))
                app.run()
                self.assertFalse(app.exception)
                self.assertTrue(any("合成デモ" in x.value for x in app.warning))
                for page in ("Overview","Sources","Pipeline","Data Quality","Review Workspace","Experiment Lab","Releases"):
                    app.sidebar.radio[0].set_value(page).run()
                    self.assertFalse(app.exception, f"{page}: {app.exception}")
                    self.assertTrue(any(x.value==page for x in app.header))

if __name__=="__main__":
    unittest.main()
