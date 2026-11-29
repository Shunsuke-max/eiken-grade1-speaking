// Model inference stays inside this worker. No text is sent to an inference API.
const MODEL="onnx-community/Kokoro-82M-v1.0-ONNX";
const LIB="https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
const VOICES=new Set(["af_heart","am_michael","bf_emma","bm_fable"]);
let model=null, busy=false;
function wav(samples,rate){
 const buffer=new ArrayBuffer(44+samples.length*2), v=new DataView(buffer);
 function tag(at,s){for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));}
 tag(0,"RIFF");v.setUint32(4,buffer.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,"data");v.setUint32(40,samples.length*2,true);
 for(let i=0;i<samples.length;i++){const x=samples[i];if(!Number.isFinite(x))throw Error("Invalid audio");v.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,x))*32767),true);}
 return new Blob([buffer],{type:"audio/wav"});
}
self.onmessage=async({data:m})=>{
 if(busy)return;
 const id=m.id;busy=true;
 const post=(type,extra={})=>self.postMessage({id,type,...extra});
 try{
  if(!Array.isArray(m.parts)||m.parts.length<1||m.parts.length>2||m.parts.some(p=>typeof p.text!=="string"||!p.text.trim()||p.text.length>2000||!VOICES.has(p.voice)))throw Error("Invalid request");
  const loadStarted=performance.now(),cold=!model;
  if(!model){
   post("progress",{message:"AI音声モデルを読み込み中（初回はダウンロード）"});
   const {KokoroTTS}=await import(LIB);
   model=await KokoroTTS.from_pretrained(MODEL,{dtype:"q8",device:"wasm",progress_callback:p=>{
    if(p.status==="progress"&&Number.isFinite(p.progress))post("progress",{message:"モデルファイルを取得中 "+Math.round(p.progress)+"%"});
   }});
  }
  const loadMs=cold?performance.now()-loadStarted:0;
  const started=performance.now(), chunks=[];let rate=0;
  for(const p of m.parts){
   post("progress",{message:"AI音声を生成中…"});
   const audio=await model.generate(p.text,{voice:p.voice,speed:1});
   const samples=audio.audio,sr=audio.sampling_rate;
   if(!(samples instanceof Float32Array)||!samples.length||!Number.isInteger(sr)||sr<8000||sr>48000||samples.length>sr*180||(rate&&rate!==sr))throw Error("Invalid audio output");
   rate=sr;if(chunks.length)chunks.push(new Float32Array(Math.round(rate*.5)));chunks.push(samples);
  }
  const joined=new Float32Array(chunks.reduce((n,c)=>n+c.length,0));let offset=0;
  for(const c of chunks){joined.set(c,offset);offset+=c.length;}
  post("result",{blob:wav(joined,rate),duration:joined.length/rate,elapsed:performance.now()-started,loadMs,cold,backend:"wasm",dtype:"q8"});
 }catch(e){console.error("Kokoro inference failed",e?.name,e?.message);post("error",{message:"AI音声の読み込みまたは生成に失敗しました。標準音声に切り替えられます。"});model=null;}
 finally{busy=false;}
};
