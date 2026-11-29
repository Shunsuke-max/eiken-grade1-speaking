"use strict";
(() => {
 const synth=window.speechSynthesis;
 const supported=!!synth&&typeof window.SpeechSynthesisUtterance==="function";
 const $=id=>document.getElementById(id);
 const ai=window.ExpressionKokoro, engine=$("speech-engine"), aiVoice=$("ai-voice"), aiPartner=$("ai-partner");
 const voice=$("speech-voice"), rate=$("speech-rate"), status=$("speech-status"), stopButton=$("speech-stop");
 let active=null, utterance=null, generation=0, voices=[], timer=null, feedback=null;
 function localStatus(button,message){const box=button?.closest(".example");if(!box)return null;let p=box.querySelector(".example-feedback");if(!p){p=document.createElement("p");p.className="example-feedback";p.setAttribute("role","status");box.append(p);}p.textContent=message;return p;}
 let saved={};try{saved=JSON.parse(localStorage.getItem("expression-audio-v1")||"{}")||{};}catch{}
 let preferredVoice=typeof saved.voice==="string"?saved.voice:"auto";
 const preferences=()=>{try{localStorage.setItem("expression-audio-v1",JSON.stringify({voice:preferredVoice,rate:rate.value}));}catch{}};
 const sayStatus=text=>{status.textContent=text;if(feedback)feedback.textContent=text;};
 function finish(message=""){
  clearTimeout(timer);timer=null;
  if(active){active.removeAttribute("data-playing");active.setAttribute("aria-pressed","false");}
  active=null;utterance=null;stopButton.disabled=true;
  sayStatus(message);feedback=null;
 }
 function stop(message=""){
  generation++;
  ai?.stop();
  finish(message);
  if(supported){try{synth.cancel();}catch{}}
 }
 function refreshVoices(){
  if(!supported)return;
  const chosen=preferredVoice;
  try{voices=synth.getVoices().filter(v=>/^en(?:[-_]|$)/i.test(v.lang));}catch{voices=[];}
  voice.replaceChildren(new Option("自動（英語）","auto"));
  const seen=new Set();
  for(const v of voices){
   if(!v.voiceURI||seen.has(v.voiceURI))continue;
   seen.add(v.voiceURI);
   voice.add(new Option(v.name+" — "+v.lang+(v.localService?"（端末）":""),v.voiceURI));
  }
  voice.value=[...voice.options].some(o=>o.value===chosen)?chosen:"auto";
 }
 function chooseVoice(){
  const options=voices;
  return options.find(v=>v.voiceURI===voice.value)||
   options.find(v=>v.default&&v.localService)||options.find(v=>/^en-US$/i.test(v.lang)&&v.localService)||
   options.find(v=>v.localService)||options.find(v=>/^en-US$/i.test(v.lang))||options[0]||null;
 }
 function play(button){
  if(!supported&&!(ai?.supported&&engine.value!=="browser"))return;
  if(active===button){stop("停止しました。");return;}
  stop();
  for(const p of document.querySelectorAll(".example-feedback"))p.textContent="";
  feedback=localStatus(button,"");
  const text=button.dataset.speech?.trim();if(!text)return;
  const id=++generation;
  const begin=()=>{active=button;button.dataset.playing="true";button.setAttribute("aria-pressed","true");stopButton.disabled=false;};
  if(engine.value!=="browser"&&ai?.supported){
   begin();sayStatus("AI音声を準備中…");
   const parts=button.dataset.kind==="dialogue"&&text.includes("\n")?
     [{text:text.slice(0,text.indexOf("\n")),voice:aiPartner.value},{text:text.slice(text.indexOf("\n")+1),voice:aiVoice.value}]:
     [{text,voice:button.dataset.kind==="question"||button.id==="partner-speech"?aiPartner.value:aiVoice.value}];
   ai.play(parts,Number(rate.value)||1,{
    progress:m=>{if(id===generation)sayStatus(m);},
    end:m=>{if(id===generation)finish(m);},
    error:(m,retry)=>{if(id!==generation)return;if(engine.value==="auto"&&supported&&!retry){sayStatus("AI音声を利用できないため、標準音声で再生します。");browserPlay(button,text,id,true);}else stop(m);}
   });
   return;
  }
  if(supported)browserPlay(button,text,id,false);
 }
 function browserPlay(button,text,id,fallback){
  refreshVoices();
  const chosen=chooseVoice();
  try{
   const u=new SpeechSynthesisUtterance(text);
   u.lang=chosen?.lang||"en-US";if(chosen)u.voice=chosen;
   u.rate=Number(rate.value)||1;
   active=button;utterance=u;
   button.dataset.playing="true";button.setAttribute("aria-pressed","true");
   stopButton.disabled=false;sayStatus("読み上げ準備中…");
   u.onstart=()=>{if(id!==generation)return;clearTimeout(timer);timer=null;sayStatus(fallback?"標準音声で読み上げ中（AI音声を利用できません）":"読み上げ中…");};
   u.onend=()=>{if(id===generation)finish("読み上げが終了しました。");};
   u.onerror=()=>{if(id===generation)stop("読み上げできませんでした。端末の英語音声やブラウザ設定を確認してください。");};
   // Avoid leaving a button permanently marked playing on unsupported voice engines.
   timer=setTimeout(()=>{if(id===generation)stop("音声を開始できませんでした。別の音声を選択してお試しください。");},12000);
   synth.speak(u);
  }catch{stop("音声を再生できませんでした。");}
 }
 function sync(root=document){
  for(const button of root.querySelectorAll("button[data-speech]")){
   button.disabled=!(supported||(ai?.supported&&engine.value!=="browser"));
   if(button.disabled){button.title="選択中の音声エンジンを利用できません";localStatus(button,"このブラウザは音声再生に対応していません。");}
   else button.removeAttribute("title");
  }
 }
 if(["0.75","0.85","1","1.15"].includes(saved.rate))rate.value=saved.rate;
 if(supported){refreshVoices();if(saved.voice&&[...voice.options].some(o=>o.value===saved.voice))voice.value=saved.voice;
  if(typeof synth.addEventListener==="function")synth.addEventListener("voiceschanged",refreshVoices);
 }
 // AI is opt-in each page load: no large automatic download.

 function engineChanged(){
  stop();const useAI=engine.value!=="browser";
  voice.disabled=!supported||engine.value==="ai";rate.disabled=!(supported||(useAI&&ai?.supported));
  aiVoice.disabled=aiPartner.disabled=!useAI||!ai?.supported;
  document.querySelectorAll(".example-feedback").forEach(p=>p.textContent="");
  sync();
  if(useAI&&!ai?.supported)sayStatus("この端末ではAI音声を利用できません。標準音声を選択してください。");
  else if(!useAI&&!supported)sayStatus("このブラウザは読み上げに対応していません。英文の学習は引き続き利用できます。");
 }
 for(const opt of engine.options)if(opt.value!=="browser")opt.disabled=!ai?.supported;
 engine.addEventListener("change",engineChanged);
 aiVoice.addEventListener("change",()=>stop());
 aiPartner.addEventListener("change",()=>stop());
 $("ai-clear").disabled=!ai?.supported;
 $("ai-clear").addEventListener("click",async()=>{stop();try{const cleared=await ai.clear();sayStatus(cleared?"生成済み音声キャッシュを削除しました。モデル本体は対象外です。":"メモリ内の音声を削除しました。");}catch{sayStatus("音声キャッシュを削除できませんでした。");}});
 voice.addEventListener("change",()=>{stop();preferredVoice=voice.value;preferences();});
 rate.addEventListener("change",()=>{stop();preferences();});
 stopButton.addEventListener("click",()=>stop("停止しました。"));
 document.addEventListener("click",event=>{
  const b=event.target.closest?.("button[data-speech]");
  if(b&&!b.disabled)play(b);
 });
 window.addEventListener("pagehide",()=>stop());
 document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
 engineChanged();
 window.ExpressionAudio={stop:()=>{if(supported||engine.value!=="browser"||active)stop();},sync,supported:supported||!!ai?.supported};
 sync();
})();
