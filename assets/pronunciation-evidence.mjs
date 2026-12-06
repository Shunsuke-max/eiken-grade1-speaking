// Experimental acoustic features, not calibrated pronunciation scores.
// Pure local computation; no model weights, network, or persistence.
import {ARPA_PHONES,HUBERT_VOCAB,HUBERT_BLANK_ID} from "./pronunciation-core.mjs";
const NEG=-Infinity, V=HUBERT_VOCAB.length, B=HUBERT_BLANK_ID;
const round=(x,n=3)=>Number.isFinite(x)?Number(x.toFixed(n)):null;
const add=(a,b)=>a===NEG?b:b===NEG?a:Math.max(a,b)+Math.log1p(Math.exp(-Math.abs(a-b)));
const add3=(a,b,c)=>add(add(a,b),c);
export function logSoftmax(logits,frames){
 if(!Number.isInteger(frames)||frames<1||frames>1600||logits.length!==frames*V)throw Error("Invalid CTC dimensions");
 const out=new Float32Array(logits.length);
 for(let t=0;t<frames;t++){
  const o=t*V;let max=NEG,sum=0;
  for(let j=0;j<V;j++){const x=logits[o+j];if(!Number.isFinite(x))throw Error("Non-finite logit");max=Math.max(max,x);}
  for(let j=0;j<V;j++)sum+=Math.exp(logits[o+j]-max);
  const z=max+Math.log(sum);for(let j=0;j<V;j++)out[o+j]=logits[o+j]-z;
 }
 return out;
}
// Exact Viterbi path on the CTC extended target (blank, phone, blank, ...).
// Repeated targets require an intervening blank; no skip across identical phones.
export function forceAlign(logp,frames,phones){
 if(!Array.isArray(phones)||!phones.length||logp.length!==frames*V)return null;
 const ids=phones.map(p=>ARPA_PHONES.indexOf(p));if(ids.some(i=>i<0))return null;
 const S=ids.length*2+1;
 if(frames*S>2_000_000||frames<ids.length+ids.filter((p,i)=>i>0&&p===ids[i-1]).length)return null;
 const labels=Array.from({length:S},(_,i)=>i%2?ids[(i-1)/2]:B);
 let prev=new Float64Array(S).fill(NEG);
 const back=new Uint8Array(frames*S);
 prev[0]=logp[B];prev[1]=logp[labels[1]];
 for(let t=1;t<frames;t++){
  const cur=new Float64Array(S).fill(NEG);
  for(let s=0;s<S;s++){
   let best=prev[s],move=0;
   if(s>0&&prev[s-1]>best){best=prev[s-1];move=1;}
   if(s>1&&s%2&&labels[s]!==labels[s-2]&&prev[s-2]>best){best=prev[s-2];move=2;}
   cur[s]=best+logp[t*V+labels[s]];back[t*S+s]=move;
  }prev=cur;
 }
 let state=prev[S-1]>=prev[S-2]?S-1:S-2;
 const pathLogProb=prev[state];if(!Number.isFinite(pathLogProb))return null;
 const spans=ids.map((id,i)=>({phone:phones[i],id,start:frames,end:0}));
 for(let t=frames-1;t>=0;t--){
  if(state%2){const p=spans[(state-1)/2];p.start=Math.min(t,p.start);p.end=Math.max(t+1,p.end);}
  if(t>0)state-=back[t*S+state];
 }
 if(spans.some(p=>p.end<=p.start))return null;
 return {spans,pathLogProb};
}
// Exact single-label CTC forward sum on a fixed segment: B* P+ B*.
// Alternative labels and all-blank (deletion) are evaluated on the same segment.
// This is a segment-based GOP proxy, not the published alignment-free CTC-GOP.
export function singlePhoneLogProb(logp,start,end,id){
 let pre=0,on=NEG,post=NEG;
 for(let t=start;t<end;t++){
  const blank=logp[t*V+B],p=logp[t*V+id];
  const nextPre=pre+blank,nextOn=add(pre,on)+p,nextPost=add(on,post)+blank;
  pre=nextPre;on=nextOn;post=nextPost;
 }
 return add(on,post);
}
export function segmentEvidence(logp,frames,alignment){
 return alignment.spans.map((s,i,all)=>{
  // Assign inter-phone blank frames using midpoint; do not include outer silence.
  const start=i===0?s.start:Math.floor((all[i-1].end+s.start)/2);
  const end=i===all.length-1?s.end:Math.floor((s.end+all[i+1].start)/2);
  const expected=singlePhoneLogProb(logp,start,end,s.id);
  let best=NEG,alternative=null,blank=0;
  for(let t=start;t<end;t++)blank+=logp[t*V+B];
  for(let id=0;id<ARPA_PHONES.length;id++)if(id!==s.id){
   const val=singlePhoneLogProb(logp,start,end,id);
   if(val>best){best=val;alternative=ARPA_PHONES[id];}
  }
  if(blank>best){best=blank;alternative=null;}
  return {phone:s.phone,firstFrame:s.start,endFrame:s.end,windowStart:start,windowEnd:end,
   targetLogProb:round(expected),bestAlternative:alternative,alternativeLogProb:round(best),
   logMargin:round(expected-best),gopProxy:round(expected-Math.max(expected,best))};
 });
}
// YIN-style CMNDF with a fixed comparison window; abstain on weak/aperiodic frames.
export function yinFrame(samples,sampleRate=16000){
 const lo=Math.ceil(sampleRate/500),hi=Math.floor(sampleRate/60),width=samples.length-hi;
 if(width<hi||!Number.isFinite(sampleRate)||sampleRate<=0)return null;
 let mean=0;for(const x of samples){if(!Number.isFinite(x))return null;mean+=x;}mean/=samples.length;
 let power=0;for(const x of samples)power+=(x-mean)**2;
 if(Math.sqrt(power/samples.length)<0.003)return null;
 const d=new Float64Array(hi+1);d[0]=1;let sum=0;
 for(let lag=1;lag<=hi;lag++){let diff=0;for(let j=0;j<width;j++){const x=samples[j]-samples[j+lag];diff+=x*x;}sum+=diff;d[lag]=sum>0?diff*lag/sum:1;}
 let lag=lo;while(lag<=hi&&d[lag]>=.15)lag++;
 if(lag>hi)return null;while(lag<hi&&d[lag+1]<d[lag])lag++;
 let delta=0;if(lag>lo&&lag<hi){const a=d[lag-1],b=d[lag],c=d[lag+1],den=a-2*b+c;if(den>0)delta=Math.max(-.5,Math.min(.5,.5*(a-c)/den));}
 return {hz:round(sampleRate/(lag+delta),2),periodicity:round(1-d[lag])};
}
export function acousticTiming(samples,sampleRate=16000){
 if(!samples?.length||sampleRate!==16000)return {status:"unavailable"};
 const hop=320,window=960,points=[],energy=[];let max=0;
 for(let start=0;start+hop<=samples.length;start+=hop){let p=0;for(let j=start;j<start+hop;j++)p+=samples[j]**2;const rms=Math.sqrt(p/hop);energy.push(rms);max=Math.max(max,rms);}
 const gate=Math.max(.003,max*.05),active=energy.map(x=>x>=gate),first=active.indexOf(true),last=active.lastIndexOf(true);
 let pauses=0,pausedFrames=0,run=0;
 if(first>=0)for(let i=first;i<=last;i++){if(!active[i])run++;else{if(run>=10){pauses++;pausedFrames+=run;}run=0;}}
 for(let i=0;i+window<=samples.length;i+=hop*2){
  const pitch=yinFrame(samples.subarray(i,i+window),sampleRate);
  points.push({time:round((i+window/2)/sampleRate),hz:pitch?.hz??null,periodicity:pitch?.periodicity??null});
 }
 const voiced=points.filter(p=>p.hz!==null).map(p=>p.hz).sort((a,b)=>a-b);
 const median=voiced.length?voiced[Math.floor(voiced.length/2)]:null;
 const duration=samples.length/sampleRate,activeSeconds=active.filter(Boolean).length*hop/sampleRate;
 return {status:"experimental",duration:round(duration),energyActiveSeconds:round(activeSeconds),
  energyGate:round(gate,5),internalQuietCount:pauses,internalQuietSeconds:round(pausedFrames*hop/sampleRate),
  voicedFrameFraction:points.length?round(voiced.length/points.length):null,medianF0Hz:median,
  contour:points.map(p=>({...p,semitones:median&&p.hz!==null?round(12*Math.log2(p.hz/median)):null}))};
}
export function buildAcousticEvidence({logits,frames,details,samples}){
 const acoustic=acousticTiming(samples);
 const logp=logSoftmax(logits,frames);
 const phones=details.flatMap(w=>w.phones||[]);
 const alignment=forceAlign(logp,frames,phones);
 if(!alignment)return {schemaVersion:1,status:"experimental",alignment:{status:"unavailable"},acoustic};
 const segments=segmentEvidence(logp,frames,alignment);
 let offset=0;
 const words=details.map(w=>{const count=w.phones.length;const part=segments.slice(offset,offset+count);offset+=count;return {word:w.word,variantIndex:w.variantIndex??null,segments:part};});
 return {schemaVersion:1,status:"experimental",calibrated:false,
  alignment:{status:"aligned",method:"ctc-viterbi",coordinate:"preprocessed-model-frames",frames,pathLogProb:round(alignment.pathLogProb),words},
  acoustic};
}
