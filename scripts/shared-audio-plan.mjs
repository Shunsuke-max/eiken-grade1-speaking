// Shared cache uses only the two explicitly public learning collections.
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
export const VERSION="kokoro-js@1.2.1/82m-v1.0/q8/wasm/pcm16/pause500/v1";
export const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
export const keyFor=parts=>hash(JSON.stringify([VERSION,parts]));
export const empty=()=>({schemaVersion:1,identityVersion:VERSION,codec:"mp3",entries:{}});
export function plan(root="."){
 const jobs=new Map();
 const add=(parts,collection,kind)=>{
  if(parts.some(p=>typeof p.text!=="string"||!p.text.trim()||p.text.length>2000))throw Error("Invalid public English text");
  const key=keyFor(parts);
  if(!jobs.has(key))jobs.set(key,{key,parts,collection,kind});
 };
 const part=(text,voice)=>({text:text.trim(),voice});
 const b=text=>[part(text,"af_heart")],a=text=>[part(text,"am_michael")];
 for(const collection of ["conversation","eiken"]){
  const d=JSON.parse(readFileSync(root+"/data/"+collection+".json","utf8"));
  if(d.schemaVersion!==1||d.collection!==collection||!Array.isArray(d.records))throw Error("Invalid public corpus");
  // Answers first: they are the primary playback action.
  for(const r of d.records)for(const e of r.examples)add(b(e.en),collection,"example");
  for(const r of d.records)add(b(r.phrase),collection,"phrase");
  for(const r of d.records)for(const e of r.examples)if(e.question){
   add(a(e.question),collection,"question");
   add([a(e.question)[0],b(e.en)[0]],collection,"dialogue");
  }
 }
 return [...jobs.values()];
}
