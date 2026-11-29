"""Permission-gated RSS text and local transcript collection, deterministic mining.

Only explicitly approved feed text is retrieved. No article-page scraping,
YouTube downloading, or following links from feed entries.
"""
from __future__ import annotations
import argparse
from collections import Counter,defaultdict
from datetime import datetime,timezone
from html.parser import HTMLParser
import ipaddress
import json
from pathlib import Path
import re
import socket
from urllib.parse import urlsplit
from urllib.request import Request,build_opener,ProxyHandler,HTTPRedirectHandler
import xml.etree.ElementTree as ET

from dashboard.catalog import workspace,safe_bytes,HASH,scan
from pipeline.__main__ import canonical,digest,normalize,build
from pipeline.provider_import import put,json_obj
from pipeline.release import validate_collection

MAX_FEED=2*1024*1024
MAX_TEXT=100000
RIGHTS={"original","permission_confirmed","public_domain","licensed_processing"}
TOKEN=re.compile(r"[A-Za-z]+(?:['’][A-Za-z]+)?")
PATTERNS=(
    r"\b(?:figure|find|work|sort) out\b",
    r"\b(?:come up with|run into|bring up|put off|catch up on|pick up on)\b",
    r"\b(?:as far as I can tell|one possibility is that|it depends on|what if we|the evidence suggests that)\b",
    r"\b(?:draw a conclusion|raise a concern|reach a consensus|pose a threat|gain insight into|conduct an experiment)\b",
    r"\b(?:that makes sense|good point|fair enough|no worries|I see what you mean|I'm not sure I follow)\b",
    r"\b(?:let me know|keep me posted|get back to you|touch base|take care of|look into)\b",
    r"\b(?:to some extent|in the long run|in terms of|in light of|on the other hand|at the end of the day)\b",
)
STOP={"the","a","an","of","to","in","on","at","and","or","but","is","are","was","were","be","been","being","it","this","that","these","those","for","with","as","by","from","i","you","we","they","he","she","my","your","our","their"}
class Plain(HTMLParser):
    def __init__(self): super().__init__(convert_charrefs=True); self.parts=[]; self.hidden=0
    def handle_starttag(self,tag,attrs):
        if tag in ("script","style"): self.hidden+=1
        if tag in ("p","div","br","li"): self.parts.append(" ")
    def handle_endtag(self,tag):
        if tag in ("script","style"): self.hidden=max(0,self.hidden-1)
        if tag in ("p","div","li"): self.parts.append(" ")
    def handle_data(self,data):
        if not self.hidden: self.parts.append(data)
def plain(value):
    p=Plain();p.feed(value);return " ".join("".join(p.parts).split())

def url(value):
    if not isinstance(value,str): raise ValueError("Expected HTTPS URL")
    p=urlsplit(value)
    if p.scheme!="https" or not p.hostname or p.username or p.password or p.port not in (None,443) or p.fragment:
        raise ValueError("Only ordinary HTTPS URLs")
    return value

def validate_source(source):
    if not isinstance(source,dict) or set(source)!={"id","kind","url","rights","rights_note","approved"}:
        raise ValueError("Invalid source declaration")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",source["id"]) or source["kind"] not in ("rss","transcript","article_text"):
        raise ValueError("Invalid source")
    url(source["url"])
    if source["approved"] is not True or source["rights"] not in RIGHTS or not isinstance(source["rights_note"],str) or not source["rights_note"].strip():
        raise ValueError("Explicit processing permission and evidence required")
    return source

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): raise ValueError("Redirect not allowed")

def fetch(source):
    validate_source(source)
    if source["kind"]!="rss": raise ValueError("Only RSS may be fetched")
    host=urlsplit(source["url"]).hostname
    if any(not ipaddress.ip_address(x[4][0]).is_global for x in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)):
        raise ValueError("Nonpublic network address")
    opener=build_opener(ProxyHandler({}),NoRedirect())
    with opener.open(Request(source["url"],headers={"User-Agent":"ExpressionLab/0.6 (authorized RSS reader)","Accept":"application/rss+xml, application/atom+xml, application/xml, text/xml"}),timeout=20) as response:
        data=response.read(MAX_FEED+1)
    if len(data)>MAX_FEED: raise ValueError("Feed too large")
    return data

def feed_entries(raw):
    if len(raw)>MAX_FEED or re.search(br"<!\s*(?:DOCTYPE|ENTITY)",raw,re.I): raise ValueError("Unsafe feed")
    # UTF-8 only: do not accept alternate encodings that bypass XML declaration checks.
    root=ET.fromstring(raw.decode("utf-8-sig"))
    def local(tag): return tag.rsplit("}",1)[-1]
    def child(node,names):
        for name in names:
            for c in node:
                if local(c.tag)==name:
                    return "".join(c.itertext()),c.attrib
        return "",{}
    items=[]
    for node in root.iter():
        if local(node.tag) not in ("item","entry"): continue
        title,_=child(node,["title"])
        body,_=child(node,["encoded","content","description","summary"])
        link,attrs=child(node,["link"])
        link=attrs.get("href",link).strip()
        try: url(link)
        except ValueError: continue
        text=plain(body)
        if text and len(text)<=MAX_TEXT:
            items.append((link,plain(title),text))
        if len(items)>=50: break
    return items

def save_document(root,source,location,title,text):
    root=workspace(root);validate_source(source);url(location)
    if not isinstance(text,str) or not text.strip() or len(text)>MAX_TEXT: raise ValueError("Invalid document text")
    data={"source":source,"url":location,"title":str(title)[:500],"text":text.strip()}
    blob=canonical(data);key=digest(blob)
    put(root,"documents",key,"document.json",blob)
    return key

def collect(root,sources,fetcher=fetch):
    root=workspace(root)
    if not isinstance(sources,list) or not sources: raise ValueError("Source list required")
    for source in sources: validate_source(source)
    if len({s["id"] for s in sources})!=len(sources): raise ValueError("Duplicate source IDs")
    report=[]
    for s in sources:
        if s["kind"]!="rss": continue
        try:
            ids=[save_document(root,s,link,title,text) for link,title,text in feed_entries(fetcher(s))]
            report.append({"source_id":s["id"],"documents":sorted(set(ids)),"state":"ok"})
        except (ValueError,OSError,ET.ParseError,UnicodeError):
            report.append({"source_id":s["id"],"documents":[],"state":"failed"})
    return report

def documents(root):
    root=workspace(root);folder=root/"documents"
    if not folder.exists(): return {}
    if folder.is_symlink() or not folder.is_dir(): raise ValueError("Invalid documents layer")
    out={}
    for p in sorted(folder.iterdir()):
        if not HASH.fullmatch(p.name): continue
        data=json_obj(safe_bytes(root,p/"document.json"))
        if digest(canonical(data))!=p.name: raise ValueError("Document hash mismatch")
        validate_source(data["source"])
        out[p.name]=data
    return out

def mine(docs,min_documents=2,limit=500):
    if type(min_documents) is not int or min_documents<2 or type(limit) is not int or not 1<=limit<=2000:
        raise ValueError("Invalid mining configuration")
    hits=defaultdict(dict)
    for did,doc in sorted(docs.items()):
        text=doc["text"]
        def add(start,end,method):
            surface=text[start:end]
            phrase=normalize(surface)
            if len(phrase)>100: return
            entry=hits[phrase].setdefault((did,start,end),{"document_id":did,"start":start,"end":end,"methods":set()})
            entry["methods"].add(method)
        for pattern in PATTERNS:
            for m in re.finditer(pattern,text,re.I): add(m.start(),m.end(),"pattern")
        tokens=list(TOKEN.finditer(text))
        for i in range(len(tokens)):
            for n in (2,3,4):
                part=tokens[i:i+n]
                if len(part)!=n or normalize(part[0].group()) in STOP or normalize(part[-1].group()) in STOP: continue
                if any(not text[a.end():b.start()].isspace() for a,b in zip(part,part[1:])): continue
                add(part[0].start(),part[-1].end(),"ngram")
    candidates=[]
    for phrase,items in hits.items():
        origins=list(items.values())
        # Count distinct URLs, not content revisions of the same article.
        diversity=len({docs[o["document_id"]]["url"] for o in origins})
        matched=any("pattern" in o["methods"] for o in origins)
        if not matched and diversity<min_documents: continue
        evidence=[{**o,"methods":sorted(o["methods"])} for o in origins]
        candidates.append({"id":digest(phrase.encode()),"phrase":phrase,"document_count":diversity,
                           "occurrence_count":len(origins),"pattern_match":matched,"evidence":evidence[:30],
                           "evidence_truncated":len(evidence)>30})
    candidates.sort(key=lambda c:(-int(c["pattern_match"]),-c["document_count"],-c["occurrence_count"],c["phrase"]))
    return candidates[:limit]

def save_mining(root,min_documents=2,limit=500):
    root=workspace(root);docs=documents(root)
    data={"document_ids":sorted(docs),"min_documents":min_documents,"limit":limit,
          "code_sha256":digest(Path(__file__).read_bytes()),"candidates":mine(docs,min_documents,limit)}
    blob=canonical(data);return put(root,"mining",digest(blob),"candidates.json",blob)

def mining_runs(root):
    root=workspace(root);out={}
    folder=root/"mining"
    if not folder.exists(): return out
    if folder.is_symlink() or not folder.is_dir(): raise ValueError("Invalid mining layer")
    for p in sorted(folder.iterdir()):
        if not HASH.fullmatch(p.name): continue
        data=json_obj(safe_bytes(root,p/"candidates.json"))
        if digest(canonical(data))!=p.name: raise ValueError("Mining hash mismatch")
        out[p.name]=data
    return out

def known_ids(root):
    # Bronze manifests are the durable ledger; exporting again cannot create new source IDs.
    c=scan(root)
    if any(e["layer"]=="bronze" for e in c.errors): raise ValueError("Inspect corrupt Bronze before export")
    return {row[2] for payload in c.artifacts["bronze"].values() if payload["source"].startswith("mining:")
            for sheet in payload["sheets"] for row in sheet["rows"] if len(row)>=4}

def promote(root,mining_id,ids,confirmed=False,base=None):
    if confirmed is not True: raise ValueError("Confirm candidates before promotion")
    root=workspace(root)
    if not isinstance(ids,list) or not ids or len(ids)!=len(set(ids)) or len(ids)>100: raise ValueError("Select 1–100 unique candidates")
    # Serialize promotion so multiple dashboard sessions cannot create duplicate candidates.
    import fcntl,os
    parent=root/"operations";parent.mkdir(mode=0o700,exist_ok=True)
    if parent.is_symlink() or not parent.is_dir(): raise ValueError("Invalid operations directory")
    fd=os.open(parent/"mining.lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        report=mining_runs(root)[mining_id];docs=documents(root)
        selected={c["id"]:c for c in report["candidates"]}
        if not set(ids)<=set(selected): raise ValueError("Unknown candidates")
        already=known_ids(root)
        existing={normalize(r["phrase"]) for r in validate_collection(base)["records"]} if base is not None else set()
        rows=[]
        for cid in sorted(ids):
            c=selected[cid]
            if cid in already or c["phrase"] in existing: continue
            if cid!=digest(c["phrase"].encode()) or not c["evidence"]: raise ValueError("Invalid candidate identity or evidence")
            for e in c["evidence"]:
                if e["document_id"] not in report["document_ids"]: raise ValueError("Evidence outside mining input")
                doc=docs[e["document_id"]]
                if not 0<=e["start"]<e["end"]<=len(doc["text"]): raise ValueError("Invalid evidence offsets")
                if normalize(doc["text"][e["start"]:e["end"]])!=c["phrase"]: raise ValueError("Evidence mismatch")
            rows.append([c["phrase"],"",cid,mining_id])
        if not rows: raise ValueError("No new candidates")
        payload={"source":"mining:"+mining_id,"sheets":[{"name":"語彙","start_row":1,"rows":rows}]}
        blob=canonical(payload);snapshot_id=digest(blob)
        path=put(root,"bronze",snapshot_id,"snapshot.json",blob)
        return path
    finally: os.close(fd)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--workspace",required=True)
    sub=p.add_subparsers(dest="command",required=True)
    c=sub.add_parser("collect");c.add_argument("--sources",required=True);c.add_argument("--confirm-network",action="store_true")
    d=sub.add_parser("document");d.add_argument("--source",required=True);d.add_argument("--url",required=True);d.add_argument("--title",default="");d.add_argument("--text",required=True);d.add_argument("--confirm-rights",action="store_true")
    sub.add_parser("mine")
    m=sub.add_parser("promote");m.add_argument("--mining-id",required=True);m.add_argument("--candidate-id",action="append",required=True);m.add_argument("--confirm",action="store_true")
    a=p.parse_args();root=workspace(a.workspace)
    if a.command=="collect":
        if not a.confirm_network: p.error("Explicit network permission required")
        registry=json_obj(Path(a.sources).read_bytes())
        report=collect(root,registry["sources"])
        data={"at":datetime.now(timezone.utc).isoformat(),"results":report}
        blob=canonical(data);put(root,"collection_runs",digest(blob),"report.json",blob)
        print(json.dumps(report))
        if any(r["state"]=="failed" for r in report): return 1
    elif a.command=="document":
        if not a.confirm_rights: p.error("Explicit processing permission required")
        print(save_document(root,json_obj(Path(a.source).read_bytes()),a.url,a.title,Path(a.text).read_text(encoding="utf-8")))
    elif a.command=="mine": print(save_mining(root))
    else: print(promote(root,a.mining_id,a.candidate_id,a.confirm))
    return 0
if __name__=="__main__": raise SystemExit(main())
