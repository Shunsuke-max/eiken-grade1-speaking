import copy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from dashboard.catalog import scan,REPO
from dashboard.demo import generate
from pipeline.provider_import import export_batch,import_results,json_obj,load_batch
from pipeline.experiment_compare import compare,save_comparison,label_template,group_imports

class ProviderTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()
        self.run=generate(self.root,pending_review=True)
        c=scan(self.root)
        self.result=next(iter(c.artifacts["evaluations"].values()))["result"]
        self.batch=export_batch(self.root,self.run,0,2,True)
        self.bid=self.batch["batch_id"]
        self.response={"batch_id":self.bid,"results":[]}
        for r in self.batch["records"]:
            result=copy.deepcopy(self.result)
            if not r["ja"]: result["checks"]["translation"]="unknown"
            self.response["results"].append({"record_id":r["record_id"],"source_sha256":r["source_sha256"],"result":result})

    def send(self,provider="chatgpt",model="example",response=None,confirmed=True):
        return import_results(self.root,self.bid,self.response if response is None else response,provider,model,confirmed)

    def test_handoff_review_compatibility_and_idempotence(self):
        paths=self.send()
        self.assertEqual(paths,self.send())
        c=scan(self.root)
        self.assertEqual(c.errors,[])
        imported=[q for q in c.review_queue(self.run) if q["evaluation"]["metadata"].get("provider")=="chatgpt"]
        self.assertEqual(len(imported),2)
        self.assertTrue(all(q["state"]=="未レビュー" for q in imported))
        self.assertTrue(all(not q["evaluation"]["metadata"]["identity_verified"] for q in imported))
        self.assertFalse((self.root/"gold").exists())
        self.assertNotIn("raw_cells",self.batch["records"][0])
        self.assertEqual(load_batch(self.root,self.bid),self.batch)
        self.assertEqual(export_batch(self.root,self.run,0,2,True),self.batch)

    def test_reject_incomplete_duplicate_mismatched_results_without_writes(self):
        before=len(scan(self.root).artifacts["evaluations"])
        for field,value in (("record_id","bad"),("source_sha256","f"*64),("result",{})):
            bad=copy.deepcopy(self.response)
            bad["results"][-1][field]=value
            with self.assertRaises(ValueError): self.send(response=bad)
        bad=copy.deepcopy(self.response)
        bad["results"][1]=bad["results"][0]
        with self.assertRaises(ValueError): self.send(response=bad)
        bad=copy.deepcopy(self.response)
        bad["results"].pop()
        with self.assertRaises(ValueError): self.send(response=bad)
        with self.assertRaises(ValueError): self.send(confirmed=False)
        with self.assertRaises(ValueError): export_batch(self.root,self.run,0,1,False)
        self.assertEqual(len(scan(self.root).artifacts["evaluations"]),before)
        with self.assertRaises(ValueError): json_obj('{"a":1,"a":2}')
        with self.assertRaises(ValueError): json_obj('{"a":NaN}')

    def test_stale_input_rejected(self):
        (self.root/"silver"/self.run/"normalized.jsonl").write_text("{}")
        with self.assertRaises(ValueError): self.send()

    def test_paired_comparison(self):
        a=self.send()
        changed=copy.deepcopy(self.response)
        for item in changed["results"]: item["result"]["checks"]["grammar"]="fail"
        b=self.send("codex","second",changed)
        labels=label_template(self.batch)
        labels["fully_labeled"]=True
        labels["split"]="test"
        for r in labels["records"]: r["checks"]["grammar"]="pass"
        groups={"A":[p.parent.name for p in a],"B":[p.parent.name for p in b]}
        report=compare(self.root,self.bid,labels,groups)
        self.assertEqual(report["groups"][0]["checks"]["grammar"]["fp"],0)
        self.assertEqual(report["groups"][1]["checks"]["grammar"]["fp"],2)
        self.assertEqual(len(report["groups"][1]["errors"]),2)
        self.assertEqual(save_comparison(self.root,self.bid,labels,groups),save_comparison(self.root,self.bid,labels,groups))
        self.assertEqual(len(group_imports(scan(self.root),self.bid)),2)
        with self.assertRaises(ValueError): compare(self.root,self.bid,labels,{"mixed":[groups["A"][0],groups["B"][1]]})
        with self.assertRaises(ValueError): compare(self.root,self.bid,labels,{"partial":groups["A"][:1]})
        labels["fully_labeled"]=False
        with self.assertRaises(ValueError): compare(self.root,self.bid,labels,groups)

    def test_experiment_ui_with_imported_data(self):
        self.send()
        with patch.dict(os.environ,{"EXPRESSION_LAB_WORKSPACE":str(self.root)}):
            from streamlit.testing.v1 import AppTest
            app=AppTest.from_file(str(REPO/"dashboard"/"app.py"),default_timeout=30).run()
            app.sidebar.radio[0].set_value("Experiment Lab").run()
            self.assertFalse(app.exception)
            self.assertTrue(any(w.label=="比較対象バッチ" for w in app.selectbox))

if __name__=="__main__":
    unittest.main()
