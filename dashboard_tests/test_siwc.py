import copy
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs,urlsplit
from io import BytesIO

from pipeline import siwc_auth as auth,siwc_provider as provider
from dashboard.catalog import scan
from dashboard.demo import generate
from pipeline.provider_import import export_batch
from pipeline.experiment_compare import group_imports

def event(obj):
    return ("data: "+json.dumps(obj)+"\n\n").encode()

def completed(payload):
    return event({"type":"response.completed","response":{"status":"completed","id":"resp_synthetic","model":"test-model",
             "usage":{"input_tokens":100,"output_tokens":60,"total_tokens":160},
             "output":[{"type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":json.dumps(payload)}]}]}})

class AuthTest(unittest.TestCase):
    def test_pkce_callback_and_returning_client(self):
        tx=auth.transaction()
        q=parse_qs(urlsplit(auth.authorization_url(tx,"http://127.0.0.1:1455/auth/callback","urn:uuid:test")).query)
        self.assertEqual(q["client_id"],["dynamic_agent_client"])
        self.assertEqual(q["code_challenge"],[tx["challenge"]])
        self.assertEqual(q["code_challenge_method"],["S256"])
        self.assertIn("chatgpt.tokens.use.direct",q["scope"][0])
        path="/auth/callback?state="+tx["state"]+"&code=test&client_id=oaiapp_test"
        self.assertEqual(auth.parse_callback(path,tx),("oaiapp_test","test"))
        for bad in (path.replace(tx["state"],"wrong"),path+"&code=again",path.replace("oaiapp_test","dynamic_agent_client")):
            with self.assertRaises(auth.AuthError): auth.parse_callback(bad,tx)
        with self.assertRaises(auth.AuthError): auth.parse_callback(path,tx,"oaiapp_other")

    def test_jwt_signature_nonce_issuer_and_audience(self):
        import jwt
        from cryptography.hazmat.primitives.asymmetric import rsa
        private=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        public=json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(private.public_key()))
        public.update(kid="test",alg="RS256",use="sig")
        claims={"iss":auth.ISSUER,"aud":"oaiapp_test","sub":"test-user","nonce":"n",
                "iat":int(time.time()),"exp":int(time.time())+600}
        def sign(c,key=private): return jwt.encode(c,key,algorithm="RS256",headers={"kid":"test"})
        self.assertEqual(auth.verify_id(sign(claims),"oaiapp_test","n","access",{"keys":[public]})["sub"],"test-user")
        for c in ({**claims,"nonce":"bad"},{**claims,"iss":"https://example.org"},{**claims,"aud":"oaiapp_other"},{**claims,"exp":1}):
            with self.assertRaises(auth.AuthError): auth.verify_id(sign(c),"oaiapp_test","n","access",{"keys":[public]})
        wrong=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        with self.assertRaises(auth.AuthError): auth.verify_id(sign(claims,wrong),"oaiapp_test","n","access",{"keys":[public]})

    def test_permissions_profile_scope_refresh_and_signout(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            self.assertEqual(auth.host(d),auth.host(d))
            p={"client_id":"oaiapp_test","subject":"s","access_token":"old","refresh_token":"old-refresh",
               "scopes":list(auth.REQUIRED),"expires_at":1}
            auth.write_private(d/"accounts.json",{"active":"oaiapp_test","profiles":{"oaiapp_test":p}})
            self.assertEqual((d/"accounts.json").stat().st_mode&0o777,0o600)
            with auth.locked(d):
                with self.assertRaises(auth.AuthError): auth.access(d,"oaiapp_other")
                with patch.object(auth,"request",return_value={"access_token":"new","refresh_token":"rotated","token_type":"Bearer","expires_in":3600}) as req:
                    self.assertEqual(auth.access(d,"oaiapp_test"),"new")
                    self.assertEqual(req.call_args.kwargs["form"]["client_id"],"oaiapp_test")
            self.assertEqual(auth.registry(d)["profiles"]["oaiapp_test"]["refresh_token"],"rotated")
            with patch.object(auth,"request",side_effect=auth.AuthError("unavailable")):
                self.assertFalse(auth.sign_out(d))
            self.assertFalse(auth.active_status(d)["connected"])
            self.assertNotIn("access_token",auth.registry(d)["profiles"]["oaiapp_test"])
            os.chmod(d/"accounts.json",0o644)
            with self.assertRaises(auth.AuthError): auth.registry(d)

    def test_no_plan_permission(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            auth.write_private(d/"accounts.json",{"active":"oaiapp_test","profiles":{"oaiapp_test":{
                "client_id":"oaiapp_test","scopes":["openid"],"access_token":"a","expires_at":time.time()+600}}})
            with patch.object(auth,"request") as req:
                with self.assertRaises(auth.AuthError): auth.access(d,"oaiapp_test")
                req.assert_not_called()

class ProviderTest(unittest.TestCase):
    def test_sse_rejects_incomplete_failed_refused(self):
        with self.assertRaises(auth.AuthError): provider.consume(BytesIO(event({"type":"response.output_text.delta","delta":"{}"})))
        with self.assertRaises(auth.RequestError): provider.consume(BytesIO(event({"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}})))
        refusal=event({"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","status":"completed","content":[{"type":"refusal"}]}]}})
        with self.assertRaises(auth.AuthError): provider.consume(BytesIO(refusal))
        result,model,rid,usage=provider.consume(BytesIO(completed({"batch_id":"b","results":[]})))
        self.assertEqual((model,rid,usage["total_tokens"]),("test-model","resp_synthetic",160))

    def test_direct_handoff_requires_consent_and_persists_no_tokens(self):
        with tempfile.TemporaryDirectory() as tmp,tempfile.TemporaryDirectory() as credentials:
            root=Path(tmp).resolve();directory=Path(credentials)
            run=generate(root,pending_review=True)
            batch=export_batch(root,run,0,1,True)
            r=batch["records"][0]
            result=copy.deepcopy(next(iter(scan(root).artifacts["evaluations"].values()))["result"])
            if not r["ja"]: result["checks"]["translation"]="unknown"
            payload={"batch_id":batch["batch_id"],"results":[{"record_id":r["record_id"],"source_sha256":r["source_sha256"],"result":result}]}
            def fake(url,**kw):
                self.assertEqual(kw["token"],"synthetic-access")
                if url.endswith("/models"):
                    return {"models":[{"slug":"test-model","display_name":"Test","visibility":"list"},{"slug":"hidden","display_name":"Hidden","visibility":"hidden"}]}
                self.assertEqual(url,auth.RESOURCE+"/responses")
                self.assertFalse(kw["body"]["store"])
                self.assertTrue(kw["body"]["stream"])
                return BytesIO(completed(payload))
            with patch.object(auth,"access",return_value="synthetic-access"),patch.object(auth,"request",side_effect=fake) as req:
                with self.assertRaises(ValueError): provider.evaluate_batch(root,directory,batch["batch_id"],"test-model","oaiapp_test",False)
                req.assert_not_called()
                with self.assertRaises(auth.AuthError): provider.evaluate_batch(root,directory,batch["batch_id"],"hidden","oaiapp_test",True)
                paths=provider.evaluate_batch(root,directory,batch["batch_id"],"test-model","oaiapp_test",True)
            raw=paths[0].read_text()
            self.assertNotIn("synthetic-access",raw)
            ev=json.loads(raw)
            self.assertEqual(ev["metadata"]["mode"],"siwc_direct")
            self.assertEqual(ev["metadata"]["usage"]["total_tokens"],160)
            self.assertEqual(ev["status"],"review_required")
            self.assertEqual(len(group_imports(scan(root),batch["batch_id"])),1)
            self.assertFalse((root/"gold").exists())

if __name__=="__main__":
    unittest.main()
