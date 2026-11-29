import copy
import json
import tempfile
import unittest
from pathlib import Path

from pipeline.__main__ import canonical,digest
from pipeline.embed import make_scores,bilingual_rows,model_fingerprint
from pipeline.align import proposals
from pipeline.benchmark import benchmark,metrics
from pipeline.evaluate import evaluate,validate_result
from pipeline.release import review,release
from pipeline.quality_benchmark import quality_report

FIXTURE={"source":"synthetic","sheets":[{"name":"暗唱例文","start_row":1,"rows":[
    ["英語","日本語"],["Let's leave.","前の別の文"],["I'm hungry.","出発しましょう。"],["","お腹が空きました。"]]}]}
CANDIDATE={"phrase":"Let's leave.","meaning":"出発しましょう。","category":"requests","register":"neutral","usage":"一緒に出発する提案。",
    "examples":[{"question":"Are we ready?","en":"Let's leave.","ja":"出発しましょう。"},
                {"question":"The taxi is here.","en":"Great, let's leave.","ja":"よし、出発しましょう。"}]}
RESULT={"checks":dict.fromkeys(["grammar","naturalness","translation","register","dialogue"],"pass"),"issues":[],"candidate":CANDIDATE}
RECORD={"record_id":"synthetic-a","kind":"memorization","en":"Let's leave.","ja":"出発しましょう。"}
BASE={"schemaVersion":1,"collection":"conversation","categories":[{"id":"requests","label":"依頼"}],"records":[],"comparisonGroups":[]}
def fake_encoder(strings,batch):
    table={"Let's leave.":[1,0,0],"I'm hungry.":[0,1,0],"前の別の文":[0,0,1],"出発しましょう。":[1,0,0],"お腹が空きました。":[0,1,0]}
    return [table[s] for s in strings]
def fake_call(path,request):
    return {"done":True,"done_reason":"stop","message":{"content":json.dumps(RESULT)}}

class ExtendedPipelineTest(unittest.TestCase):
    def test_embedding_and_benchmark(self):
        scores=make_scores(FIXTURE,"暗唱例文",fake_encoder,{"model":"synthetic"})
        self.assertEqual(scores["english_rows"],[2,3])
        self.assertEqual(scores["japanese_rows"],[2,3,4])
        self.assertEqual(scores["scores"],[[0,1,0],[0,0,1]])
        labels={"snapshot_id":scores["snapshot_id"],"sheet":"暗唱例文","fully_labeled":True,
                "english_rows":[2,3],"japanese_rows":[2,3,4],"pairs":[[2,3],[3,4]],"split":"test"}
        report=benchmark(scores,labels,[0.65])
        self.assertEqual(report["results"][0]["f1"],0)
        self.assertEqual(report["results"][1]["f1"],1)
        self.assertEqual(proposals(scores)["unmatched_japanese_rows"],[2])
        labels["fully_labeled"]=False
        with self.assertRaises(ValueError): benchmark(scores,labels,[0.65])

    def test_model_fingerprint_changes_with_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"weights"
            p.write_bytes(b"fake one")
            first=model_fingerprint(tmp)
            p.write_bytes(b"fake two")
            self.assertNotEqual(first,model_fingerprint(tmp))

    def test_cache_replay_and_reject_invalid_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            path=evaluate(RECORD,root,"local:tag","digest","version",fake_call)
            def never(*args): raise AssertionError("Cache should be reused")
            self.assertEqual(path,evaluate(RECORD,root,"local:tag","digest","version",never))
            bad=copy.deepcopy(RESULT)
            bad["candidate"]["examples"]=[]
            with self.assertRaises(ValueError): validate_result(bad)
            empty_translation={**RECORD,"ja":""}
            with self.assertRaises(ValueError): evaluate(empty_translation,root,"local:tag","digest","version",fake_call)

    def test_review_and_release_are_reproducible(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=evaluate(RECORD,Path(tmp),"local:tag","digest","version",fake_call)
            evaluation=json.loads(path.read_text())
            with self.assertRaises(ValueError): review(evaluation,"approve","test","checked","not_approved")
            decision=review(evaluation,"approve","test","checked","original")
            collection,audit=release(BASE,[(evaluation,decision)])
            self.assertEqual(collection["records"][0]["id"],"c001")
            self.assertEqual(collection["records"][0]["practice"]["answer"],"Let's leave.")
            self.assertEqual(len(BASE["records"]),0)
            self.assertEqual((collection,audit),release(BASE,[(evaluation,decision)]))
            self.assertNotIn("reviewer",collection["records"][0])
            with self.assertRaises(ValueError): release(collection,[(evaluation,decision)])
            tampered=copy.deepcopy(decision)
            tampered["candidate"]["meaning"]="edited after approval"
            with self.assertRaises(ValueError): release(BASE,[(evaluation,tampered)])
            rejected=review(evaluation,"reject","test","not suitable","not_approved")
            with self.assertRaises(ValueError): release(BASE,[(evaluation,rejected)])
            with self.assertRaises(ValueError): release(BASE,[(evaluation,decision),(evaluation,rejected)])
    
    def test_quality_benchmark_counts_unknown_as_abstention(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=evaluate(RECORD,Path(tmp),"local:tag","digest","version",fake_call)
            ev=json.loads(path.read_text())
            ev["result"]["checks"]["translation"]="unknown"
            ev["result_sha256"]=digest(canonical(ev["result"]))
            truth=copy.deepcopy(RESULT["checks"])
            truth["translation"]="fail"
            labels={"fully_labeled":True,"split":"test","records":[{"evaluation_sha256":digest(canonical(ev)),"checks":truth}]}
            result=quality_report([ev],labels)["checks"]["translation"]
            self.assertEqual(result["fn"],1)
            self.assertEqual(result["coverage"],0)
            self.assertIsNone(result["accuracy_when_decided"])

    def test_metrics_undefined_denominators(self):
        self.assertIsNone(metrics([],[])["precision"])
        self.assertEqual(metrics([(1,2)],[(1,2),(3,4)])["recall"],0.5)

if __name__=="__main__":
    unittest.main()
