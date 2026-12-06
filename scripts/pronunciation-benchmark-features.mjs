// Shared feature aggregation; no labels, external calls or recording persistence.
const finite=x=>typeof x==="number"&&Number.isFinite(x);
const mean=x=>x.length?x.reduce((a,b)=>a+b,0)/x.length:null;
const quantile=(x,q)=>{if(!x.length)return null;const a=[...x].sort((a,b)=>a-b),i=(a.length-1)*q;return a[Math.floor(i)]+(a[Math.ceil(i)]-a[Math.floor(i)])*(i%1);};
const ratio=(x,n)=>finite(x)&&n>0?x/n:null;
export const GROUPS=Object.freeze({
 baseline:["agreement"],
 gop:["substitutionRate","deletionRate","insertionRate","marginMean","marginP10","marginNegativeFraction","targetLogProbMean","alignmentLogProbPerFrame"],
 prosody:["referencePhonesPerSecond","observedPhonesPerSecond","quietFraction","quietIntervalsPerSecond","energyActiveFraction","voicedFrameFraction","pitchRangeSemitones","pitchChangeMean"]
});
export function features(a){
 const e=a.evidence,al=e?.alignment,ac=e?.acoustic,n=a.expectedCount;
 const seg=al?.status==="aligned"?al.words.flatMap(w=>w.segments):[];
 const margins=seg.map(s=>s.logMargin).filter(finite);
 const pitch=(ac?.contour||[]).map(p=>p.semitones).filter(finite);
 const changes=[];for(let i=1;i<(ac?.contour||[]).length;i++){const p=ac.contour[i-1].semitones,q=ac.contour[i].semitones;if(finite(p)&&finite(q))changes.push(Math.abs(p-q));}
 const duration=ac?.duration;
 const range=quantile(pitch,.9),low=quantile(pitch,.1);
 const out={agreement:ratio(a.agreement,100),substitutionRate:ratio(a.substitutions,n),deletionRate:ratio(a.deletions,n),insertionRate:ratio(a.insertions,n),
 marginMean:mean(margins),marginP10:quantile(margins,.1),marginNegativeFraction:ratio(margins.filter(x=>x<0).length,margins.length),
 targetLogProbMean:mean(seg.map(s=>s.targetLogProb).filter(finite)),alignmentLogProbPerFrame:ratio(al?.pathLogProb,al?.frames),
 referencePhonesPerSecond:ratio(n,duration),observedPhonesPerSecond:ratio(a.observedCount,duration),
 quietFraction:ratio(ac?.internalQuietSeconds,duration),quietIntervalsPerSecond:ratio(ac?.internalQuietCount,duration),
 energyActiveFraction:ratio(ac?.energyActiveSeconds,duration),voicedFrameFraction:ac?.voicedFrameFraction??null,
 pitchRangeSemitones:range===null||low===null?null:range-low,pitchChangeMean:mean(changes)};
 for(const k of Object.keys(out))if(!finite(out[k]))out[k]=null;
 return out;
}
export function decodeWav(buffer){
 const view=new DataView(buffer.buffer,buffer.byteOffset,buffer.byteLength);
 const tag=i=>String.fromCharCode(...buffer.subarray(i,i+4));
 if(buffer.length<44||tag(0)!=="RIFF"||tag(8)!=="WAVE")throw Error("not RIFF/WAVE");
 let fmt=null,data=null;
 for(let i=12;i+8<=buffer.length;){const size=view.getUint32(i+4,true),start=i+8,end=start+size;if(end>buffer.length)throw Error("truncated WAV chunk");
  if(tag(i)==="fmt "){if(size<16)throw Error("invalid fmt");fmt={code:view.getUint16(start,true),channels:view.getUint16(start+2,true),rate:view.getUint32(start+4,true),bits:view.getUint16(start+14,true),align:view.getUint16(start+12,true)};}
  if(tag(i)==="data")data={start,size};i=end+(size%2);}
 if(!fmt||!data||fmt.code!==1||fmt.channels!==1||fmt.rate!==16000||fmt.bits!==16||fmt.align!==2||data.size%2)throw Error("expected mono 16kHz PCM16 WAV");
 const samples=new Float32Array(data.size/2);for(let i=0;i<samples.length;i++)samples[i]=view.getInt16(data.start+2*i,true)/32768;return samples;
}
