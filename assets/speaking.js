"use strict";
(()=>{
const $=id=>document.getElementById(id), core=window.SpeakingCore, learning=window.ExpressionLearning, audio=window.ExpressionAudio;
const storage="expression-speaking-review-v1", prefix="speaking", stateKey=l=>prefix+":"+l.id;
let data=null,current=null,mode="full",selectedRating=null,reviewState=core.restore(null);
try{reviewState=core.restore(JSON.parse(localStorage.getItem(storage)||"null"));}catch{}
function save(){try{localStorage.setItem(storage,JSON.stringify(reviewState));return true;}catch{return false;}}
function el(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function reviewSummary(){if(!data)return;const s=learning.summary(data.lessons,prefix,reviewState,Date.now());$("sp-due").textContent=s.due.length;$("sp-scheduled").textContent=s.scheduled.length;$("sp-new").textContent=s.fresh.length;$("sp-today").disabled=busy()||!s.due.length&&!s.fresh.length;}
function list(){
 if(!data)return;const ls=data.lessons.filter(l=>core.matches(l,$("sp-search").value,$("sp-collection").value,$("sp-category").value));$("sp-count").textContent=ls.length+" / "+data.lessons.length+" 教材";
 $("sp-list").replaceChildren(...ls.map(l=>{
  const b=el("button");b.type="button";b.dataset.lesson=l.id;b.disabled=busy();b.setAttribute("aria-current",String(current?.id===l.id));
  b.append(el("strong",l.title),el("small",(l.collection==="authentic"?"Authentic · "+l.source.speaker:"Scientific")+" · "+l.subtitle),el("small",!reviewState[stateKey(l)]?"未学習":reviewState[stateKey(l)].due<=Date.now()?"要復習":"復習予定"));b.addEventListener("click",()=>select(l,true));return b;
 }));if(!ls.length)$("sp-list").append(el("p","条件に一致する教材がありません。","sp-muted"));
}
function lockNavigation(){for(const b of $("sp-list").querySelectorAll("button"))b.disabled=busy();reviewSummary();}
function renderMode(next){
 if(!current)return;mode=next;audio.stop();for(const b of $("sp-modes").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.mode===mode));
 const box=$("sp-script");box.replaceChildren();box.lang=mode==="recall"?"ja":"en";$("sp-model-audio").hidden=mode!=="full";
 if(mode==="full"||mode==="cloze"){
  for(const p of current.script)box.append(el("p",mode==="full"?p:core.mask(p,current.cloze)));
 }else if(mode==="keywords"){const ul=el("ul");for(const k of current.keywords)ul.append(el("li",k));box.append(ul);}
 else box.append(el("p","原稿を見ずに、1〜2分を目安に説明してみましょう。"));
 // Do not expose the full script through the audio button while in recall modes.
 $("sp-read-all").dataset.speech=mode==="full"?current.script.join(" "):"";
 $("sp-meaning").open=false;$("sp-expressions").open=false;
 audio.sync($("sp-model-audio"));controls();
}
function select(l,focus=false){
 if(busy())return;
 if(current?.id!==l.id){clearClip();$("sp-time").textContent="0:00 / 3:00";$("sp-record-status").textContent=recordingSupported?"":"このブラウザではマイク録音を利用できません。";}
 audio.stop();current=l;selectedRating=null;$("sp-lesson").hidden=false;$("sp-label").textContent=(l.collection==="authentic"?"AUTHENTIC ENGLISH":"SCIENTIFIC ENGLISH")+" / "+l.id.toUpperCase();
 $("sp-title").textContent=l.title;$("sp-subtitle").textContent=l.subtitle;$("sp-wordcount").textContent=l.script.join(" ").split(/\s+/).length+" words · 約1〜2分";
 $("sp-source").hidden=!l.source;
 if(l.source){const s=l.source;$("sp-source-info").textContent=s.speaker+" · "+s.title+" · "+s.date+" · "+core.formatTime(s.start)+"–"+core.formatTime(s.end);
  $("sp-video").href="https://www.youtube.com/watch?v="+s.videoId+"&t="+s.start+"s";$("sp-transcript").href=s.transcript;
 }else{$("sp-video").removeAttribute("href");$("sp-transcript").removeAttribute("href");$("sp-source-info").textContent="";}
 $("sp-ja").textContent=l.ja;
 $("sp-expression-list").replaceChildren(...l.expressions.map(e=>{const x=el("article",undefined,"sp-expression");const example=el("p",e.example,"english");example.lang="en";x.append(el("strong",e.en),el("p",e.ja),example);return x;}));
 $("sp-questions").replaceChildren(...l.questions.map(q=>el("li",q)));
 const prev=reviewState[stateKey(l)];$("sp-feedback").textContent=prev?"次回復習："+new Date(prev.due).toLocaleString("ja-JP"):"";
 for(const b of $("sp-grades").querySelectorAll("button")){b.disabled=false;b.setAttribute("aria-pressed","false");}
 renderMode("full");list();if(focus){$("sp-title").focus({preventScroll:true});$("sp-lesson").scrollIntoView({block:"start"});}
}
for(const id of ["sp-search","sp-collection","sp-category"])$(id).addEventListener(id==="sp-search"?"input":"change",list);
$("sp-modes").addEventListener("click",e=>{const b=e.target.closest("button[data-mode]");if(b)renderMode(b.dataset.mode);});
$("sp-today").addEventListener("click",()=>{const next=learning.queue(data.lessons,prefix,reviewState,Date.now(),1)[0];if(next){$("sp-search").value="";$("sp-collection").value="";$("sp-category").value="";select(next,true);}});
$("sp-grades").addEventListener("click",e=>{
 const b=e.target.closest("button[data-rating]");if(!b||!current||selectedRating)return;
 const grade=b.dataset.rating;reviewState[stateKey(current)]=learning.schedule(reviewState[stateKey(current)],grade,Date.now());selectedRating=grade;
 const stored=save(),r=reviewState[stateKey(current)];
 for(const x of $("sp-grades").querySelectorAll("button")){x.disabled=true;x.setAttribute("aria-pressed",String(x===b));}
 $("sp-feedback").textContent="次の復習："+(grade==="again"?"約10分後":r.interval+"日後")+(stored?"":"（保存できませんでした。このタブ内のみ有効です）");reviewSummary();list();
});
// Bounded local recording; no upload, no speech scoring, no audio persistence.
const MAX=180;let recorder=null,stream=null,clipURL=null,chunks=[],timer=null,start=0,pending=false,discarding=false,generation=0;
const recordingSupported=typeof MediaRecorder==="function"&&typeof navigator.mediaDevices?.getUserMedia==="function";
function busy(){return pending||!!recorder;}
function controls(){ $("sp-record").disabled=!recordingSupported||busy();$("sp-stop").disabled=!recorder||recorder.state!=="recording";$("sp-read-all").disabled=busy()||!audio.supported||mode!=="full";lockNavigation();}
function clearClip(){
 if(clipURL){URL.revokeObjectURL(clipURL);clipURL=null;}
 const p=$("sp-playback");p.pause();p.removeAttribute("src");p.load();p.hidden=true;
 $("sp-download").hidden=true;$("sp-download").removeAttribute("href");$("sp-discard").hidden=true;
}
function stopTracks(){stream?.getTracks().forEach(t=>t.stop());stream=null;}
function stopRecording(){if(recorder?.state==="recording")recorder.stop();$("sp-stop").disabled=true;}
function elapsed(){return Math.min(MAX,Math.floor((performance.now()-start)/1000));}
function tick(){const n=elapsed();$("sp-time").textContent=core.formatTime(n)+" / 3:00";if(n>=MAX)stopRecording();}
$("sp-record").addEventListener("click",async()=>{
 if(busy()||!recordingSupported)return;
 if(clipURL&&!window.confirm("前の録音を破棄して新しく録音しますか？"))return;
 const id=++generation;pending=true;discarding=false;audio.stop();controls();$("sp-record-status").textContent="マイクの使用許可を確認中…";
 try{
  const media=await navigator.mediaDevices.getUserMedia({audio:true});
  if(id!==generation){media.getTracks().forEach(t=>t.stop());return;}
  stream=media;const rec=new MediaRecorder(stream);recorder=rec;chunks=[];
  rec.ondataavailable=e=>{if(id===generation&&e.data.size)chunks.push(e.data);};
  rec.onerror=()=>{if(id!==generation)return;discarding=true;$("sp-record-status").textContent="録音に失敗しました。";stopRecording();};
  rec.onstop=()=>{
   if(id!==generation)return;clearInterval(timer);timer=null;const n=elapsed();$("sp-time").textContent=core.formatTime(n)+" / 3:00";
   const type=rec.mimeType||chunks[0]?.type||"audio/webm",blob=new Blob(chunks,{type});chunks=[];recorder=null;stopTracks();
   if(!discarding&&blob.size){
    clipURL=URL.createObjectURL(blob);const p=$("sp-playback");p.src=clipURL;p.hidden=false;
    const link=$("sp-download");link.href=clipURL;link.download="speaking-"+current.id+"."+(type.includes("mp4")?"m4a":type.includes("ogg")?"ogg":type.includes("wav")?"wav":"webm");link.hidden=false;$("sp-discard").hidden=false;
    $("sp-record-status").textContent="録音終了。再生して確認できます。";
   }else if(!discarding)$("sp-record-status").textContent="音声が取得できませんでした。";
   controls();
  };
  rec.start(1000);clearClip();start=performance.now();$("sp-time").textContent="0:00 / 3:00";timer=setInterval(tick,250);$("sp-record-status").textContent="録音中…";
 }catch(e){if(id===generation){recorder=null;stopTracks();$("sp-record-status").textContent="録音を開始できません。マイクの許可と接続を確認してください。";}}
 finally{if(id===generation){pending=false;controls();}}
});
$("sp-stop").addEventListener("click",stopRecording);
$("sp-discard").addEventListener("click",()=>{clearClip();$("sp-record-status").textContent="録音を削除しました。";$("sp-time").textContent="0:00 / 3:00";});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)return;if(pending){generation++;pending=false;stopTracks();$("sp-record-status").textContent="録音開始を取り消しました。";controls();}else if(recorder?.state==="recording")stopRecording();});
window.addEventListener("pagehide",()=>{generation++;pending=false;clearInterval(timer);if(recorder?.state==="recording")recorder.stop();recorder=null;chunks=[];stopTracks();clearClip();controls();});
if(!recordingSupported){$("sp-record").disabled=true;$("sp-record-status").textContent="このブラウザではマイク録音を利用できません。";}
async function load(){
 try{const response=await fetch("data/speaking.json");if(!response.ok)throw Error("HTTP "+response.status);data=core.validate(await response.json());
 for(const c of data.categories){const o=el("option",c.label);o.value=c.id;$("sp-category").append(o);}
 $("sp-status").textContent=data.lessons.length+" 教材 · 復習優先";select(data.lessons[0]);reviewSummary();controls();
 }catch(e){$("sp-status").textContent="教材を読み込めません。再読み込みしてください。";console.error(e);}
}
load();
})();
