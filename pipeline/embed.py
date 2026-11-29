"""Local multilingual embeddings, frozen score artifacts, and alignment candidates."""
from __future__ import annotations
import argparse
import importlib.metadata
import math
from pathlib import Path
import platform

from pipeline.__main__ import canonical, digest, private_workspace, read_json, text, validate_snapshot, write_once
from pipeline.align import proposals

def bilingual_rows(payload, sheet_name):
    validate_snapshot(payload)
    sheet = next((s for s in payload["sheets"] if s["name"] == sheet_name), None)
    if sheet is None:
        raise ValueError("Sheet not found")
    en, ja = [], []
    for row, cells in enumerate(sheet["rows"], sheet["start_row"]):
        a = text(cells[0]) if cells else ""
        b = text(cells[1]) if len(cells)>1 else ""
        if (a.casefold(), b.casefold()) in {("英語","日本語"),("english","japanese")}:
            continue
        if a: en.append((row, a))
        if b: ja.append((row, b))
    if not en or not ja:
        raise ValueError("Both languages must have at least one row")
    return en, ja

def model_fingerprint(path):
    path = Path(path).resolve(strict=True)
    if not path.is_dir():
        raise ValueError("Model must be a local directory")
    files = []
    for f in sorted(path.rglob("*")):
        if f.is_file():
            import hashlib
            h = hashlib.sha256()
            with f.open("rb") as stream:
                for block in iter(lambda: stream.read(1024*1024), b""):
                    h.update(block)
            files.append([f.relative_to(path).as_posix(), h.hexdigest()])
    if not files:
        raise ValueError("Empty model directory")
    return digest(canonical(files))

def make_scores(payload, sheet_name, encoder, metadata, batch_size=32, matrix_fn=None):
    en, ja = bilingual_rows(payload, sheet_name)
    vectors = encoder([s for _,s in en+ja], batch_size)
    if len(vectors) != len(en)+len(ja):
        raise ValueError("Unexpected embedding count")
    def unit(v):
        v = [float(x) for x in v]
        if not v or any(not math.isfinite(x) for x in v):
            raise ValueError("Invalid embedding")
        norm = math.sqrt(sum(x*x for x in v))
        if norm == 0: raise ValueError("Zero embedding")
        return [x/norm for x in v]
    vectors = [unit(v) for v in vectors]
    if len({len(v) for v in vectors}) != 1:
        raise ValueError("Embedding dimension mismatch")
    # Rounded frozen scores make the subsequent alignment replayable.
    if matrix_fn is None:
        scores = [[round(max(-1.0,min(1.0,sum(x*y for x,y in zip(a,b)))),6)
                   for b in vectors[len(en):]] for a in vectors[:len(en)]]
    else:
        scores = matrix_fn(vectors[:len(en)],vectors[len(en):])
    # Semantic near-neighbors are candidates for comparison, never automatic merges.
    english_vectors=vectors[:len(en)]
    neighbors=[]
    if matrix_fn is not None:
        same=matrix_fn(english_vectors,english_vectors)
    else:
        same=[[round(max(-1.0,min(1.0,sum(x*y for x,y in zip(a,b)))),6) for b in english_vectors] for a in english_vectors]
    seen=set()
    for i, row in enumerate(same):
        top=sorted(((score,j) for j,score in enumerate(row) if j!=i and score>=0.80), key=lambda x:(-x[0],x[1]))[:5]
        for score,j in top:
            pair=tuple(sorted((i,j)))
            if pair not in seen:
                seen.add(pair)
                neighbors.append({"english_rows":[en[pair[0]][0],en[pair[1]][0]],"similarity":score,"status":"review_required"})
    neighbors.sort(key=lambda item:(-item["similarity"],item["english_rows"]))
    return {"snapshot_id":digest(canonical(payload)), "sheet":sheet_name,
            "english_rows":[r for r,_ in en], "japanese_rows":[r for r,_ in ja],
            "scores":scores, "metadata":metadata, "batch_size":batch_size,
            "semantic_neighbors":neighbors,"neighbor_threshold":0.80,"neighbor_top_k":5}

def local_scores(payload, sheet_name, model_dir, batch_size=32):
    import torch
    import numpy as np
    from sentence_transformers import SentenceTransformer
    model_dir = Path(model_dir).resolve(strict=True)
    before = model_fingerprint(model_dir)
    torch.manual_seed(0)
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    model = SentenceTransformer(str(model_dir), device="cpu", local_files_only=True, trust_remote_code=False)
    model.eval()
    metadata = {"model_sha256":before, "device":"cpu", "seed":0, "threads":1,
                "python":platform.python_version(), "platform":platform.platform(),
                "packages":{name:importlib.metadata.version(name) for name in
                 ("torch","numpy","sentence-transformers","transformers","tokenizers")},
                "algorithm_sha256":digest(Path(__file__).read_bytes())}
    def encode(strings, batch):
        with torch.inference_mode():
            return model.encode(strings, batch_size=batch, show_progress_bar=False,
                                convert_to_numpy=True).astype(np.float64).tolist()
    def matrix(a,b):
        return np.round(np.clip(np.asarray(a,dtype=np.float64) @ np.asarray(b,dtype=np.float64).T,-1,1),6).tolist()
    output = make_scores(payload, sheet_name, encode, metadata, batch_size, matrix)
    if model_fingerprint(model_dir) != before:
        raise ValueError("Model changed during inference")
    return output

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True)
    p.add_argument("--snapshot",required=True)
    p.add_argument("--sheet",default="暗唱例文",choices=["暗唱例文"])
    p.add_argument("--model-dir",required=True)
    p.add_argument("--batch-size",type=int,default=32)
    p.add_argument("--threshold",type=float,default=0.65)
    args=p.parse_args()
    if args.batch_size<1: p.error("batch size must be positive")
    root=private_workspace(args.workspace)
    scores=local_scores(read_json(args.snapshot),args.sheet,args.model_dir,args.batch_size)
    blob=canonical(scores)
    path=root/"embedding"/digest(blob)/"scores.json"
    write_once(path,blob)
    result=proposals(scores,args.threshold)
    result["snapshot_id"]=scores["snapshot_id"]
    result["sheet"]=scores["sheet"]
    from pipeline import align
    result["algorithm_sha256"]=digest(Path(align.__file__).read_bytes())
    out=canonical(result)
    dest=root/"alignment"/digest(out)/"proposals.json"
    write_once(dest,out)
    print(path)
    print(dest)

if __name__=="__main__":
    main()
