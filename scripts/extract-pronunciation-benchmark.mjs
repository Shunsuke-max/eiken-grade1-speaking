// Local-only SpeechOcean762 extractor; pass a reviewed corpus, verified model and dictionary.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {prepareAudio,reference,decodeWithFrames,buildAssessment,HUBERT_VOCAB,HUBERT_BLANK_ID} from "../assets/pronunciation-core.mjs";
import {buildAcousticEvidence} from "../assets/pronunciation-evidence.mjs";
import {features,decodeWav} from "./pronunciation-benchmark-features.mjs";
const args=process.argv.slice(2);
if(args.length!==6||!["train","test"].includes(args[4])||!/^\d+$/.test(args[5]))throw Error("Usage: node scripts/extract-pronunciation-benchmark.mjs CORPUS MODEL DICTIONARY OUTPUT_DIR train|test LIMIT(0=all)");
const [rootArg,modelArg,dictArg,outArg,split,lim]=args;
const repo=await fs.realpath(fileURLToPath(new URL("../",import.meta.url)));
const root=await fs.realpath(rootArg),out=await fs.realpath(outArg);
const inside=(dir,base)=>dir===base||dir.startsWith(base+path.sep);
if(inside(out,repo)||inside(root,repo)||inside(out,root)||inside(root,out))throw Error("Keep data and output in separate directories outside repository");
const hash=b=>createHash("sha256").update(b).digest("hex");
const checked=async(p,expected)=>{const bytes=await fs.readFile(p);if(hash(bytes)!==expected)throw Error("SHA-256 mismatch: "+p);return bytes;};
const model=await checked(modelArg,"de142bc9db527a97ec61d2e8b42722acb78d20c28ee046d2a3e0d95cfbb49f74");
const dictRaw=(await checked(dictArg,"ef8b2b976d2e5801b7541ebcc7714f538d1ffa0ebb28645259536e2666bd2948")).toString("utf8");
const marker="export const dictionary = ",idx=dictRaw.indexOf(marker);if(idx<0)throw Error("invalid dictionary");const dictionary=JSON.parse(dictRaw.slice(idx+marker.length));
const parseMap=text=>{const map=new Map();for(const line of text.trim().split(/\r?\n/)){const m=line.match(/^(\S+)\s+(.+)$/);if(!m||map.has(m[1]))throw Error("Invalid or duplicate metadata row");map.set(m[1],m[2].trim());}return map;};
const train= parseMap(await fs.readFile(path.join(root,"train","utt2spk"),"utf8"));
const test= parseMap(await fs.readFile(path.join(root,"test","utt2spk"),"utf8"));
const trainingSpeakers=new Set(train.values());if([...test.values()].some(s=>trainingSpeakers.has(s))||[...test.keys()].some(id=>train.has(id)))throw Error("Official split overlaps");
const mapping=split==="train"?train:test;
const transcript=parseMap(await fs.readFile(path.join(root,split,"text"),"utf8"));
const wav=parseMap(await fs.readFile(path.join(root,split,"wav.scp"),"utf8"));
if(mapping.size!==transcript.size||mapping.size!==wav.size||[...mapping.keys()].some(k=>!transcript.has(k)||!wav.has(k)))throw Error("Metadata IDs do not match");
const labelsFile=await fs.readFile(path.join(root,"scores.json")).catch(()=>fs.readFile(path.join(root,"resource","scores.json")));
const labels=JSON.parse(labelsFile);const keys=["accuracy","completeness","fluency","prosodic","total"];
const bySpeaker=new Map();
for(const pair of [...mapping.entries()].sort((a,b)=>a[0].localeCompare(b[0]))){if(!bySpeaker.has(pair[1]))bySpeaker.set(pair[1],[]);bySpeaker.get(pair[1]).push(pair);}
const speakerOrder=[...bySpeaker.keys()].sort((a,b)=>hash("pilot-v1:"+a).localeCompare(hash("pilot-v1:"+b)));
const entries=[];let depth=0;const limit=Number(lim)||mapping.size;
while(entries.length<Math.min(limit,mapping.size)){for(const s of speakerOrder){const pair=bySpeaker.get(s)[depth];if(pair&&entries.length<limit)entries.push(pair);}depth++;}
const ort=await import(pathToFileURL(path.join(out,"node_modules","onnxruntime-node","dist","index.js")).href);
const session=await ort.InferenceSession.create(model,{executionProviders:["cpu"],intraOpNumThreads:2,graphOptimizationLevel:"all"});
const dest=path.join(out,split+"-"+lim+".jsonl");
const fd=await fs.open(dest,"wx");let ok=0,processed=0;
try{
 for(const [id,speaker] of entries){
  const item=labels[id];const scores=Object.fromEntries(keys.map(k=>[k,item?.[k]]));
  if(!item||keys.some(k=>typeof scores[k]!=="number"||!Number.isFinite(scores[k])||scores[k]<0||scores[k]>10))throw Error("invalid labels "+id);
  const normalize=s=>s.trim().toLowerCase().replace(/\s+/g," ");
  if(normalize(item.text)!==normalize(transcript.get(id)))throw Error("Label/text mismatch "+id);
  const row={schemaVersion:1,id,speaker,split,labels:scores,backend:"onnxruntime-node-cpu"};
  try{
   const relative=wav.get(id);if(relative.includes("|")||path.isAbsolute(relative))throw Error("wav.scp must contain local relative file paths, no commands");
   const source=await fs.realpath(path.resolve(root,relative));if(!inside(source,root))throw Error("wav outside corpus");
   const samples=decodeWav(await fs.readFile(source));const audioMeta=prepareAudio(samples);
   const words=reference(transcript.get(id),dictionary);
   const tensor=new ort.Tensor("float32",audioMeta.samples,[1,audioMeta.samples.length]);let output;
   try{
    output=await session.run({input_values:tensor},["logits"]);
    const log=output.logits;if(log.dims.length!==3||log.dims[0]!==1||log.dims[2]!==HUBERT_VOCAB.length)throw Error("unexpected logits dimensions");
    const frames=log.dims[1],tokens=decodeWithFrames(log.data,frames,HUBERT_VOCAB,HUBERT_BLANK_ID,log.dims[2]);
    if(!tokens.length)throw Error("no recognized phonemes");
    const a=buildAssessment({words,tokens,audioMeta,engineMeta:{frames},timings:{}});
    try{a.evidence=buildAcousticEvidence({logits:log.data,frames,details:a.details,samples});}catch{a.evidence={status:"unavailable"};}
    row.features=features(a);row.status="ok";ok++;
   }finally{tensor.dispose?.();for(const x of Object.values(output||{}))x.dispose?.();}
  }catch(err){row.status="abstain";row.reason=String(err?.message||err).slice(0,160);}
  await fd.write(JSON.stringify(row)+"\n");
  if(++processed%50===0)console.log("Processed",id,"successful",ok);
 }
}finally{await fd.close();await session.release?.();}
await fs.writeFile(dest+".manifest.json",JSON.stringify({schemaVersion:1,split,limit:Number(lim),expected:entries.length,officialSplitCount:mapping.size,successful:ok,modelSha256:hash(model),labelsSha256:hash(labelsFile),backend:"onnxruntime-node@1.22.0/cpu",featureVersion:1},null,2),{flag:"wx"});
console.log("Completed",ok,"/",entries.length);
