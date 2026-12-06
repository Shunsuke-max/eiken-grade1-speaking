"use strict";
(() => {
 const $=id=>document.getElementById(id);
 const ai=window.ExpressionKokoro, aiVoice=$("ai-voice"), aiPartner=$("ai-partner");
 const rate=$("speech-rate"), status=$("speech-status"), stopButton=$("speech-stop");
 let active=null,generation=0,feedback=null;
 function localStatus(button,message){const box=button?.closest(".example");if(!box)return null;let p=box.querySelector(".example-feedback");if(!p){p=document.createElement("p");p.className="example-feedback";p.setAttribute("role","status");box.append(p);}p.textContent=message;return p;}
 let saved={};try{saved=JSON.parse(localStorage.getItem("expression-audio-v1")||"{}")||{};}catch{}
 function restore(select,value){if([...select.options].some(o=>o.value===value))select.value=value;}
 restore(rate,saved.rate);restore(aiVoice,saved.aiVoice);restore(aiPartner,saved.aiPartner);
 const preferences=()=>{try{localStorage.setItem("expression-audio-v1",JSON.stringify({rate:rate.value,aiVoice:aiVoice.value,aiPartner:aiPartner.value}));}catch{}};
 const sayStatus=text=>{status.textContent=text;if(feedback)feedback.textContent=text;};
 function finish(message=""){
  if(active){active.removeAttribute("data-playing");active.setAttribute("aria-pressed","false");}
  active=null;stopButton.disabled=true;sayStatus(message);feedback=null;
 }
 function stop(message=""){generation++;ai?.stop();finish(message);}
 function play(button){
  if(!ai?.supported)return;
  if(active===button){stop("停止しました。");return;}
  stop();
  for(const p of document.querySelectorAll(".example-feedback"))p.textContent="";
  feedback=localStatus(button,"");
  const text=button.dataset.speech?.trim();if(!text)return;
  const id=++generation;
  active=button;button.dataset.playing="true";button.setAttribute("aria-pressed","true");stopButton.disabled=false;
  sayStatus("Kokoro音声を準備中…");
  const parts=button.dataset.kind==="dialogue"&&text.includes("\n")?
    [{text:text.slice(0,text.indexOf("\n")),voice:aiPartner.value},{text:text.slice(text.indexOf("\n")+1),voice:aiVoice.value}]:
    [{text,voice:button.dataset.kind==="question"||button.id==="partner-speech"?aiPartner.value:aiVoice.value}];
  try{ai.play(parts,Number(rate.value)||1,{
   progress:m=>{if(id===generation)sayStatus(m);},
   end:m=>{if(id===generation)finish(m);},
   error:m=>{if(id===generation)stop(m+" Kokoro音声の再生を再試行できます。")}
  });}catch{if(id===generation)stop("Kokoro音声を再生できませんでした。もう一度お試しください。");}
 }
 function sync(root=document){
  for(const button of root.querySelectorAll("button[data-speech]")){
   button.disabled=!ai?.supported;
   if(button.disabled){button.title="Kokoro音声を利用できません";localStatus(button,"このブラウザはKokoro音声再生に対応していません。");}
   else button.removeAttribute("title");
  }
 }
 for(const control of [aiVoice,aiPartner,rate]){
  control.disabled=!ai?.supported;
  control.addEventListener("change",()=>{stop();preferences();});
 }
 $("ai-clear").disabled=!ai?.supported;
 $("ai-clear").addEventListener("click",async()=>{stop();try{const cleared=await ai.clear();sayStatus(cleared?"生成済み音声キャッシュを削除しました。モデル本体は対象外です。":"メモリ内の音声を削除しました。");}catch{sayStatus("音声キャッシュを削除できませんでした。");}});
 stopButton.addEventListener("click",()=>stop("停止しました。"));
 document.addEventListener("click",event=>{const b=event.target.closest?.("button[data-speech]");if(b&&!b.disabled)play(b);});
 window.addEventListener("pagehide",()=>stop());
 document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
 if(!ai?.supported)sayStatus("このブラウザはKokoro音声再生に対応していません。英文の学習は引き続き利用できます。");
 window.ExpressionAudio={stop:()=>{if(ai?.supported||active)stop();},sync,supported:!!ai?.supported};
 sync();
})();
