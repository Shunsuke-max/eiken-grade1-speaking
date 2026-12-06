/* Deterministic, local-first review scheduling. Not FSRS or a calibrated mastery model. */
(function(root){
"use strict";
const DAY=86400000, MIN=60000;
const valid=v=>v&&typeof v==="object"&&Number.isFinite(v.due)&&Number.isInteger(v.reviews)&&v.reviews>=0&&Number.isFinite(v.interval)&&v.interval>=0;
function restore(raw,legacy,now){
 const out={};if(raw&&typeof raw==="object")for(const [k,v] of Object.entries(raw))if(/^(conversation|eiken):[a-zA-Z0-9_-]+$/.test(k)&&valid(v))out[k]=v;
 if(legacy&&typeof legacy==="object")for(const [k,v] of Object.entries(legacy))if(/^(conversation|eiken):[a-zA-Z0-9_-]+$/.test(k)&&!out[k]&&["again","known"].includes(v))out[k]={due:now,interval:0,reviews:0,last:null,grade:v,migrated:true};
 return out;
}
function schedule(old,grade,now){
 if(!["again","hard","known","easy"].includes(grade))throw new Error("Invalid grade");
 const previous=valid(old)?old:null, interval=previous?.interval||0;
 const days=grade==="again"?0:grade==="hard"?Math.max(1,Math.floor(interval*1.2)):grade==="known"?Math.max(1,Math.ceil(interval*2)):Math.max(4,Math.ceil(interval*2.8));
 const next=Math.min(90,days);
 return {due:now+(grade==="again"?10*MIN:next*DAY),interval:next,reviews:(previous?.reviews||0)+1,last:now,grade};
}
function summary(records,prefix,state,now){
 const due=[],fresh=[],scheduled=[];for(const r of records){const s=state[prefix+":"+r.id];if(!valid(s))fresh.push(r);else if(s.due<=now)due.push(r);else scheduled.push(r);}
 due.sort((a,b)=>state[prefix+":"+a.id].due-state[prefix+":"+b.id].due);
 return {due,fresh,scheduled};
}
function queue(records,prefix,state,now,limit=10,newLimit=5){
 const s=summary(records,prefix,state,now), due=s.due.slice(0,limit);return [...due,...s.fresh.slice(0,Math.min(newLimit,limit-due.length))];
}
const api={restore,schedule,summary,queue,DAY,MIN};
if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.ExpressionLearning=api;
})(globalThis);
