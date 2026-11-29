"""Official Sign in with ChatGPT open-source OAuth client.

Local, single-user installations only. No API keys, nonpublic endpoints or
implicit billing fallback. Credentials never enter the workspace or UI.
"""
from __future__ import annotations
import argparse
import base64
from contextlib import contextmanager
import fcntl
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler,HTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import stat
import tempfile
import time
from urllib.parse import urlencode,urlsplit,parse_qs
from urllib.request import Request,build_opener,ProxyHandler,HTTPRedirectHandler
from urllib.error import HTTPError,URLError
import uuid
import webbrowser

ISSUER="https://auth.openai.com"
AUTHORIZE=ISSUER+"/api/accounts/authorize"
TOKEN=ISSUER+"/api/accounts/oauth/token"
JWKS=ISSUER+"/.well-known/jwks.json"
DISCOVERY=ISSUER+"/.well-known/openid-configuration"
RESOURCE="https://api.openai.com/v1"
SCOPES="openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
REQUIRED={"resource.invoke","chatgpt.tokens.use.direct"}
APP_NAME="Expression Lab"
CLIENT=re.compile(r"oaiapp_[A-Za-z0-9_-]+")
MAX_BYTES=4*1024*1024

class AuthError(RuntimeError):
    pass

class RequestError(AuthError):
    def __init__(self,status,code="unknown_error",request_id=None):
        self.status=status
        self.code=code if isinstance(code,str) and re.fullmatch(r"[a-zA-Z0-9_.-]{1,120}",code) else "unknown_error"
        self.request_id=request_id if isinstance(request_id,str) and re.fullmatch(r"[a-zA-Z0-9_.-]{1,160}",request_id) else None
        super().__init__(f"HTTP {status}: {self.code}")

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise AuthError("Unexpected redirect")

def request(url,*,form=None,body=None,token=None,stream=False):
    # Only fixed official HTTPS origins; never send credentials through env proxies.
    p=urlsplit(url)
    if p.scheme!="https" or p.netloc not in ("auth.openai.com","api.openai.com"):
        raise AuthError("Unexpected endpoint")
    headers={"Accept":"text/event-stream" if stream else "application/json"}
    data=None
    if form is not None:
        data=urlencode(form).encode()
        headers["Content-Type"]="application/x-www-form-urlencoded"
    if body is not None:
        data=json.dumps(body,ensure_ascii=False,allow_nan=False).encode()
        headers["Content-Type"]="application/json"
    if token is not None: headers["Authorization"]="Bearer "+token
    opener=build_opener(ProxyHandler({}),NoRedirect())
    try:
        response=opener.open(Request(url,data=data,headers=headers),timeout=120 if stream else 30)
    except HTTPError as exc:
        try:
            d=json.loads(exc.read(65536))
            err=d.get("error",{})
            code=err.get("code") if isinstance(err,dict) else err
        except Exception: code="unknown_error"
        rid=exc.headers.get("x-request-id")
        exc.close()
        raise RequestError(exc.code,code,rid) from None
    except (URLError,TimeoutError):
        raise AuthError("Connection failed") from None
    if stream: return response
    with response:
        raw=response.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES: raise AuthError("Response too large")
        return json.loads(raw) if raw else {}

def config_dir():
    from dashboard.catalog import REPO
    p=Path.home()/".config"/"expression-lab-siwc"
    p.parent.mkdir(mode=0o700,exist_ok=True)
    p.mkdir(mode=0o700,exist_ok=True)
    if p.resolve()!=p or not p.is_dir() or p==REPO or REPO in p.parents:
        raise AuthError("Unsafe credential directory")
    if p.stat().st_uid!=os.getuid() or stat.S_IMODE(p.stat().st_mode)&0o077:
        raise AuthError("Credential directory must be owner-only (0700)")
    return p

def read_private(path):
    if not path.exists() and not path.is_symlink(): return None
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,"rb") as f:
        info=os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or stat.S_IMODE(info.st_mode)&0o077:
            raise AuthError("Credential file must be owner-only")
        raw=f.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES: raise AuthError("Credential file too large")
        return json.loads(raw)

def write_private(path,value):
    fd,name=tempfile.mkstemp(dir=path.parent,prefix=".credentials-")
    try:
        with os.fdopen(fd,"w",encoding="utf-8") as f:
            json.dump(value,f,ensure_ascii=False,allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        Path(name).unlink(missing_ok=True)

@contextmanager
def locked(directory):
    fd=os.open(directory/"session.lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        yield
    finally: os.close(fd)

def registry(directory):
    return read_private(directory/"accounts.json") or {"active":None,"profiles":{}}

def host(directory):
    path=directory/"host.json"
    value=read_private(path)
    if value is None:
        value={"id":"urn:uuid:"+str(uuid.uuid4())}
        write_private(path,value)
    return value["id"]

def b64(data): return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

def transaction():
    verifier=secrets.token_urlsafe(48)
    return {"state":secrets.token_urlsafe(32),"nonce":secrets.token_urlsafe(32),
            "verifier":verifier,"challenge":b64(hashlib.sha256(verifier.encode()).digest())}

def authorization_url(tx,redirect,host_id,profile=None):
    params={"client_id":profile["client_id"] if profile else "dynamic_agent_client",
            "ext_agent_host_id":host_id,"response_type":"code","redirect_uri":redirect,
            "scope":SCOPES,"resource":RESOURCE,"state":tx["state"],"nonce":tx["nonce"],
            "code_challenge_method":"S256","code_challenge":tx["challenge"]}
    if profile:
        if profile.get("id_token"): params["id_token_hint"]=profile["id_token"]
    else: params["agent_name_hint"]=APP_NAME
    return AUTHORIZE+"?"+urlencode(params)

def parse_callback(path,tx,old_client=None):
    p=urlsplit(path)
    if p.path!="/auth/callback": raise AuthError("Unexpected callback path")
    q=parse_qs(p.query,keep_blank_values=True)
    if any(len(v)!=1 for v in q.values()): raise AuthError("Duplicate callback parameters")
    if not hmac.compare_digest(q.get("state",[""])[0],tx["state"]):
        raise AuthError("Invalid callback state")
    if "error" in q: raise AuthError("Consent declined or authorization failed")
    client=q.get("client_id",[old_client])[0]
    if not isinstance(client,str) or not CLIENT.fullmatch(client) or (old_client and old_client!=client):
        raise AuthError("Invalid issued client ID")
    code=q.get("code",[""])[0]
    if not code: raise AuthError("Missing authorization code")
    return client,code

def browser_callback(tx,host_id,profile=None,timeout=180):
    result={}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def do_GET(self):
            if urlsplit(self.path).path!="/auth/callback":
                self.send_error(404)
                return
            try:
                result["value"]=parse_callback(self.path,tx,profile["client_id"] if profile else None)
                self.send_response(200)
                message=b"Authorization callback received. Return to Expression Lab terminal."
            except AuthError:
                query=parse_qs(urlsplit(self.path).query,keep_blank_values=True)
                if query.get("state")==[tx["state"]] and "error" in query:
                    result["declined"]=True
                # Wrong state or duplicate requests cannot consume the active transaction.
                self.send_response(400)
                message=b"Invalid or declined authorization callback. Restart sign-in if needed."
            self.send_header("Content-Type","text/plain; charset=utf-8")
            self.send_header("Cache-Control","no-store")
            self.send_header("Referrer-Policy","no-referrer")
            self.end_headers()
            self.wfile.write(message)
    with HTTPServer(("127.0.0.1",0),Handler) as server:
        redirect=f"http://127.0.0.1:{server.server_port}/auth/callback"
        url=authorization_url(tx,redirect,host_id,profile)
        if not webbrowser.open(url):
            raise AuthError("Could not open system browser")
        server.timeout=1
        until=time.monotonic()+timeout
        while not result and time.monotonic()<until: server.handle_request()
    if result.get("declined"): raise AuthError("Authorization declined")
    if "value" not in result: raise AuthError("Authorization callback timed out")
    return (*result["value"],redirect)

def verify_id(id_token,client,nonce,access_token,jwks):
    # PyJWT handles signature and standard claim validation. Pin issuer and algorithm.
    import jwt
    try:
        header=jwt.get_unverified_header(id_token)
        if header.get("alg")!="RS256" or not header.get("kid"): raise ValueError("Invalid JWT header")
        keys=[k for k in jwks["keys"] if k.get("kid")==header["kid"] and k.get("kty")=="RSA"
              and k.get("use","sig")=="sig" and k.get("alg","RS256")=="RS256"]
        if len(keys)!=1: raise ValueError("Unexpected signing key")
        key=jwt.PyJWK.from_dict(keys[0],algorithm="RS256").key
        claims=jwt.decode(id_token,key,algorithms=["RS256"],issuer=ISSUER,audience=client,
                          options={"require":["sub","exp","iat","nonce"]},leeway=5)
        if not isinstance(claims["nonce"],str) or not hmac.compare_digest(claims["nonce"],nonce):
            raise ValueError("Nonce mismatch")
        if not isinstance(claims["sub"],str) or not claims["sub"]: raise ValueError("Missing subject")
        if claims.get("azp",client)!=client: raise ValueError("Authorized party mismatch")
        if isinstance(claims["aud"],list) and len(claims["aud"])>1 and claims.get("azp")!=client:
            raise ValueError("Ambiguous audience")
        if "at_hash" in claims and claims["at_hash"]!=b64(hashlib.sha256(access_token.encode()).digest()[:16]):
            raise ValueError("Access token hash mismatch")
        return claims
    except Exception:
        raise AuthError("ID token verification failed") from None

def token_fields(response,previous=None):
    if str(response.get("token_type","")).lower()!="bearer": raise AuthError("Unsupported token type")
    access=response.get("access_token")
    expires=response.get("expires_in")
    if not isinstance(access,str) or not access or type(expires) not in (int,float) or not 0<expires<=86400*7:
        raise AuthError("Invalid token response")
    scope=response.get("scope")
    if scope is None and previous is not None: scopes=previous["scopes"]
    elif isinstance(scope,str): scopes=scope.split()
    else: scopes=[]
    refresh=response.get("refresh_token",previous.get("refresh_token") if previous else None)
    if refresh is not None and not isinstance(refresh,str): raise AuthError("Invalid refresh token")
    return {"access_token":access,"refresh_token":refresh,"scopes":sorted(set(scopes)),
            "expires_at":time.time()+expires}

def sign_in(directory,new=False):
    with locked(directory):
        reg=registry(directory)
        previous=None if new else reg["profiles"].get(reg["active"])
        tx=transaction()
        host_id=host(directory)
        client,code,redirect=browser_callback(tx,host_id,previous)
        result=request(TOKEN,form={"grant_type":"authorization_code","client_id":client,"code":code,
                                  "code_verifier":tx["verifier"],"redirect_uri":redirect,"resource":RESOURCE})
        fields=token_fields(result)
        claims=verify_id(result.get("id_token"),client,tx["nonce"],fields["access_token"],request(JWKS))
        if previous and (previous["client_id"]!=client or previous["subject"]!=claims["sub"]):
            raise AuthError("Returning account identity changed")
        existing=reg["profiles"].get(client)
        if existing and existing["subject"]!=claims["sub"]: raise AuthError("Client identity conflict")
        reg["profiles"][client]={"client_id":client,"subject":claims["sub"],"email":claims.get("email",""),
                                 "id_token":result["id_token"],**fields}
        reg["active"]=client
        write_private(directory/"accounts.json",reg)
        return REQUIRED<=set(fields["scopes"])

def active_status(directory):
    reg=registry(directory)
    p=reg["profiles"].get(reg["active"])
    if not p: return None
    return {"client_id":p["client_id"],"email":p.get("email",""),"sharing":REQUIRED<=set(p.get("scopes",[])),
            "connected":bool(p.get("access_token"))}

def access(directory,expected_client):
    # Caller holds lock, so refresh token rotation and sign-out cannot race.
    reg=registry(directory)
    p=reg["profiles"].get(reg["active"])
    if not p or p["client_id"]!=expected_client or not REQUIRED<=set(p.get("scopes",[])) or not p.get("access_token"):
        raise AuthError("Sign in and grant ChatGPT plan usage")
    if p["expires_at"]<=time.time()+60:
        if not p.get("refresh_token"): raise AuthError("Sign in again")
        result=request(TOKEN,form={"grant_type":"refresh_token","client_id":p["client_id"],
                                  "refresh_token":p["refresh_token"],"resource":RESOURCE})
        fields=token_fields(result,p)
        # Retain original verified ID token as hint; do not trust unverified identity updates.
        p.update(fields)
        write_private(directory/"accounts.json",reg)
        if not REQUIRED<=set(p["scopes"]): raise AuthError("Plan usage permission no longer granted")
    return p["access_token"]

def sign_out(directory):
    with locked(directory):
        reg=registry(directory)
        p=reg["profiles"].get(reg["active"])
        if not p: return True
        confirmed=not bool(p.get("refresh_token") or p.get("access_token"))
        if p.get("refresh_token"):
            try:
                endpoint=request(DISCOVERY)["revocation_endpoint"]
                if urlsplit(endpoint).netloc!="auth.openai.com" or urlsplit(endpoint).scheme!="https":
                    raise AuthError("Unexpected revocation endpoint")
                request(endpoint,form={"token":p["refresh_token"],"token_type_hint":"refresh_token","client_id":p["client_id"]})
                confirmed=True
            except (AuthError,OSError,ValueError,KeyError): confirmed=False
        for k in ("access_token","refresh_token","id_token","expires_at","scopes"): p.pop(k,None)
        write_private(directory/"accounts.json",reg)
        return confirmed

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest="command",required=True)
    s=sub.add_parser("login");s.add_argument("--new",action="store_true")
    sub.add_parser("accounts")
    u=sub.add_parser("use");u.add_argument("client_id")
    sub.add_parser("logout")
    a=p.parse_args()
    try:
        directory=config_dir()
        if a.command=="login":
            print("Opening browser for official authorization. No tokens will be printed.")
            print("Plan usage enabled." if sign_in(directory,a.new) else "Signed in, but plan usage not granted.")
        elif a.command=="accounts":
            reg=registry(directory)
            for k,v in reg["profiles"].items():
                print(("* " if k==reg["active"] else "  ")+k+" "+str(v.get("email","")))
        elif a.command=="use":
            with locked(directory):
                reg=registry(directory)
                if a.client_id not in reg["profiles"]: raise AuthError("Unknown account")
                reg["active"]=a.client_id
                write_private(directory/"accounts.json",reg)
        else:
            print("Signed out." if sign_out(directory) else "Local tokens cleared; remote revocation unconfirmed. Disconnect in ChatGPT Settings.")
    except (AuthError,OSError,ValueError,KeyError,ImportError):
        print("Sign-in operation failed. Check configuration, permissions and account access.",file=__import__("sys").stderr)
        return 1
    return 0

if __name__=="__main__":
    raise SystemExit(main())
