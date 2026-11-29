// Deterministic eight-way sharding and verified checkpoint/release assembly.
import {readFileSync,writeFileSync,mkdirSync,renameSync,existsSync,readdirSync,unlinkSync,copyFileSync} from "node:fs";
import {join} from "node:path";
import {plan,hash,empty,VERSION} from "./shared-audio-plan.mjs";
export const SHARDS=8;
export function shardJobs(jobs,index){
 if(!Number.isInteger(index)||index<0||index>=SHARDS)throw Error("Invalid shard");
 // Round-robin within each kind/collection, avoiding concentration of long examples.
 return jobs.filter((_,i)=>i%SHARDS===index);
}
export function planId(root="."){
 return hash(JSON.stringify([VERSION,SHARDS,plan(root).map(j=>j.key),hash(readFileSync(join(root,"assets/kokoro-worker.mjs")))]));
}
export function readManifest(dir){
 const path=join(dir,"manifest.json");
 if(!existsSync(path))return empty();
 const m=JSON.parse(readFileSync(path,"utf8"));
 if(m.schemaVersion!==1||m.identityVersion!==VERSION||m.codec!=="mp3"||!m.entries||typeof m.entries!=="object"||Array.isArray(m.entries))throw Error("Invalid manifest: "+dir);
 return m;
}
export function verified(dir,key,e){
 if(!/^[0-9a-f]{64}$/.test(key)||!e||!Number.isSafeInteger(e.bytes)||e.bytes<128||e.bytes>2*1024*1024||!Number.isFinite(e.duration)||e.duration<=0||e.duration>360||!/^[0-9a-f]{64}$/.test(e.sha256))return false;
 try{const b=readFileSync(join(dir,"clips",key+".mp3"));return b.length===e.bytes&&hash(b)===e.sha256;}catch{return false;}
}
export function writeManifest(dir,m){
 mkdirSync(join(dir,"clips"),{recursive:true});
 const entries=Object.fromEntries(Object.entries(m.entries).sort(([a],[b])=>a.localeCompare(b)));
 const p=join(dir,"manifest.json");
 writeFileSync(p+".tmp",JSON.stringify({...m,entries},null,2)+"\n");renameSync(p+".tmp",p);
}
export function assemble(jobs,sources,destination,{strict=false,complete=false}={}){
 const keys=new Set(jobs.map(j=>j.key)),m=empty();
 mkdirSync(join(destination,"clips"),{recursive:true});
 // First source wins: the published cache has priority over unpublished checkpoints.
 for(const source of sources){
  const input=readManifest(source);
  for(const [key,e] of Object.entries(input.entries)){
   if(!keys.has(key))continue;
   if(!verified(source,key,e)){if(strict)throw Error("Invalid audio "+key);continue;}
   if(Object.hasOwn(m.entries,key))continue;
   const target=join(destination,"clips",key+".mp3"),src=join(source,"clips",key+".mp3");
   if(src!==target){copyFileSync(src,target+".tmp");renameSync(target+".tmp",target);}
   m.entries[key]=e;
  }
 }
 if(complete&&Object.keys(m.entries).length!==keys.size)throw Error("Incomplete release: "+Object.keys(m.entries).length+"/"+keys.size);
 const bytes=Object.values(m.entries).reduce((n,e)=>n+e.bytes,0);
 if(bytes>300*1024*1024)throw Error("Audio budget exceeded");
 for(const [key,e] of Object.entries(m.entries))if(!verified(destination,key,e))throw Error("Invalid assembled audio");
 for(const name of readdirSync(join(destination,"clips"))){
  if(/^[0-9a-f]{64}\.mp3$/.test(name)&&!Object.hasOwn(m.entries,name.slice(0,-4)))unlinkSync(join(destination,"clips",name));
  else if(/^[0-9a-f]{64}\.mp3\.tmp$/.test(name))unlinkSync(join(destination,"clips",name));
 }
 writeManifest(destination,m);
 return {available:Object.keys(m.entries).length,total:keys.size,bytes,complete:Object.keys(m.entries).length===keys.size};
}
