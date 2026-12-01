import {decode,align,reference,prepare,PHONES} from "./pronunciation-core.mjs";
const base="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
const model="https://huggingface.co/ron-jo/hubert-base-phoneme-en-onnx/resolve/main/hubert_phoneme_int8.onnx";
const digest="87d0debefeef6ebbc2b5e5bcdafeeebf171714c424abe517c66cedac198eba06";
const vocabUrl="https://huggingface.co/Peacockery/hubert-base-phoneme-en/resolve/main/vocab.json";
let loaded;
const status=message=>postMessage({type:"status",message});
async function bytes(){
  let cache;try{cache=await caches.open("expression-pronunciation-v1");}catch{}
  let response=await cache?.match(model);if(!response){response=await fetch(model);if(!response.ok)throw Error("音素モデルの取得に失敗しました。");}
  const buffer=await response.arrayBuffer();
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buffer)),x=>x.toString(16).padStart(2,"0")).join("");
  if(actual!==digest){await cache?.delete(model);throw Error("音素モデルのバージョンが一致しません。");}
  try{await cache?.put(model,new Response(buffer));}catch{}
  return buffer;
}
async function load(){
  if(!loaded)loaded=(async()=>{
    status("発音辞書と推論ライブラリを準備中…");
    const [ort,dict,vocabResponse]=await Promise.all([import(base+"ort.wasm.min.mjs"),import("https://cdn.jsdelivr.net/npm/cmu-pronouncing-dictionary@3.0.0/index.js"),fetch(vocabUrl)]);
    if(!vocabResponse.ok)throw Error("音素ラベル辞書を取得できません。");
    const vocab=await vocabResponse.json(),labels=[];
    for(const [label,id] of Object.entries(vocab)){if(!Number.isInteger(id)||id<0||id>100||labels[id]!==undefined)throw Error("音素辞書の形式が不正です。");labels[id]=label;}
    if(labels.filter(x=>PHONES.has(x)).length!==39||vocab["[PAD]"]!==40||labels.filter(Boolean).length!==labels.length)throw Error("音素辞書とモデルの仕様が一致しません。");
    if(!dict.dictionary)throw Error("発音辞書を読み込めません。");
    ort.env.wasm.wasmPaths=base;ort.env.wasm.numThreads=1;
    status("音素認識モデルを準備中（初回約122MB）…");
    const session=await ort.InferenceSession.create(await bytes(),{executionProviders:["wasm"]});
    if(!session.inputNames.includes("input_values")||!session.outputNames.includes("logits"))throw Error("モデルの入出力が未対応です。");
    return {ort,session,labels,blank:vocab["[PAD]"],dictionary:dict.dictionary};
  })().catch(e=>{loaded=null;throw e;});
  return loaded;
}
self.onmessage=async({data})=>{
  try{
    const input=prepare(data.samples),{ort,session,labels,blank,dictionary}=await load();
    const words=reference(data.text,dictionary),expected=words.flatMap(w=>w.phones);
    status("録音から音素を推定中…");
    const tensor=new ort.Tensor("float32",input,[1,input.length]);
    let output;try{
      output=await session.run({input_values:tensor});
      const logits=output.logits;
      if(logits.dims.length!==3||logits.dims[0]!==1||logits.dims[2]!==labels.length)throw Error("出力音素数が一致しません。");
      const actual=decode(logits.data,logits.dims[1],labels,blank);
      if(!actual.length)throw Error("発話を認識できませんでした。");
      const result=align(expected,actual);let offset=0;
      const details=words.map(w=>{const observed=result.matches.slice(offset,offset+w.phones.length);offset+=w.phones.length;return {...w,observed};});
      postMessage({type:"result",agreement:result.agreement,insertions:result.insertions,details,actual,duration:data.samples.length/16000});
    }finally{tensor.dispose?.();for(const v of Object.values(output||{}))v.dispose?.();}
  }catch(e){postMessage({type:"error",message:String(e.message||e)});}
};
