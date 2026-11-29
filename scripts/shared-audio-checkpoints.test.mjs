import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {plan,hash,empty} from "./shared-audio-plan.mjs";
import {SHARDS,planId,shardJobs,assemble,readManifest,writeManifest} from "./shared-audio-checkpoints.mjs";
test("every public clip belongs to exactly one deterministic shard",()=>{
 const jobs=plan(),shards=Array.from({length:SHARDS},(_,i)=>shardJobs(jobs,i));
 assert.equal(new Set(shards.flat().map(j=>j.key)).size,jobs.length);
 assert.equal(shards.flat().length,jobs.length);
 assert.ok(Math.max(...shards.map(s=>s.length))-Math.min(...shards.map(s=>s.length))<=1);
 assert.match(planId(),/^[0-9a-f]{64}$/);
 assert.deepEqual(shardJobs(jobs,3),shardJobs(jobs,3));
 assert.throws(()=>shardJobs(jobs,8));
});
test("checkpoint assembly preserves approved clips, rejects corrupt and incomplete release",()=>{
 const root=mkdtempSync(join(tmpdir(),"shared-audio-test-"));
 try{
  const jobs=plan().slice(0,3);
  const a=join(root,"approved"),b=join(root,"checkpoint"),out=join(root,"assembled");
  function seed(dir,items){
   const m=empty();mkdirSync(join(dir,"clips"),{recursive:true});
   for(const [job,value] of items){const bytes=Buffer.alloc(256,value);writeFileSync(join(dir,"clips",job.key+".mp3"),bytes);m.entries[job.key]={bytes:bytes.length,sha256:hash(bytes),duration:1};}
   writeManifest(dir,m);
  }
  seed(a,[[jobs[0],1]]);seed(b,[[jobs[0],2],[jobs[1],3]]);
  const partial=assemble(jobs,[a,b],out,{strict:true});
  assert.equal(partial.available,2);assert.equal(partial.complete,false);
  assert.equal(readFileSync(join(out,"clips",jobs[0].key+".mp3"))[0],1);
  assert.throws(()=>assemble(jobs,[a,b],out,{strict:true,complete:true}),/Incomplete/);
  seed(b,[[jobs[1],3],[jobs[2],4]]);
  assert.equal(assemble(jobs,[a,b],out,{strict:true,complete:true}).complete,true);
  writeFileSync(join(b,"clips",jobs[2].key+".mp3"),Buffer.alloc(256,7));
  assert.throws(()=>assemble(jobs,[a,b],out,{strict:true}),/Invalid audio/);
  assert.equal(assemble(jobs,[a,b],out).available,2);
  assert.equal(Object.keys(readManifest(out).entries).length,2);
 }finally{rmSync(root,{recursive:true,force:true});}
});
