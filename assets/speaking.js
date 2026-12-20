"use strict";
(()=>{
const $=id=>document.getElementById(id), core=window.SpeakingCore, learning=window.ExpressionLearning, audio=window.ExpressionAudio;
const storage="expression-speaking-review-v1", reciteStorage="expression-speaking-recite-v1", prefix="speaking", stateKey=l=>prefix+":"+l.id;
const modeRank={full:0,cloze:1,initials:2,keywords:3,recall:4};
const modeHints={
 full:"段落ごとに再生・隠すことができます。まず1段落ずつ声に出して覚えましょう。",
 cloze:"空欄を押すと答えを1つずつ確認できます。もう一度押すと隠れます。",
 initials:"単語の頭文字と長さを手がかりに、止まらずに言い切りましょう。",
 keywords:"キーワードの順番だけを見て、自分の声で組み立てましょう。",
 recall:"原稿も音声も見ずに、まず60秒で言い切ってみましょう。"
};
let data=null,current=null,mode="full",selectedRating=null,reviewState=core.restore(null),reciteState=core.restoreProgress(null);
let hiddenChunks=new Set(),revealedBlanks=new Set(),hintCount=0,sentences=[],limit=60,warnedFinal=false;
try{reviewState=core.restore(JSON.parse(localStorage.getItem(storage)||"null"));}catch{}
try{reciteState=core.restoreProgress(JSON.parse(localStorage.getItem(reciteStorage)||"null"));}catch{}
function save(){try{localStorage.setItem(storage,JSON.stringify(reviewState));return true;}catch{return false;}}
function saveRecite(){try{localStorage.setItem(reciteStorage,JSON.stringify(reciteState));return true;}catch{return false;}}
function el(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function formatLimit(){return core.formatTime(limit);}
function updateTime(n){$("sp-time").textContent=core.formatTime(n)+" / "+formatLimit();}
function reviewSummary(){if(!data)return;const s=learning.summary(data.lessons,prefix,reviewState,Date.now());$("sp-due").textContent=s.due.length;$("sp-scheduled").textContent=s.scheduled.length;$("sp-new").textContent=s.fresh.length;$("sp-today").disabled=busy()||!s.due.length&&!s.fresh.length;}
function list(){
 if(!data)return;const ls=data.lessons.filter(l=>core.matches(l,$("sp-search").value,$("sp-collection").value,$("sp-category").value));$("sp-count").textContent=ls.length+" / "+data.lessons.length+" 教材";
 $("sp-list").replaceChildren(...ls.map(l=>{
  const b=el("button");b.type="button";b.dataset.lesson=l.id;b.disabled=busy();b.setAttribute("aria-current",String(current?.id===l.id));
  const status=!reviewState[stateKey(l)]?"未学習":reviewState[stateKey(l)].due<=Date.now()?"要復習":"復習予定";
  const rec=reciteState[l.id], badge=rec?.bestAccuracy!==undefined?" · 暗唱 "+rec.bestAccuracy+"%":"";
  b.append(el("strong",l.title),el("small",(l.collection==="authentic"?"Authentic · "+l.source.speaker:"Scientific")+" · "+l.subtitle),el("small",status+badge));
  b.addEventListener("click",()=>select(l,true));return b;
 }));if(!ls.length)$("sp-list").append(el("p","条件に一致する教材がありません。","sp-muted"));
}
function lockNavigation(){
 for(const b of $("sp-list").querySelectorAll("button"))b.disabled=busy();
 for(const b of $("sp-targets").querySelectorAll("button"))b.disabled=busy();
 for(const b of $("sp-script").querySelectorAll("button[data-speech]"))b.disabled=busy()||!audio.supported||mode!=="full";
 reviewSummary();
}
function renderHintBox(){
 const box=$("sp-hint-box");
 if(hintCount<=0||!["initials","keywords","recall"].includes(mode)){box.hidden=true;box.replaceChildren();return;}
 box.hidden=false;box.lang="en";
 const head=el("p","ヒント（表示中 "+hintCount+" / "+sentences.length+" 文）","sp-hint-title");head.lang="ja";
 box.replaceChildren(head,...sentences.slice(0,hintCount).map((s,idx)=>el("p",(idx+1)+". "+s)));
}
function renderDrillTools(){
 const bar=$("sp-drill-tools");bar.replaceChildren();
 if(!current)return;
 if(mode==="full"){
  const hideNext=el("button","次の段落を隠す");hideNext.type="button";hideNext.disabled=hiddenChunks.size>=current.script.length;
  hideNext.addEventListener("click",()=>{
   const nextIdx=current.script.findIndex((_,i)=>!hiddenChunks.has(i));
   if(nextIdx!==-1){hiddenChunks.add(nextIdx);renderScript();}
  });
  const showAll=el("button","すべて表示");showAll.type="button";showAll.disabled=hiddenChunks.size===0;
  showAll.addEventListener("click",()=>{hiddenChunks.clear();renderScript();});
  bar.append(hideNext,showAll,el("span","非表示: "+hiddenChunks.size+" / "+current.script.length,"sp-muted"));
 }else if(mode==="cloze"){
  const totalBlanks=current.script.reduce((sum,p)=>sum+core.clozeParts(p,current.cloze).filter(x=>x.type==="blank").length,0);
  const revealAll=el("button","空欄をすべて表示");revealAll.type="button";revealAll.disabled=revealedBlanks.size>=totalBlanks;
  revealAll.addEventListener("click",()=>{
   current.script.forEach((p,pi)=>core.clozeParts(p,current.cloze).forEach((part,bi)=>{if(part.type==="blank")revealedBlanks.add(pi+":"+bi);}));
   renderScript();
  });
  const resetBlanks=el("button","空欄をリセット");resetBlanks.type="button";resetBlanks.disabled=revealedBlanks.size===0;
  resetBlanks.addEventListener("click",()=>{revealedBlanks.clear();renderScript();});
  bar.append(revealAll,resetBlanks,el("span","開示: "+revealedBlanks.size+" / "+totalBlanks,"sp-muted"));
 }else{
  const nextHint=el("button",hintCount>=sentences.length?"すべて表示中":"次の1文を見る");nextHint.type="button";nextHint.disabled=hintCount>=sentences.length;
  nextHint.addEventListener("click",()=>{if(hintCount<sentences.length){hintCount++;renderHintBox();renderDrillTools();}});
  const resetHint=el("button","ヒントを隠す");resetHint.type="button";resetHint.disabled=hintCount===0;
  resetHint.addEventListener("click",()=>{hintCount=0;renderHintBox();renderDrillTools();});
  bar.append(nextHint,resetHint,el("span","ヒント: "+hintCount+" / "+sentences.length,"sp-muted"));
 }
}
function renderScript(focusSelector){
 if(!current)return;
 const box=$("sp-script");box.replaceChildren();box.lang=mode==="recall"?"ja":"en";
 box.classList.toggle("is-initials",mode==="initials");
 if(mode==="full"){
  current.script.forEach((p,idx)=>{
   const isHidden=hiddenChunks.has(idx);
   const chunk=el("div",undefined,"sp-chunk");
   const head=el("div",undefined,"sp-chunk-head");
   head.append(el("span","段落 "+(idx+1)+" / "+current.script.length,"sp-chunk-label"));
   const actions=el("div",undefined,"sp-chunk-actions");
   if(!isHidden){
    const play=el("button",undefined,"speech-button");play.type="button";play.dataset.speech=p;play.setAttribute("aria-pressed","false");
    play.append(el("span","この段落を再生","play-label"));
    const stopSpan=el("span","停止","stop-label");stopSpan.setAttribute("aria-hidden","true");play.append(stopSpan);
    actions.append(play);
   }
   const toggle=el("button",isHidden?"表示":"隠す");toggle.type="button";toggle.dataset.chunkToggle=String(idx);toggle.setAttribute("aria-pressed",String(isHidden));
   toggle.addEventListener("click",()=>{
    audio.stop();
    if(hiddenChunks.has(idx))hiddenChunks.delete(idx);else hiddenChunks.add(idx);
    renderScript('[data-chunk-toggle="'+idx+'"]');
   });
   actions.append(toggle);head.append(actions);chunk.append(head);
   if(isHidden){const placeholder=el("p","この段落を声に出してから「表示」で確認しましょう。","sp-chunk-hidden");placeholder.lang="ja";chunk.append(placeholder);}
   else chunk.append(el("p",p,"sp-chunk-text"));
   box.append(chunk);
  });
 }else if(mode==="cloze"){
  current.script.forEach((p,pi)=>{
   const para=el("p");
   core.clozeParts(p,current.cloze).forEach((part,bi)=>{
    if(part.type==="text"){para.append(part.value);return;}
    const key=pi+":"+bi, opened=revealedBlanks.has(key);
    const btn=el("button",opened?part.value:"________","sp-blank");
    btn.type="button";btn.dataset.blankKey=key;btn.setAttribute("aria-pressed",String(opened));
    btn.setAttribute("aria-label",opened?"答えを隠す: "+part.value:"空欄の答えを表示");
    btn.addEventListener("click",()=>{
     if(revealedBlanks.has(key))revealedBlanks.delete(key);else revealedBlanks.add(key);
     renderScript('[data-blank-key="'+key+'"]');
    });
    para.append(btn);
   });
   box.append(para);
  });
 }else if(mode==="initials"){
  for(const p of current.script)box.append(el("p",core.toInitials(p)));
 }else if(mode==="keywords"){
  const ul=el("ul");for(const k of current.keywords)ul.append(el("li",k));box.append(ul);
 }else{
  box.append(el("p","原稿を見ずに、1分前後を目安に説明してみましょう。"));
 }
 renderHintBox();
 renderDrillTools();
 audio.sync(box);
 controls();
 if(focusSelector)box.querySelector(focusSelector)?.focus({preventScroll:true});
}
function renderMode(next){
 if(!current)return;mode=next;audio.stop();hiddenChunks.clear();revealedBlanks.clear();hintCount=0;
 for(const b of $("sp-modes").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.mode===mode));
 $("sp-mode-hint").textContent=modeHints[mode]||"";
 $("sp-model-audio").hidden=mode!=="full";
 // Do not expose the full script through the audio button while in recall modes.
 $("sp-read-all").dataset.speech=mode==="full"?current.script.join(" "):"";
 $("sp-meaning").open=false;$("sp-expressions").open=false;
 audio.sync($("sp-model-audio"));renderScript();
}
function clearCheck(){
 $("sp-attempt").value="";
 $("sp-check-result").hidden=true;
 $("sp-check-result").replaceChildren();
}
function renderCheckResult(){
 if(!current)return;
 const attempt=$("sp-attempt").value.trim();
 const box=$("sp-check-result");box.hidden=false;box.replaceChildren();
 if(!attempt){box.append(el("p","暗唱した英文を入力してから照合してください。","sp-muted"));return;}
 const res=core.compareScript(current.script.join(" "),attempt,current.expressions);
 const hitCount=res.expressionHits.filter(h=>h.hit).length;
 const summary=el("p",undefined,"sp-check-summary");
 const acc=el("span");acc.append("一致率 ",el("strong",res.accuracy+"%"));
 const words=el("span","語数 "+res.matched+" / "+res.total+"（入力 "+res.attemptWords+" 語）");
 const exps=el("span","表現 "+hitCount+" / "+res.expressionHits.length);
 summary.append(acc,words,exps);
 const legend=el("p","下線・赤枠＝抜け・言い違い（原稿の語）　取り消し線＝入力に多い語","sp-legend");
 const diff=el("div",undefined,"sp-diff");diff.lang="en";
 res.ops.forEach((op,idx)=>{
  if(idx>0)diff.append(" ");
  if(op.type==="match")diff.append(op.word);
  else if(op.type==="miss")diff.append(el("span",op.word,"sp-diff-miss"));
  else diff.append(el("span",op.word,"sp-diff-extra"));
 });
 const hits=el("ul",undefined,"sp-hits");
 for(const h of res.expressionHits){
  const li=el("li",(h.hit?"✓ ":"・")+h.en,h.hit?"is-hit":undefined);li.lang="en";hits.append(li);
 }
 box.append(summary,legend,diff,hits);
 const prev=reciteState[current.id]||{};
 const prevRank=prev.highestMode?modeRank[prev.highestMode]??-1:-1;
 const bestMode=(modeRank[mode]??0)>=prevRank?mode:prev.highestMode;
 const next={bestAccuracy:Math.max(prev.bestAccuracy||0,res.accuracy),highestMode:bestMode,checks:(prev.checks||0)+1};
 reciteState[current.id]=next;
 if(!saveRecite())box.append(el("p","記録を保存できませんでした。このタブ内のみ有効です。","sp-muted"));
 list();
}
function select(l,focus=false){
 if(busy())return;
 if(current?.id!==l.id){clearClip();updateTime(0);$("sp-record-status").textContent=recordingSupported?"":"このブラウザではマイク録音を利用できません。";}
 audio.stop();current=l;sentences=core.splitSentences(l.script);selectedRating=null;
 $("sp-lesson").hidden=false;$("sp-label").textContent=(l.collection==="authentic"?"AUTHENTIC ENGLISH":"SCIENTIFIC ENGLISH")+" / "+l.id.toUpperCase();
 $("sp-title").textContent=l.title;$("sp-subtitle").textContent=l.subtitle;$("sp-wordcount").textContent=l.script.join(" ").split(/\s+/).length+" words · "+l.script.length+" 段落 / "+sentences.length+" 文 · 約1分";
 $("sp-source").hidden=!l.source;
 if(l.source){const s=l.source;$("sp-source-info").textContent=s.speaker+" · "+s.title+" · "+s.date+" · "+core.formatTime(s.start)+"–"+core.formatTime(s.end);
  $("sp-video").href="https://www.youtube.com/watch?v="+s.videoId+"&t="+s.start+"s";$("sp-transcript").href=s.transcript;
 }else{$("sp-video").removeAttribute("href");$("sp-transcript").removeAttribute("href");$("sp-source-info").textContent="";}
 $("sp-ja").textContent=l.ja;
 $("sp-expression-list").replaceChildren(...l.expressions.map(e=>{const x=el("article",undefined,"sp-expression");const example=el("p",e.example,"english");example.lang="en";x.append(el("strong",e.en),el("p",e.ja),example);return x;}));
 $("sp-questions").replaceChildren(...l.questions.map(q=>el("li",q)));
 const prev=reviewState[stateKey(l)];$("sp-feedback").textContent=prev?"次回復習："+new Date(prev.due).toLocaleString("ja-JP"):"";
 for(const b of $("sp-grades").querySelectorAll("button")){b.disabled=false;b.setAttribute("aria-pressed","false");}
 clearCheck();$("sp-check-panel").open=false;
 renderMode("full");list();if(focus){$("sp-title").focus({preventScroll:true});$("sp-lesson").scrollIntoView({block:"start"});}
}
for(const id of ["sp-search","sp-collection","sp-category"])$(id).addEventListener(id==="sp-search"?"input":"change",list);
$("sp-modes").addEventListener("click",e=>{const b=e.target.closest("button[data-mode]");if(b)renderMode(b.dataset.mode);});
$("sp-targets").addEventListener("click",e=>{
 const b=e.target.closest("button[data-limit]");if(!b||busy())return;
 limit=Number(b.dataset.limit)||60;
 for(const x of $("sp-targets").querySelectorAll("button"))x.setAttribute("aria-pressed",String(x===b));
 updateTime(0);
});
$("sp-check").addEventListener("click",renderCheckResult);
$("sp-check-clear").addEventListener("click",clearCheck);
$("sp-today").addEventListener("click",()=>{const next=learning.queue(data.lessons,prefix,reviewState,Date.now(),1)[0];if(next){$("sp-search").value="";$("sp-collection").value="";$("sp-category").value="";select(next,true);}});
$("sp-grades").addEventListener("click",e=>{
 const b=e.target.closest("button[data-rating]");if(!b||!current||selectedRating)return;
 const grade=b.dataset.rating;reviewState[stateKey(current)]=learning.schedule(reviewState[stateKey(current)],grade,Date.now());selectedRating=grade;
 const stored=save(),r=reviewState[stateKey(current)];
 for(const x of $("sp-grades").querySelectorAll("button")){x.disabled=true;x.setAttribute("aria-pressed",String(x===b));}
 $("sp-feedback").textContent="次の復習："+(grade==="again"?"約10分後":r.interval+"日後")+(stored?"":"（保存できませんでした。このタブ内のみ有効です）");reviewSummary();list();
});
// Bounded local recording; no upload, no speech scoring, no audio persistence.
let recorder=null,stream=null,clipURL=null,chunks=[],timer=null,start=0,pending=false,discarding=false,generation=0;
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
function elapsed(){return Math.min(limit,Math.floor((performance.now()-start)/1000));}
function tick(){
 const n=elapsed();updateTime(n);
 if(!warnedFinal&&limit-n<=15&&n<limit){warnedFinal=true;$("sp-record-status").textContent="録音中…（残り15秒・まとめへ）";}
 if(n>=limit)stopRecording();
}
$("sp-record").addEventListener("click",async()=>{
 if(busy()||!recordingSupported)return;
 if(clipURL&&!window.confirm("前の録音を破棄して新しく録音しますか？"))return;
 const id=++generation;pending=true;discarding=false;warnedFinal=false;audio.stop();controls();$("sp-record-status").textContent="マイクの使用許可を確認中…";
 try{
  const media=await navigator.mediaDevices.getUserMedia({audio:true});
  if(id!==generation){media.getTracks().forEach(t=>t.stop());return;}
  stream=media;const rec=new MediaRecorder(stream);recorder=rec;chunks=[];
  rec.ondataavailable=e=>{if(id===generation&&e.data.size)chunks.push(e.data);};
  rec.onerror=()=>{if(id!==generation)return;discarding=true;$("sp-record-status").textContent="録音に失敗しました。";stopRecording();};
  rec.onstop=()=>{
   if(id!==generation)return;clearInterval(timer);timer=null;const n=elapsed();updateTime(n);
   const type=rec.mimeType||chunks[0]?.type||"audio/webm",blob=new Blob(chunks,{type});chunks=[];recorder=null;stopTracks();
   if(!discarding&&blob.size){
    clipURL=URL.createObjectURL(blob);const p=$("sp-playback");p.src=clipURL;p.hidden=false;
    const link=$("sp-download");link.href=clipURL;link.download="speaking-"+current.id+"."+(type.includes("mp4")?"m4a":type.includes("ogg")?"ogg":type.includes("wav")?"wav":"webm");link.hidden=false;$("sp-discard").hidden=false;
    $("sp-record-status").textContent="録音終了。再生して確認できます。";
   }else if(!discarding)$("sp-record-status").textContent="音声が取得できませんでした。";
   controls();
  };
  rec.start(1000);clearClip();start=performance.now();updateTime(0);timer=setInterval(tick,250);$("sp-record-status").textContent="録音中…";
 }catch(e){if(id===generation){recorder=null;stopTracks();$("sp-record-status").textContent="録音を開始できません。マイクの許可と接続を確認してください。";}}
 finally{if(id===generation){pending=false;controls();}}
});
$("sp-stop").addEventListener("click",stopRecording);
$("sp-discard").addEventListener("click",()=>{clearClip();$("sp-record-status").textContent="録音を削除しました。";updateTime(0);});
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
