import assert from "node:assert/strict";
import {HUBERT_VOCAB,HUBERT_BLANK_ID} from "../assets/pronunciation-core.mjs";
import {logSoftmax,forceAlign,singlePhoneLogProb,segmentEvidence,yinFrame,acousticTiming,buildAcousticEvidence} from "../assets/pronunciation-evidence.mjs";
const V=HUBERT_VOCAB.length,B=HUBERT_BLANK_ID,id=p=>HUBERT_VOCAB.indexOf(p);
function fixture(labels){const x=new Float32Array(labels.length*V).fill(-7);labels.forEach((p,i)=>x[i*V+(p===null?B:id(p))]=5);return x;}
const seq=[null,"R","R",null,"AY",null,"T",null], logits=fixture(seq), lp=logSoftmax(logits,seq.length);
for(let t=0;t<seq.length;t++)assert.ok(Math.abs(lp.slice(t*V,(t+1)*V).reduce((a,b)=>a+Math.exp(b),0)-1)<1e-6);
const a=forceAlign(lp,seq.length,["R","AY","T"]);assert.deepEqual(a.spans.map(s=>[s.phone,s.start,s.end]),[["R",1,3],["AY",4,5],["T",6,7]]);
assert.ok(segmentEvidence(lp,seq.length,a).every(x=>x.logMargin>0&&x.gopProxy===0));
assert.equal(forceAlign(logSoftmax(fixture(["R","R"]),2),2,["R","R"]),null);
const rep=forceAlign(logSoftmax(fixture(["R",null,"R"]),3),3,["R","R"]);assert.deepEqual(rep.spans.map(s=>s.start),[0,2]);
const wrong=fixture([null,"L",null]);const wl=logSoftmax(wrong,3),wa=forceAlign(wl,3,["R"]);assert.ok(segmentEvidence(wl,3,wa)[0].logMargin<0);assert.equal(segmentEvidence(wl,3,wa)[0].bestAlternative,"L");
// Compare single-phone forward sum with exhaustive tiny CTC enumeration.
const small=logSoftmax(fixture(["R",null]),2),r=id("R");
const exact=Math.exp(small[r]+small[V+r])+Math.exp(small[r]+small[V+B])+Math.exp(small[B]+small[V+r]);
assert.ok(Math.abs(Math.exp(singlePhoneLogProb(small,0,2,r))-exact)<1e-6);
assert.throws(()=>logSoftmax(new Float32Array(V).fill(NaN),1));
const tone=(hz,n)=>Float32Array.from({length:n},(_,i)=>.2*Math.sin(2*Math.PI*hz*i/16000));
for(const hz of [90,220,440])assert.ok(Math.abs(yinFrame(tone(hz,960)).hz-hz)<3);
assert.equal(yinFrame(new Float32Array(960)),null);
const sample=new Float32Array(24000);sample.set(tone(220,6400),0);sample.set(tone(220,6400),12800);
const timing=acousticTiming(sample);assert.equal(timing.internalQuietCount,1);assert.ok(timing.internalQuietSeconds>=.38&&timing.internalQuietSeconds<=.42);assert.ok(Math.abs(timing.medianF0Hz-220)<3);
const evidence=buildAcousticEvidence({logits,frames:seq.length,details:[{word:"right",phones:["R","AY","T"]}],samples:tone(220,16000)});
assert.equal(evidence.calibrated,false);assert.equal(evidence.alignment.words[0].segments.length,3);
assert.equal(buildAcousticEvidence({logits,frames:seq.length,details:[{word:"x",phones:Array(20).fill("R")}],samples:tone(220,16000)}).alignment.status,"unavailable");
console.log("CTC alignment, segment likelihood, YIN and abstention tests passed");
