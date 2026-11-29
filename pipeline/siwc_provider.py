"""Direct, explicitly authorized ChatGPT-plan evaluation via public Responses API."""
from __future__ import annotations
import json
import re
import time

from pipeline import siwc_auth as auth
from pipeline.provider_import import export_batch,load_batch,import_results,json_obj
from pipeline.__main__ import canonical,digest
from dashboard.catalog import workspace

LIMIT=5
MAX_STREAM=16*1024*1024

def available_models(token):
    data=auth.request(auth.RESOURCE+"/models",token=token)
    choices={}
    for m in data["models"]:
        if m.get("visibility")=="list" and isinstance(m.get("slug"),str) and isinstance(m.get("display_name"),str):
            choices[m["slug"]]=m["display_name"]
    return choices

def models(directory,expected_client):
    with auth.locked(directory):
        return available_models(auth.access(directory,expected_client))

def consume(stream):
    """Parse SSE frames and require the explicit completed terminal event."""
    chunks=[]
    size=0
    start=time.monotonic()
    for raw in stream:
        size+=len(raw)
        if size>MAX_STREAM or time.monotonic()-start>300:
            raise auth.AuthError("Inference stream exceeded limit")
        line=raw.decode("utf-8").rstrip("\r\n")
        if line.startswith("data:"):
            chunks.append(line[5:].lstrip(" "))
            continue
        if line or not chunks: continue
        body="\n".join(chunks)
        chunks=[]
        if body=="[DONE]": break
        event=json_obj(body)
        kind=event.get("type")
        if kind in ("response.failed","response.incomplete","error"):
            err=event.get("response",{}).get("error") or event.get("error") or {}
            raise auth.RequestError(0,err.get("code",kind))
        if kind!="response.completed": continue
        result=event.get("response")
        if not isinstance(result,dict) or result.get("status")!="completed" or result.get("error"):
            raise auth.AuthError("Invalid completion")
        text=[]
        for item in result.get("output",[]):
            if item.get("type")=="reasoning": continue
            if item.get("type")!="message" or item.get("role")!="assistant" or item.get("status")!="completed":
                raise auth.AuthError("Unexpected response output")
            for part in item.get("content",[]):
                if part.get("type")!="output_text" or not isinstance(part.get("text"),str):
                    raise auth.AuthError("Refusal or unexpected content")
                text.append(part["text"])
        if not text: raise auth.AuthError("No output text")
        model=result.get("model")
        rid=result.get("id")
        if not isinstance(model,str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,120}",model) or not isinstance(rid,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}",rid):
            raise auth.AuthError("Invalid response identity")
        usage=result.get("usage") or {}
        counts={k:usage[k] for k in ("input_tokens","output_tokens","total_tokens") if type(usage.get(k)) is int and usage[k]>=0}
        return json_obj("".join(text)),model,rid,counts
    raise auth.AuthError("Stream ended before completion")

def request_body(batch,model):
    # Minimal documented Responses API fields. Validate JSON locally; do not
    # assume the selected plan/model supports all Structured Outputs options.
    prompt=canonical(batch).decode()
    return {"model":model,"input":[{"role":"user","content":prompt}],"store":False,"stream":True}

def evaluate_batch(root,directory,batch_id,model,expected_client,confirmed=False):
    if confirmed is not True:
        raise ValueError("Explicit permission to send the exact batch and use plan quota required")
    root=workspace(root)
    batch=load_batch(root,batch_id)
    if len(batch["records"])>LIMIT: raise ValueError("Direct evaluation is limited to five records")
    with auth.locked(directory):
        token=auth.access(directory,expected_client)
        if model not in available_models(token): raise auth.AuthError("Model unavailable for selected account")
        body=request_body(batch,model)
        start=time.monotonic()
        with auth.request(auth.RESOURCE+"/responses",body=body,token=token,stream=True) as stream:
            result,returned_model,rid,usage=consume(stream)
        meta={"requested_model":model,"response_id":rid,"usage":usage,
              "request_sha256":digest(canonical(body)),"elapsed_ms":round((time.monotonic()-start)*1000)}
        return import_results(root,batch_id,result,"chatgpt",returned_model,True,direct_metadata=meta)
