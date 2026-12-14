/* Independent public speaking lesson schema; original practice scripts, not transcripts. */
(function(root){
"use strict";
const text=v=>typeof v==="string"&&v.trim().length>0;
function validate(data){
 if(data?.schemaVersion!==1||!Array.isArray(data.categories)||!Array.isArray(data.lessons)||!data.lessons.length)throw Error("Unsupported speaking data");
 const cats=new Set(),ids=new Set();
 for(const c of data.categories){if(!text(c.id)||!text(c.label)||cats.has(c.id))throw Error("Invalid category");cats.add(c.id);}
 for(const l of data.lessons){
  const fail=()=>{throw Error("Invalid lesson: "+String(l?.id));};
  if(!/^[as][0-9]{3,}$/.test(l.id)||ids.has(l.id)||!["authentic","scientific"].includes(l.collection)||l.id[0]!==l.collection[0]||!cats.has(l.category)||![l.title,l.subtitle,l.ja].every(text))fail();
  ids.add(l.id);
  for(const key of ["script","keywords","cloze","questions"])if(!Array.isArray(l[key])||!l[key].length||!l[key].every(text))fail();
  const full=l.script.join(" ");
  if(full.length>2000||l.script.some(p=>p.length>500)||full.split(/\s+/).length<100||full.split(/\s+/).length>200||l.cloze.some(c=>!full.includes(c)))fail();
  if(!Array.isArray(l.expressions)||!l.expressions.length||!l.expressions.every(e=>[e.en,e.ja,e.example].every(text)))fail();
  if(l.collection==="authentic"){
   const s=l.source;
   if(!s||![s.speaker,s.title,s.date,s.transcript].every(text)||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!/^[-_a-zA-Z0-9]{11}$/.test(s.videoId)||!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end<=s.start||s.end-s.start>180)fail();
   const url=new URL(s.transcript);if(url.protocol!=="https:"||!["lexfridman.com","www.lexfridman.com"].includes(url.hostname)||url.username||url.password)fail();
  }else if(l.source!==undefined)fail();
 }
 return data;
}
function mask(text,phrases){for(const phrase of phrases)text=text.split(phrase).join("________");return text;}
function formatTime(seconds){const n=Math.max(0,Math.floor(seconds));return [Math.floor(n/60),String(n%60).padStart(2,"0")].join(":");}
function matches(l,query,collection,category){
 const q=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
 return (!collection||collection===l.collection)&&(!category||category===l.category)&&q.every(t=>[l.title,l.subtitle,l.ja,l.source?.speaker||"",l.keywords.join(" "),l.script.join(" "),l.expressions.map(e=>e.en+" "+e.ja).join(" ")].join(" ").toLowerCase().includes(t));
}
function restore(raw){
 const out=Object.create(null);
 if(raw&&typeof raw==="object")for(const [k,v] of Object.entries(raw))if(/^speaking:[as][0-9]{3,}$/.test(k)&&v&&Number.isFinite(v.due)&&Number.isInteger(v.reviews)&&v.reviews>=0&&Number.isFinite(v.interval)&&v.interval>=0)out[k]=v;
 return out;
}
const api={validate,mask,formatTime,matches,restore};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.SpeakingCore=api;
})(globalThis);
