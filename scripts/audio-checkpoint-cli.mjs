import {plan} from "./shared-audio-plan.mjs";
import {planId,shardJobs,assemble,SHARDS} from "./shared-audio-checkpoints.mjs";
import {resolve,join} from "node:path";
const [mode,folder,limit]=process.argv.slice(2);
if(mode==="id"){console.log(planId());}
else if(mode==="assemble"){
 if(!folder||!["0","1"].includes(limit))throw Error("Invalid assembly args");
 const jobs=plan(),sources=[resolve("shared-audio")];
 for(let i=0;i<SHARDS;i++){
  const dir=resolve(folder,String(i),"shared-audio");
  // Reject cross-shard entries or a missing/invalid checkpoint rather than silently trusting it.
  const {readManifest,verified}=await import("./shared-audio-checkpoints.mjs");
  const permitted=new Set(shardJobs(jobs,i).map(j=>j.key));
  for(const [key,e] of Object.entries(readManifest(dir).entries))if(!permitted.has(key)||!verified(dir,key,e))throw Error("Invalid shard "+i+" / "+key);
  sources.push(dir);
 }
 const output=resolve(folder,"assembled");
 const report=assemble(jobs,sources,output,{strict:true,complete:limit==="0"});
 console.log("ASSEMBLED_AUDIO",JSON.stringify(report));
}else throw Error("Expected id or assemble");
