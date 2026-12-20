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
   const url=new URL(s.transcript);if(url.protocol!=="https:"||!url.hostname||url.username||url.password)fail();
  }else if(l.source!==undefined)fail();
 }
 return data;
}
function mask(text,phrases){for(const phrase of phrases)text=text.split(phrase).join("________");return text;}
function clozeParts(text,phrases){
 const targets=[...new Set(phrases.filter(Boolean))].sort((a,b)=>b.length-a.length);
 if(!targets.length)return [{type:"text",value:text}];
 const parts=[];let i=0;
 while(i<text.length){
  let best=null,bestIndex=Infinity;
  for(const phrase of targets){
   const idx=text.indexOf(phrase,i);
   if(idx!==-1&&(idx<bestIndex||(idx===bestIndex&&phrase.length>best.length))){best=phrase;bestIndex=idx;}
  }
  if(!best){parts.push({type:"text",value:text.slice(i)});break;}
  if(bestIndex>i)parts.push({type:"text",value:text.slice(i,bestIndex)});
  parts.push({type:"blank",value:best});
  i=bestIndex+best.length;
 }
 return parts;
}
function toInitials(text){
 return text.replace(/[A-Za-z]+(?:'[A-Za-z]+)?/g,word=>{
  if(word.length===1)return word;
  const ap=word.indexOf("'");
  if(ap>0){
   const head=word.slice(0,ap),tail=word.slice(ap+1);
   return head[0]+"_".repeat(Math.min(4,Math.max(1,head.length-1)))+"'"+tail;
  }
  return word[0]+"_".repeat(Math.min(5,word.length-1));
 });
}
function splitSentences(script){
 const out=[];
 for(const p of script){
  const matches=p.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g)||[];
  for(const m of matches){const s=m.trim();if(s)out.push(s);}
 }
 return out;
}
function tokenize(text){
 const out=[],re=/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;let m;
 while((m=re.exec(text))!==null){
  const raw=m[0];
  out.push({raw,norm:raw.replace(/’/g,"'").toLowerCase()});
 }
 return out;
}
function compareScript(expectedText,attemptText,expressions=[]){
 const exp=tokenize(expectedText),att=tokenize(attemptText);
 const m=exp.length,n=att.length;
 const dp=Array.from({length:m+1},()=>new Uint16Array(n+1));
 for(let i=m-1;i>=0;i--){
  for(let j=n-1;j>=0;j--){
   dp[i][j]=exp[i].norm===att[j].norm?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  }
 }
 const ops=[];let i=0,j=0,matched=0;
 while(i<m&&j<n){
  if(exp[i].norm===att[j].norm){ops.push({type:"match",word:exp[i].raw});matched++;i++;j++;}
  else if(dp[i+1][j]>=dp[i][j+1]){ops.push({type:"miss",word:exp[i].raw});i++;}
  else{ops.push({type:"extra",word:att[j].raw});j++;}
 }
 while(i<m){ops.push({type:"miss",word:exp[i].raw});i++;}
 while(j<n){ops.push({type:"extra",word:att[j].raw});j++;}
 const attJoined=att.map(t=>t.norm).join(" ");
 const expressionHits=expressions.map(e=>{
  const cleaned=e.en.replace(/\.\.\.|…/g," ").trim();
  const toks=tokenize(cleaned).map(t=>t.norm).join(" ");
  return {en:e.en,hit:!!toks&&(" "+attJoined+" ").includes(" "+toks+" ")};
 });
 return {
  ops,
  matched,
  total:m,
  attemptWords:n,
  accuracy:m?Math.round((matched/m)*100):0,
  expressionHits
 };
}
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
function restoreProgress(raw){
 const out=Object.create(null);
 const modes=new Set(["full","cloze","initials","keywords","recall"]);
 if(raw&&typeof raw==="object")for(const [k,v] of Object.entries(raw)){
  if(!/^[as][0-9]{3,}$/.test(k)||!v||typeof v!=="object")continue;
  const entry={};
  if(Number.isInteger(v.bestAccuracy)&&v.bestAccuracy>=0&&v.bestAccuracy<=100)entry.bestAccuracy=v.bestAccuracy;
  if(modes.has(v.highestMode))entry.highestMode=v.highestMode;
  if(Number.isInteger(v.checks)&&v.checks>=0)entry.checks=v.checks;
  if(Object.keys(entry).length)out[k]=entry;
 }
 return out;
}
const api={validate,mask,clozeParts,toInitials,splitSentences,compareScript,formatTime,matches,restore,restoreProgress};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.SpeakingCore=api;
})(globalThis);
