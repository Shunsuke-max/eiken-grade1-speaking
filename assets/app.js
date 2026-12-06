"use strict";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const audio=window.ExpressionAudio;
const speechIcon='<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path class="play-icon" d="M8 5v14l11-7z"/><rect class="stop-icon" x="6" y="6" width="12" height="12" rx="1"/></svg>';
const speechLabels={phrase:"表現を再生",example:"例文を再生",question:"A を再生",dialogue:"対話全体を再生","practice-answer":"応答例を再生"};
function pronunciationButton(text){return '<button type="button" class="pronunciation-button" data-pronunciation="'+esc(text)+'" aria-label="発音練習: '+esc(text)+'">発音練習</button>';}
function speechButton(text,label,kind=""){const btn='<button type="button" class="speech-button" data-kind="'+esc(kind)+'" data-speech="'+esc(text)+'" aria-label="'+esc(label)+'" aria-pressed="false">'+speechIcon+'<span class="play-label">'+esc(speechLabels[kind]||"再生")+'</span><span class="stop-label" aria-hidden="true">停止</span></button>';return ["phrase","practice-answer"].includes(kind)?'<span class="spoken-actions">'+btn+pronunciationButton(text)+'</span>':btn;}
let collection="conversation", data=null, visible=[], current=null, request=0;
let progress={};try{progress=JSON.parse(localStorage.getItem("expression-progress-v1")||"{}")||{};}catch{}
const learning=window.ExpressionLearning;
let storedLearning=null;try{storedLearning=JSON.parse(localStorage.getItem("expression-learning-v1")||"null");}catch{}
let learningState=learning.restore(storedLearning,progress,Date.now()), session=null, practiceOrigin=null;
const cache=new Map();
function saveLearning(){try{localStorage.setItem("expression-learning-v1",JSON.stringify(learningState));$("learning-storage").textContent="";}catch{$("learning-storage").textContent="記録を保存できません。このタブを閉じると失われる場合があります。";}}
function refreshLearning(){
 if(!data){$("learning-start").disabled=true;$("learning-summary").textContent="";for(const id of ["learning-due","learning-scheduled","learning-new"])$(id).textContent="—";return;}
 const s=learning.summary(data.records,collection,learningState,Date.now());
 $("learning-due").textContent=s.due.length;$("learning-scheduled").textContent=s.scheduled.length;$("learning-new").textContent=s.fresh.length;
 $("learning-start").disabled=!s.due.length&&!s.fresh.length;
 $("learning-summary").textContent=s.due.length||s.fresh.length?"":"今日の復習は完了しました。";
}
function endSession(){session=null;$("practice-progress").hidden=true;$("learning-session").hidden=true;}
function closePractice(){audio.stop();$("practice").hidden=true;current=null;endSession();document.body.classList.remove("practice-active");}
function beginManual(r,origin){endSession();practiceOrigin=origin;practice(r);}
function restorePracticeFocus(){const origin=practiceOrigin;practiceOrigin=null;const target=origin?.isConnected&&!origin.disabled?origin:$("learning-start").disabled?$("learning-limit"):$("learning-start");target.focus({preventScroll:true});target.scrollIntoView({block:"center"});}
function renderComparison(){
 const groups=data?.comparisonGroups||[], box=$("learning-comparison"), select=$("comparison-group");
 box.hidden=!groups.length;select.replaceChildren();$("comparison-members").replaceChildren();
 for(const g of groups){const o=document.createElement("option");o.value=g.id;o.textContent=g.label;select.append(o);}showComparison();
}
function showComparison(){
 const g=data?.comparisonGroups?.find(g=>g.id===$("comparison-group").value);
 $("comparison-members").replaceChildren();$("comparison-intent").textContent=g?.intent||"";if(!g)return;
 for(const m of g.members){const r=data.records.find(r=>r.id===m.expressionId);if(!r)continue;
 const div=document.createElement("article");div.className="comparison-member";
 div.innerHTML="<div class='spoken-line'><h3>"+esc(r.phrase)+"</h3>"+speechButton(r.phrase,"表現を再生: "+r.phrase,"phrase")+"</div><p>"+esc(m.distinction)+"</p>";
 const b=document.createElement("button");b.type="button";b.textContent="この表現を練習";b.addEventListener("click",()=>beginManual(r,b));div.append(b);$("comparison-members").append(div);}
 audio.sync($("comparison-members"));
}
function startDaily(){
 if(!data)return;const items=learning.queue(data.records,collection,learningState,Date.now(),Number($("learning-limit").value));
 if(!items.length){refreshLearning();return;}practiceOrigin=$("learning-start");session={items,index:0,graded:0};practice(items[0]);
}
function nextPractice(){
 if(!session){random();return;}session.index++;
 if(session.index<session.items.length){practice(session.items[session.index]);return;}
 const done=session.graded,total=session.items.length;closePractice();refreshLearning();
 $("learning-summary").textContent="練習終了： "+done+" / "+total+" 件を評価済み。";
 restorePracticeFocus();
}
const key=r=>collection+":"+r.id;
function mark(r,level){const k=key(r);learningState[k]=learning.schedule(learningState[k],level,Date.now());progress[k]=level==="again"||level==="hard"?"again":"known";saveLearning();try{localStorage.setItem("expression-progress-v1",JSON.stringify(progress));}catch{} if(session)session.graded++;refreshLearning();const next=learningState[k];$("learning-feedback").textContent="次の復習："+(level==="again"?"約10分後":next.interval+"日後");for(const b of $("answer").querySelectorAll("[data-grade]")){b.disabled=true;b.classList.toggle("selected-grade",b.dataset.grade===level);b.setAttribute("aria-pressed",String(b.dataset.grade===level));}$("next").classList.add("learning-primary");$("next").textContent=session&&session.index===session.items.length-1?"練習を終了":"次の問題";$("next").focus({preventScroll:true});}
async function load(name){
 closePractice();practiceOrigin=null;const seq=++request;collection=name;data=null;refreshLearning();$("learning-comparison").hidden=true;visible=[];current=null;$("practice").hidden=true;$("library").replaceChildren();$("empty").hidden=true;$("status").textContent="読み込み中…";$("random").disabled=true;$("count").textContent="";for(const id of ["total","examples-total","category-total"])$(id).textContent="—";
 for(const id of ["conversation","eiken"])$(id).setAttribute("aria-pressed",String(id===name));
 $("priority-wrap").hidden=name!=="eiken";$("priority").checked=false;$("search").value="";$("category").innerHTML='<option value="">すべてのカテゴリー</option>';
 try{let result=cache.get(name);if(!result){const response=await fetch("data/"+name+".json");if(!response.ok)throw Error("HTTP "+response.status);result=await response.json();if(result.schemaVersion!==1||!Array.isArray(result.records)||!Array.isArray(result.categories))throw Error("Unsupported schema");cache.set(name,result);}if(seq!==request)return;data=result;
 $("total").textContent=data.records.length;$("examples-total").textContent=data.records.reduce((n,r)=>n+r.examples.length,0);$("category-total").textContent=data.categories.length;
 for(const c of data.categories){const o=document.createElement("option");o.value=c.id;o.textContent=c.label;$("category").append(o);} $("status").textContent="";render();refreshLearning();renderComparison();saveLearning();
 }catch(err){if(seq!==request)return;$("status").textContent="読み込めませんでした。ページを再読み込みしてください。";console.error(err);}
}
function highlighted(e){let text=e.en,out="";for(const h of e.highlights||[]){const i=text.indexOf(h);if(i<0)continue;out+=esc(text.slice(0,i))+'<strong class="target">'+esc(h)+'</strong>';text=text.slice(i+h.length);}return out+esc(text);}
function example(e,i){
 const n=String(i+1).padStart(2,"0");
 return '<div class="example"><div class="example-head"><span class="example-number">例文 '+n+'</span>'+speechButton(e.en,"例文 "+n+" を再生: "+e.en,"example")+'</div><div class="example-body">'+(e.question?'<p class="question"><span class="speaker-label">A</span>'+esc(e.question)+'</p>':'')+'<p class="english">'+(e.question?'<span class="answer-label">B</span>':'')+highlighted(e)+'</p><p class="translation">'+esc(e.ja)+'</p><div class="'+(e.question?'dialogue-audio':'example-actions')+'">'+(e.question?speechButton(e.question,"相手の発言 A を再生: "+e.question,"question")+speechButton(e.question+"\n"+e.en,"対話全体を再生","dialogue"):'')+pronunciationButton(e.en)+'</div></div></div>';
}
function card(r){const article=document.createElement("article");article.className="card";article.id="p"+r.id;
 article.innerHTML='<div class="card-top"><span class="phrase-number">No. '+esc(r.id)+'</span>'+(r.priority?'<span class="priority-badge">優先表現</span>':'')+(r.register?'<span class="register">'+esc({casual:"くだけた会話",polite:"丁寧",neutral:"標準"}[r.register]||r.register)+'</span>':'')+'</div><div class="spoken-line phrase-line"><h3>'+esc(r.phrase)+'</h3>'+speechButton(r.phrase,"表現を再生: "+r.phrase,"phrase")+'</div><p class="meaning">'+esc(r.meaning)+'</p>'+r.examples.map(example).join("")+(r.usage?'<p class="usage"><span>使い方</span>'+esc(r.usage)+'</p>':'');
 const button=document.createElement("button");button.type="button";button.textContent="この表現を練習";button.className="card-practice";button.addEventListener("click",()=>beginManual(r,button));article.append(button);return article;}
function render(){if(!data)return;audio.stop();const q=$("search").value.trim().toLocaleLowerCase(), terms=q.split(/\s+/).filter(Boolean), numeric=/^\d{1,3}$/.test(q)&&collection==="eiken"?q.padStart(3,"0"):null;
 visible=data.records.filter(r=>(!$("category").value||r.category===$("category").value)&&(!$("priority").checked||r.priority)&&(numeric?r.id===numeric:terms.every(t=>JSON.stringify(r).toLocaleLowerCase().includes(t))));
 const fragment=document.createDocumentFragment();for(const cat of data.categories){const records=visible.filter(r=>r.category===cat.id);if(!records.length)continue;const section=document.createElement("section");section.className="category";const head=document.createElement("header");head.className="category-header";head.innerHTML="<h2>"+esc(cat.label)+"</h2><p>"+records.length+" 表現</p>";section.append(head,...records.map(card));fragment.append(section);} $("library").replaceChildren(fragment);audio.sync($("library"));$("empty").hidden=visible.length>0;$("random").disabled=!visible.length;$("next").disabled=!session&&!visible.length;
 $("count").textContent=visible.length+" 表現 / "+visible.reduce((n,r)=>n+r.examples.length,0)+" 用例";$("reset-filters").hidden=!($("search").value||$("category").value||$("priority").checked);if(current&&!session&&!visible.some(r=>r.id===current.id)){closePractice();practiceOrigin=null;}}
function resetFilters(){$("search").value="";$("category").value="";$("priority").checked=false;render();$("search").focus();}
function practice(r){audio.stop();current=r;document.body.classList.add("practice-active");$("practice-progress").hidden=!session;$("session-progress").max=session?.items.length||1;$("session-progress").value=session?session.index+1:0;$("learning-session").hidden=!session;$("learning-session").textContent=session?"DAILY PRACTICE · "+(session.index+1)+" / "+session.items.length:"";$("next").disabled=false;$("next").classList.remove("learning-primary");$("next").textContent="スキップ";$("reveal").hidden=false;const e=r.examples[Math.floor(Math.random()*r.examples.length)];$("partner").textContent=e.question||"日本語から英語へ";const pb=$("partner-speech");pb.hidden=!e.question;pb.dataset.speech=e.question||"";pb.innerHTML=speechIcon+'<span class="play-label">相手の発言を再生</span><span class="stop-label" aria-hidden="true">停止</span>';pb.setAttribute("aria-label","相手の発言を再生");audio.sync($("practice"));$("cue").textContent=e.ja;$("answer").replaceChildren();$("answer").hidden=true;$("reveal").setAttribute("aria-expanded","false");$("reveal").disabled=false;
 const p=document.createElement("p");p.className="english";p.textContent=e.en;const ja=document.createElement("p");ja.className="translation";ja.textContent=e.ja;const note=document.createElement("p");note.className="usage";note.textContent=r.usage||r.meaning; const line=document.createElement("div");line.className="spoken-line";line.append(p);line.insertAdjacentHTML("beforeend",speechButton(e.en,"応答例を再生","practice-answer"));$("answer").append(line,ja,note);audio.sync($("answer"));
 const grades=document.createElement("div");grades.className="learning-grades";for(const [level,label] of [["again","もう一度"],["hard","難しかった"],["known","言えた"],["easy","余裕で言えた"]]){const b=document.createElement("button");b.type="button";b.dataset.grade=level;b.setAttribute("aria-pressed","false");b.textContent=label;b.addEventListener("click",()=>mark(r,level));grades.append(b);}$("answer").append(grades);const feedback=document.createElement("p");feedback.id="learning-feedback";feedback.setAttribute("role","status");$("answer").append(feedback); $("practice").hidden=false;$("practice").scrollIntoView({behavior:"smooth",block:"center"});$("reveal").focus({preventScroll:true});}
function random(){let pool=visible.filter(r=>r.id!==current?.id);if(!pool.length)pool=visible;const review=pool.filter(r=>progress[key(r)]==="again");if(review.length&&Math.random()<.6)pool=review;if(pool.length)practice(pool[Math.floor(Math.random()*pool.length)]);}
$("conversation").addEventListener("click",()=>load("conversation"));$("eiken").addEventListener("click",()=>load("eiken"));$("search").addEventListener("input",render);$("category").addEventListener("change",render);$("priority").addEventListener("change",render);$("jp").addEventListener("change",()=>document.body.classList.toggle("jp-off",!$("jp").checked));$("learning-start").addEventListener("click",startDaily);$("comparison-group").addEventListener("change",()=>{audio.stop();showComparison();});$("random").addEventListener("click",()=>{endSession();practiceOrigin=$("random");random();});$("reset-filters").addEventListener("click",resetFilters);$("empty-reset").addEventListener("click",resetFilters);$("next").addEventListener("click",nextPractice);$("close").addEventListener("click",()=>{closePractice();restorePracticeFocus();});$("reveal").addEventListener("click",()=>{$("answer").hidden=false;$("reveal").setAttribute("aria-expanded","true");$("reveal").disabled=true;$("reveal").hidden=true;$("answer").querySelector("[data-grade]")?.focus({preventScroll:true});});load("conversation");
