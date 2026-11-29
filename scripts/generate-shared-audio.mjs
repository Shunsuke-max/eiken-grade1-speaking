import {chromium} from "@playwright/test";
import {readFileSync,writeFileSync,mkdirSync,renameSync,existsSync,readdirSync,unlinkSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,resolve,dirname} from "node:path";
import {shardJobs,assemble,planId} from "./shared-audio-checkpoints.mjs";
import {plan,hash,empty,VERSION} from "./shared-audio-plan.mjs";
const limit=Number(process.argv[2]??"0");
if(!Number.isSafeInteger(limit)||limit<0||limit>5000)throw Error("Limit must be 0 (all) or 1–5000");
const shard=process.env.AUDIO_SHARD===undefined?null:Number(process.env.AUDIO_SHARD);
const worktree=process.env.AUDIO_CHECKPOINT_WORKTREE;
const ref=process.env.AUDIO_CHECKPOINT_REF;
if((worktree||ref)&&(shard===null||!worktree||ref!==`refs/heads/audio-checkpoint/${planId()}/${shard}`))throw Error("Invalid checkpoint configuration");
const dir=worktree?join(resolve(worktree),"shared-audio"):"shared-audio",clips=join(dir,"clips"),manifestPath=join(dir,"manifest.json");
const jobs=shard===null?plan():shardJobs(plan(),shard);
if(worktree)assemble(jobs,[resolve("shared-audio"),dir],dir);
mkdirSync(clips,{recursive:true});
const old=existsSync(manifestPath)?JSON.parse(readFileSync(manifestPath,"utf8")):empty();
if(old.schemaVersion!==1||old.identityVersion!==VERSION||old.codec!=="mp3"||!old.entries||Array.isArray(old.entries))throw Error("Unsupported manifest");
const allowed=new Set(jobs.map(j=>j.key)),manifest=empty();
function valid(key,entry){
 try{const b=readFileSync(join(clips,key+".mp3"));return b.length===entry.bytes&&b.length>=128&&b.length<=2*1024*1024&&hash(b)===entry.sha256&&Number.isFinite(entry.duration)&&entry.duration>0&&entry.duration<=360;}catch{return false;}
}
for(const j of jobs)if(valid(j.key,old.entries[j.key]))manifest.entries[j.key]=old.entries[j.key];
const pending=jobs.filter(j=>!Object.hasOwn(manifest.entries,j.key));
const selected=limit?pending.slice(0,limit):pending;
function checkpoint(){
 const sorted=Object.fromEntries(Object.entries(manifest.entries).sort(([a],[b])=>a.localeCompare(b)));
 writeFileSync(manifestPath+".tmp",JSON.stringify({...manifest,entries:sorted},null,2)+"\n");
 renameSync(manifestPath+".tmp",manifestPath);
}
function git(...args){const p=spawnSync("git",["-C",resolve(worktree),...args],{stdio:"inherit",timeout:120000});if(p.error||p.status!==0)throw Error("Checkpoint git operation failed: "+args[0]);}
function persist(){
 if(!worktree)return;
 git("add","--","shared-audio");
 const diff=spawnSync("git",["-C",resolve(worktree),"diff","--cached","--quiet"]);
 if(diff.status===1)git("commit","-m",`Audio checkpoint ${shard}: ${Object.keys(manifest.entries).length}/${jobs.length}`);
 else if(diff.status!==0)throw Error("Checkpoint diff failed");
 git("push","origin","HEAD:"+ref);
 console.log("DURABLE_CHECKPOINT",JSON.stringify({shard,available:Object.keys(manifest.entries).length,total:jobs.length,ref}));
}
console.log("SHARED_AUDIO_PLAN",JSON.stringify({total:jobs.length,reusable:jobs.length-pending.length,selected:selected.length,byKind:Object.fromEntries(["example","phrase","question","dialogue"].map(k=>[k,jobs.filter(j=>j.kind===k).length]))}));
if(selected.length){
 const browser=await chromium.launch({headless:true});let page;
 try{
  page=await browser.newPage();
  page.on("console",m=>{if(m.type()==="error")console.error(m.text().slice(0,300));});
  await page.goto("http://127.0.0.1:8765/");
  await page.evaluate(()=>{window.cacheWorker=new Worker(new URL("assets/kokoro-worker.mjs",document.baseURI),{type:"module"});});
  let count=0;
  for(const j of selected){
   const result=await page.evaluate(({key,parts})=>new Promise((resolve,reject)=>{
    const w=window.cacheWorker,t=setTimeout(()=>reject(Error("synthesis timeout")),180000);
    w.onerror=e=>{clearTimeout(t);reject(Error(e.message));};
    w.onmessage=async({data:m})=>{
     if(m.id!==key||m.type==="progress")return;clearTimeout(t);
     if(m.type!=="result"){reject(Error("synthesis failed"));return;}
     try{resolve({bytes:Array.from(new Uint8Array(await m.blob.arrayBuffer())),duration:m.duration,elapsed:m.elapsed});}catch(e){reject(e);}
    };
    w.postMessage({id:key,parts});
   }),j);
   const wav=Buffer.from(result.bytes);
   if(wav.length<44||wav.toString("ascii",0,4)!=="RIFF"||wav.toString("ascii",8,12)!=="WAVE"||wav.readUInt32LE(24)!==24000||wav.readUInt16LE(22)!==1||wav.readUInt16LE(34)!==16||!Number.isFinite(result.duration)||result.duration<=0||result.duration>360)throw Error("Invalid WAV");
   let energy=0;for(let i=44;i<wav.length;i+=2){const s=wav.readInt16LE(i)/32768;energy+=s*s;}
   if(Math.sqrt(energy/((wav.length-44)/2))<.001)throw Error("Silent output");
   const encoded=spawnSync("ffmpeg",["-hide_banner","-loglevel","error","-f","wav","-i","pipe:0","-map_metadata","-1","-ac","1","-ar","24000","-c:a","libmp3lame","-b:a","64k","-f","mp3","pipe:1"],{input:wav,maxBuffer:4*1024*1024,timeout:30000});
   if(encoded.status!==0||encoded.error||encoded.stdout.length<128||encoded.stdout.length>2*1024*1024)throw Error("MP3 encoding failed");
   const mp3=encoded.stdout;
   // Verify that ffmpeg can decode the entire compressed file.
   const check=spawnSync("ffmpeg",["-hide_banner","-loglevel","error","-xerror","-f","mp3","-i","pipe:0","-f","null","-"],{input:mp3,timeout:30000});
   if(check.status!==0||check.error)throw Error("MP3 decode failed");
   const target=join(clips,j.key+".mp3");writeFileSync(target+".tmp",mp3);renameSync(target+".tmp",target);
   manifest.entries[j.key]={sha256:hash(mp3),bytes:mp3.length,duration:result.duration};
   checkpoint();count++;
   if(count%50===0)persist();
   if(count<=5||count%25===0)console.log("SHARED_AUDIO_PROGRESS",JSON.stringify({count,total:selected.length,key:j.key,kind:j.kind,bytes:mp3.length,seconds:result.duration,rtf:result.elapsed/1000/result.duration}));
  }
 }finally{try{await browser.close();}finally{checkpoint();persist();}}
}
checkpoint();
// Remove only content-addressed audio files no longer referenced by the public corpus.
for(const name of readdirSync(clips))if(/^[0-9a-f]{64}\.mp3$/.test(name)&&!allowed.has(name.slice(0,-4)))unlinkSync(join(clips,name));
for(const [key,entry] of Object.entries(manifest.entries))if(!allowed.has(key)||!valid(key,entry))throw Error("Invalid shared artifact");
const bytes=Object.values(manifest.entries).reduce((n,r)=>n+r.bytes,0);
if(bytes>300*1024*1024)throw Error("Shared audio budget exceeded");
persist();
console.log("SHARED_AUDIO_RESULT",JSON.stringify({available:Object.keys(manifest.entries).length,total:jobs.length,generated:selected.length,bytes,complete:Object.keys(manifest.entries).length===jobs.length}));
