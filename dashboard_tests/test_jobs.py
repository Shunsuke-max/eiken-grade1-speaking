import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from dashboard.catalog import scan,REPO
from dashboard.demo import generate
from dashboard.jobs import Store,validate
from dashboard.worker import worker,command

class JobTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()
        self.run=generate(self.root)
        self.c=scan(self.root)
        self.sid=next(iter(self.c.artifacts["bronze"]))
        self.store=Store(self.root)

    def test_real_clean_subprocess_and_duplicate_queue(self):
        p={"snapshot_id":self.sid}
        jid=self.store.enqueue("clean",p)
        self.assertEqual(jid,self.store.enqueue("clean",p))
        self.assertEqual(self.store.list()[0]["state"],"queued")
        worker(self.store,once=True)
        job=self.store.list()[0]
        self.assertEqual(job["state"],"succeeded")
        self.assertEqual(job["exit_code"],0)
        self.assertTrue(job["started_at"] and job["finished_at"])
        self.assertTrue(any("Artifact output observed" in x["message"] for x in self.store.events(jid)))
        self.assertGreaterEqual(len(scan(self.root).artifacts["silver"]),2)
        with self.assertRaises(ValueError): self.store.retry(jid)

    def test_failed_and_retried_then_recovered(self):
        jid=self.store.enqueue("embed",{"snapshot_id":self.sid,"threshold":0.65})
        with patch.dict(os.environ,{"EXPRESSION_LAB_MODEL_DIR":""}):
            worker(self.store,once=True)
        self.assertEqual(self.store.list()[0]["state"],"failed")
        new=self.store.retry(jid)
        self.assertNotEqual(new,jid)
        self.assertEqual(self.store.claim()["id"],new)
        # Simulate a lost worker with no process retaining its lock.
        worker(self.store,once=True)
        rows={j["id"]:j for j in self.store.list()}
        self.assertEqual(rows[new]["state"],"interrupted")
        self.assertEqual(rows[new]["retry_of"],jid)

    def test_artifact_tampering_before_execution(self):
        jid=self.store.enqueue("clean",{"snapshot_id":self.sid})
        (self.root/"bronze"/self.sid/"snapshot.json").write_text("{}")
        worker(self.store,once=True)
        self.assertEqual(self.store.list()[0]["state"],"failed")
        self.assertEqual(self.store.events(jid)[-1]["message"],"Command failed")

    def test_allowlist_and_no_cloud(self):
        for stage,p in [("publish",{}),("clean",{"snapshot_id":"../etc/passwd"}),
                        ("clean",{"snapshot_id":self.sid,"command":"anything"}),
                        ("embed",{"snapshot_id":self.sid,"threshold":float("nan")}),
                        ("evaluate",{"run_id":self.run,"offset":0,"limit":101})]:
            with self.assertRaises(ValueError): validate(stage,p)
        with self.assertRaises(ValueError):
            command(self.root,"evaluate",{"run_id":self.run,"offset":0,"limit":1},
                    {"OLLAMA_NO_CLOUD":"1","EXPRESSION_LAB_OLLAMA_MODEL":"qwen:cloud"})
        self.assertIn("pipeline.evaluate",command(self.root,"evaluate",{"run_id":self.run,"offset":0,"limit":1},
                    {"OLLAMA_NO_CLOUD":"1","EXPRESSION_LAB_OLLAMA_MODEL":"qwen:7b"}))

    def test_worker_lock_excludes_second_worker(self):
        import fcntl
        with (self.store.path.parent/"worker.lock").open("w") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaises(RuntimeError): worker(self.store,once=True)

    def test_ui_queue_submission(self):
        from streamlit.testing.v1 import AppTest
        with patch.dict(os.environ,{"EXPRESSION_LAB_WORKSPACE":str(self.root)}):
            app=AppTest.from_file(str(REPO/"dashboard"/"app.py"),default_timeout=30).run()
            app.sidebar.radio[0].set_value("Pipeline").run()
            self.assertFalse(app.exception)
            app.button(key="enqueue_job").click().run()
            self.assertFalse(app.exception)
            self.assertEqual(self.store.list()[0]["state"],"queued")

if __name__=="__main__":
    unittest.main()
