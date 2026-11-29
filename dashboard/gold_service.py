"""Prepare an audited local Gold candidate from explicitly selected reviews."""
from dashboard.catalog import scan,workspace
from pipeline.__main__ import canonical,digest
from pipeline.provider_import import put
from pipeline.release import release,validate_collection

def prepare(root,base,review_ids,confirmed=False):
    if confirmed is not True: raise ValueError("Confirm base and selected approvals")
    root=workspace(root);validate_collection(base)
    if not isinstance(review_ids,list) or not review_ids or len(set(review_ids))!=len(review_ids):
        raise ValueError("Select unique approvals")
    c=scan(root)
    if any(e["layer"] in ("silver","evaluations","reviews","gold") for e in c.errors):
        raise ValueError("Resolve integrity errors before release")
    pairs=[]
    by_hash={digest(canonical(e)):e for e in c.artifacts["evaluations"].values()}
    all_reviews=list(c.artifacts["reviews"].values())
    for rid in review_ids:
        r=c.artifacts["reviews"][rid]
        if r["decision"]!="approve": raise ValueError("Not an approval")
        e=by_hash[r["evaluation_sha256"]]
        if len([x for x in all_reviews if x["record_id"]==r["record_id"] and
                (x["decision"]=="approve" or x["evaluation_sha256"]==r["evaluation_sha256"])])!=1:
            raise ValueError("Conflicting review")
        if not any(q["evaluation"]==e and q["state"]=="承認済み"
                   for run in c.artifacts["silver"] for q in c.review_queue(run)):
            raise ValueError("Missing verified Silver source")
        pairs.append((e,r))
    collection,audit=release(base,pairs)
    public=canonical(collection)
    from pathlib import Path
    from pipeline import release as release_module
    manifest={"base_sha256":digest(canonical(base)),"public_sha256":digest(public),
              "release_code_sha256":digest(Path(release_module.__file__).read_bytes()),
              "added":len(audit),"audit":audit,"local_only":True,
              "synthetic_workspace":any(x["source"]=="synthetic" for x in c.artifacts["bronze"].values())}
    blob=canonical(manifest);key=digest(blob)
    put(root,"gold",key,"conversation.json",public)
    return put(root,"gold",key,"private_manifest.json",blob)
