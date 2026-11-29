import copy
from pathlib import Path
import tempfile
import unittest
import json

from dashboard.catalog import scan
from dashboard.demo import generate
from dashboard.gold_service import prepare
from pipeline.mining import collect,documents,save_document,save_mining,mining_runs,promote,feed_entries
from pipeline.collect_cycle import cycle
from pipeline.__main__ import build,canonical,digest
from pipeline.provider_import import export_batch,import_results
from pipeline.experiment_alignment import sweep

SOURCE={"id":"synthetic","kind":"rss","url":"https://example.org/feed","rights":"original","rights_note":"Synthetic test fixture","approved":True}
FEED=b"""<rss><channel><item><title>First</title><link>https://example.org/one</link><description>We need to figure out the answer. We should draw a conclusion.</description></item><item><title>Second</title><link>https://example.org/two</link><description>Let's figure out the answer and draw a conclusion.</description></item></channel></rss>"""

class MiningTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()
    def test_incremental_collection_and_promotion(self):
        _,first=cycle(self.root,[SOURCE],True,fetcher=lambda _:FEED)
        _,second=cycle(self.root,[SOURCE],True,fetcher=lambda _:FEED)
        self.assertEqual(first["mining_id"],second["mining_id"])
        self.assertEqual(len(documents(self.root)),2)
        data=mining_runs(self.root)[first["mining_id"]]
        candidate=next(c for c in data["candidates"] if c["phrase"]=="figure out")
        self.assertEqual(candidate["document_count"],2)
        with self.assertRaises(ValueError): promote(self.root,first["mining_id"],[candidate["id"]],False)
        path=promote(self.root,first["mining_id"],[candidate["id"]],True)
        run,_=build(path,self.root)
        c=scan(self.root)
        self.assertEqual(c.errors,[])
        self.assertEqual(c.silver(run.name)["records"][0]["en"],"figure out")
        batch=export_batch(self.root,run.name,0,1,True)
        self.assertEqual(batch["records"][0]["en"],"figure out")
        from dashboard.review_service import submit
        item=batch["records"][0]
        result={"checks":{"grammar":"unknown","naturalness":"pass","translation":"unknown","register":"unknown","dialogue":"unknown"},"issues":[],"candidate":{"phrase":"figure out","meaning":"理解する・解明する","usage":"問題の答えや原因を見つける。","category":"phrasal-verbs","register":"neutral","examples":[{"question":"Can you solve this?","en":"I will figure it out.","ja":"解決してみます。"},{"question":"Why did the system fail?","en":"We need to figure out what happened.","ja":"何が起きたのか解明する必要があります。"}]}}
        response={"batch_id":batch["batch_id"],"results":[{"record_id":item["record_id"],"source_sha256":item["source_sha256"],"result":result}]}
        ev_path=import_results(self.root,batch["batch_id"],response,"human","synthetic fixture",True)[0]
        ev=json.loads(ev_path.read_bytes())
        review_id=submit(self.root,run.name,ev_path.parent.name,digest(canonical(ev)),"approve","synthetic-reviewer","Test fixture, not for publication","original",result["candidate"],True)
        base={"schemaVersion":1,"collection":"conversation","categories":[{"id":"phrasal-verbs","label":"句動詞"}],"records":[]}
        gold=prepare(self.root,base,[review_id],True)
        output=json.loads((gold.parent/"conversation.json").read_bytes())
        self.assertEqual(output["records"][0]["phrase"],"figure out")
        self.assertNotIn("source_ref",output["records"][0])
        self.assertEqual(scan(self.root).errors,[])
        with self.assertRaises(ValueError): promote(self.root,first["mining_id"],[candidate["id"]],True)
    def test_permissions_and_unsafe_xml(self):
        with self.assertRaises(ValueError): cycle(self.root,[SOURCE],False,fetcher=lambda _:FEED)
        with self.assertRaises(ValueError): collect(self.root,[{**SOURCE,"approved":False}],lambda _:FEED)
        with self.assertRaises(ValueError): feed_entries(b'<!DOCTYPE foo [<!ENTITY x "unsafe">]><rss/>')
        with self.assertRaises(ValueError): save_document(self.root,SOURCE,"http://example.org","x","text")
        self.assertEqual(documents(self.root),{})
    def test_transcript_and_occurrence_offsets(self):
        source={**SOURCE,"kind":"transcript","id":"transcript"}
        did=save_document(self.root,source,"https://example.org/transcript","Demo","Good point. Let me know.")
        path=save_mining(self.root)
        report=mining_runs(self.root)[path.parent.name]
        entry=next(x for x in report["candidates"] if x["phrase"]=="good point")
        evidence=entry["evidence"][0]
        self.assertEqual(evidence["document_id"],did)
        self.assertEqual(documents(self.root)[did]["text"][evidence["start"]:evidence["end"]],"Good point")

class ReleaseExperimentTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()
        generate(self.root)
        self.c=scan(self.root)
    def test_gold_preparation_and_no_publication(self):
        base={"schemaVersion":1,"collection":"conversation","categories":[{"id":"experience","label":"経験"}],"records":[]}
        ids=list(self.c.artifacts["reviews"])
        with self.assertRaises(ValueError): prepare(self.root,base,ids,False)
        path=prepare(self.root,base,ids,True)
        self.assertEqual(prepare(self.root,base,ids,True),path)
        manifest=json.loads(path.read_bytes())
        self.assertTrue(manifest["local_only"])
        self.assertTrue(manifest["synthetic_workspace"])
        col=json.loads((path.parent/"conversation.json").read_bytes())
        self.assertEqual(len(col["records"]),1)
        self.assertNotIn("reviewer",col["records"][0])
        with self.assertRaises(ValueError): prepare(self.root,col,ids,True)
    def test_threshold_sweep_same_labels(self):
        sid=next(iter(self.c.artifacts["embedding"]))
        snapshot=next(iter(self.c.artifacts["bronze"]))
        labels={"snapshot_id":snapshot,"sheet":"暗唱例文","fully_labeled":True,"split":"validation",
                "english_rows":[2,3],"japanese_rows":[2,3,4],"pairs":[[2,3],[3,4]]}
        path=sweep(self.root,[sid],labels,[0.5,0.65,0.8])
        self.assertEqual(path,sweep(self.root,[sid],labels,[0.5,0.65,0.8]))
        report=json.loads(path.read_bytes())
        self.assertEqual(len(report["reports"][0]["results"]),4)
        self.assertEqual(digest((path.parent/"labels.json").read_bytes()),report["labels_sha256"])
        with self.assertRaises(ValueError): sweep(self.root,[sid],{**labels,"snapshot_id":"a"*64},[0.65])

if __name__=="__main__": unittest.main()
