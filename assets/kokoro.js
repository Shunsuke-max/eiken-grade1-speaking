"use strict";
(() => {
 const MAX_BYTES=48*1024*1024, MAX_ITEMS=120;
 const VERSION="kokoro-js@1.2.1/82m-v1.0/q8/wasm/pcm16/pause500/v1";
 const memory=new Map();let memoryBytes=0, dbPromise, worker=null, pending=null, player=null, objectUrl=null, epoch=0, cacheEpoch=0;
 const supported=typeof Worker==="function"&&typeof Audio==="function"&&!!window.crypto?.subtle;
 function openDb(){
  if(!window.indexedDB)return Promise.resolve(null);
  if(!dbPromise)dbPromise=new Promise(resolve=>{
   try{const req=indexedDB.open("expression-kokoro-audio-v1",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("clips",{keyPath:"key"});
    req.onsuccess=()=>resolve(req.result);req.onerror=req.onblocked=()=>resolve(null);
   }catch{resolve(null);}
  });
  return dbPromise;
 }
 function valid(r){return r?.blob instanceof Blob&&r.blob.type==="audio/wav"&&r.blob.size>44&&r.blob.size<=MAX_BYTES&&Number.isFinite(r.duration)&&r.duration>0;}
 function remember(r){
  if(memory.has(r.key)){memoryBytes-=memory.get(r.key).blob.size;memory.delete(r.key);}
  memory.set(r.key,r);memoryBytes+=r.blob.size;
  while(memory.size>12||memoryBytes>16*1024*1024){const k=memory.keys().next().value;memoryBytes-=memory.get(k).blob.size;memory.delete(k);}
 }
 async function read(key){
  try{const db=await openDb();if(!db)return null;return await new Promise(resolve=>{
   const r=db.transaction("clips","readonly").objectStore("clips").get(key);
   r.onsuccess=()=>resolve(valid(r.result)?r.result:null);r.onerror=()=>resolve(null);
  });}catch{return null;}
 }
 async function save(record,version){
  try{const db=await openDb();if(!db||version!==cacheEpoch)return;
   const tx=db.transaction("clips","readwrite"), store=tx.objectStore("clips"), req=store.getAll();
   req.onsuccess=()=>{const rows=req.result.filter(r=>r.key!==record.key&&valid(r)).sort((a,b)=>a.saved-b.saved);let bytes=rows.reduce((n,r)=>n+r.blob.size,record.blob.size);
    while(rows.length>=MAX_ITEMS||bytes>MAX_BYTES){const r=rows.shift();if(!r)break;store.delete(r.key);bytes-=r.blob.size;}
    store.put(record);
   };
  }catch{/* cache is optional */}
 }
 function clear(){
  cacheEpoch++;memory.clear();memoryBytes=0;
  return openDb().then(db=>db?new Promise((resolve,reject)=>{const t=db.transaction("clips","readwrite");t.objectStore("clips").clear();t.oncomplete=()=>resolve(true);t.onerror=t.onabort=()=>reject(Error("cache"));}):false);
 }
 function stop(){
  epoch++;
  if(player){player.onended=player.onerror=player.onplaying=null;player.pause();player.removeAttribute("src");player.load();player=null;}
  if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);worker?.terminate();worker=null;p.reject(Error("cancelled"));}
 }
 function generate(parts,progress){
  return new Promise((resolve,reject)=>{
   try{
    if(!worker)worker=new Worker(new URL("assets/kokoro-worker.mjs?v=2",document.baseURI),{type:"module"});
    const id=epoch;
    const fail=()=>{if(pending?.id!==id)return;clearTimeout(pending.timer);pending=null;worker?.terminate();worker=null;reject(Error("worker"));};
    const timer=setTimeout(fail,300000);
    pending={id,reject,timer};
    worker.onerror=fail;worker.onmessageerror=fail;
    worker.onmessage=({data:m})=>{
     if(pending?.id!==id||m.id!==id)return;
     if(m.type==="progress"){progress(m.message);return;}
     if(m.type==="result"&&valid(m)){clearTimeout(timer);pending=null;resolve(m);}
     else fail();
    };
    worker.postMessage({id,parts});
   }catch(e){if(pending){clearTimeout(pending.timer);pending=null;}worker?.terminate();worker=null;reject(e);}
  });
 }
 function playRecord(record,rate,callbacks,id,source){
  if(id!==epoch)return;
  objectUrl=URL.createObjectURL(record.blob);player=new Audio(objectUrl);const a=player;
  a.playbackRate=rate;a.preservesPitch=true;
  a.onplaying=()=>{if(id===epoch)callbacks.progress("AI音声を再生中（"+source+"）");};
  a.onended=()=>{if(id===epoch){stop();callbacks.end("AI音声の再生が終了しました。");}};
  a.onerror=()=>{if(id===epoch){stop();callbacks.error("音声ファイルを再生できませんでした。");}};
  a.play().catch(e=>{if(id===epoch){stop();callbacks.error(e?.name==="NotAllowedError"?"ブラウザが自動再生を制限しました。もう一度再生ボタンを押してください。":"AI音声を再生できませんでした。",e?.name==="NotAllowedError");}});
 }
 async function play(parts,rate,callbacks){
  stop();const id=epoch, version=cacheEpoch;
  const identity=JSON.stringify([VERSION,parts]);
  // Warm memory cache can replay synchronously within the user's click gesture.
  const hot=memory.get(identity);if(hot){playRecord(hot,rate,callbacks,id,"メモリキャッシュ");return;}
  try{
   const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(identity))),b=>b.toString(16).padStart(2,"0")).join("");
   if(id!==epoch)return;
   let r=await read(key);
   if(id!==epoch)return;
   let source="保存済み音声";
   if(!r){
    const result=await generate(parts,callbacks.progress);if(id!==epoch)return;
    r={key,blob:result.blob,duration:result.duration,saved:Date.now()};
    source="新規生成 "+(result.elapsed/1000).toFixed(2)+"秒 / 音声 "+result.duration.toFixed(2)+"秒 / RTF "+(result.elapsed/1000/result.duration).toFixed(3)+(result.cold&&Number.isFinite(result.loadMs)?" / 初期ロード "+(result.loadMs/1000).toFixed(2)+"秒":"");
    void save(r,version);
   }
   if(version===cacheEpoch)remember({...r,key:identity});
   playRecord(r,rate,callbacks,id,source);
  }catch(e){if(id===epoch)callbacks.error("AI音声の生成に失敗しました。モデルの取得・端末のメモリ・ブラウザ設定を確認してください。");}
 }
 window.ExpressionKokoro={supported,play,stop,clear};
})();
