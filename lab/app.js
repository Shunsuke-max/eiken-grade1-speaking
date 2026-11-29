"use strict";
const D=window.EXPRESSION_DEMO;
const $=id=>document.getElementById(id);
const pages={overview:"Overview",sources:"Sources",pipeline:"Pipeline",quality:"Data Quality",review:"Review Workspace",experiments:"Experiment Lab",releases:"Releases"};
const fresh=()=>({selected:new Set(),reviews:{},jobs:[],gold:null});
let S=fresh();
let current="overview";
let serial=0;
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const chip=(t,c="")=>'<span class="chip '+c+'">'+esc(t)+'</span>';
const heading=(t,d)=>'<div class="heading"><div class="eyebrow">Expression Lab / Demo</div><h1>'+esc(t)+'</h1><div class="subtitle">'+esc(d)+'</div></div>';
const metric=(t,n,d)=>'<div class="metric"><span>'+esc(t)+'</span><strong>'+esc(n)+'</strong><small>'+esc(d)+'</small></div>';
const metrics=items=>'<div class="metrics">'+items.map(x=>metric(...x)).join("")+'</div>';
const table=(headers,rows)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
const state=id=>S.reviews[id]?.decision==="approve"?"承認済み":S.reviews[id]?.decision==="reject"?"却下":S.selected.has(id)?"レビュー待ち":"抽出候補";
const approved=()=>Object.entries(S.reviews).filter(([,r])=>r.decision==="approve");
const bar=(name,n,max)=>'<div class="bar-row"><span>'+esc(name)+'</span><div class="track"><div class="fill" style="width:'+Math.round(n/max*100)+'%"></div></div><span class="num">'+n+'</span></div>';
function overview(){
 return heading("Overview","英語表現の収集から公開候補まで、一つのワークスペースで追跡する。")+
 metrics([["原文",D.documents.length,"合成記事・対話"],["抽出候補",D.candidates.length,"合成データ"],["レビュー待ち",[...S.selected].filter(id=>!S.reviews[id]).length,"取り込み済み候補"],["承認済み",approved().length,"このタブ内の判断"]])+
 '<div class="panels"><section class="panel"><div class="panel-head"><h2>Pipeline status</h2>'+chip("SIMULATION")+'</div>'+
 D.steps.map(([a,b],i)=>'<div class="step"><span class="step-no">'+String(i+1).padStart(2,"0")+'</span><div><strong>'+esc(a)+'</strong><small>'+esc(b)+'</small></div>'+chip(i<2?"サンプルあり":i===2&&S.selected.size?"候補あり":i===4&&approved().length?"承認あり":i===5&&S.gold?"生成済み":"未実行",i<2?"good":"")+'</div>').join("")+
 '</section><section class="panel"><h2>Source distribution</h2>'+bar("合成記事",1,2)+bar("合成トランスクリプト",2,2)+'<p class="muted">実際の取得数ではありません。Sourcesで原文と候補の対応を確認できます。</p><div class="actions"><button data-nav="sources">収集候補を見る</button></div></section><section class="panel full"><h2>Expression inbox</h2>'+table(["表現","分類","出典","状態"],D.candidates.map(r=>[esc(r.phrase),esc(r.category),esc(r.source),chip(state(r.id),S.reviews[r.id]?.decision==="approve"?"good":"")]))+'</section></div>';
}
function sources(){
 return heading("Sources","合成記事・字幕から抽出された表現を確認し、処理対象へ追加する。")+
 '<section class="panel"><h2>Source documents</h2>'+D.documents.map(d=>'<div class="record"><small class="muted">'+esc(d.source+" · "+d.type)+'</small><p><strong>'+esc(d.title)+'</strong></p><p>'+esc(d.text)+'</p></div>').join("")+'</section><section class="panel"><div class="panel-head"><h2>Extracted expressions</h2>'+chip("合成抽出結果")+'</div><p class="muted">候補を選択すると、処理・レビュー対象として取り込みます。</p>'+
 table(["選択","表現","出現数","出典","状態"],D.candidates.map(r=>['<input type="checkbox" data-pick="'+r.id+'" aria-label="'+esc(r.phrase)+'を選択" '+(S.selected.has(r.id)?"disabled checked":"")+'>',esc(r.phrase),esc(r.frequency),esc(r.source),chip(state(r.id))]))+
 '<div class="actions"><button id="promote">選択候補を取り込む（模擬）</button><button class="secondary" data-nav="pipeline">Pipelineへ</button></div><p class="status" id="source-status" role="status"></p></section>';
}
function pipeline(){
 return heading("Pipeline","固定された処理ジョブを模擬実行する。実際のPythonプロセスは起動しない。")+
 metrics([["対象候補",S.selected.size,"このタブ内"],["登録ジョブ",S.jobs.length,"模擬履歴"],["正常終了",S.jobs.filter(j=>j.state==="正常終了").length,"模擬処理"],["レビュー",approved().length,"承認済み"]])+
 '<section class="panel"><h2>Run a job</h2><label for="stage">処理工程</label><select id="stage"><option>Cleaning</option><option>Alignment</option><option>Evaluation</option></select><div class="actions"><button id="run" '+(!S.selected.size?"disabled":"")+'>模擬ジョブを実行</button><button class="secondary" data-nav="sources">対象候補を選択</button></div><p class="muted">選択した工程の模擬ジョブを登録して状態を切り替えます。推論・収集は行いません。</p></section><section class="panel"><h2>Job history</h2>'+
 (S.jobs.length?table(["ジョブID","工程","入力件数","状態"],S.jobs.map(j=>[esc(j.id),esc(j.stage),esc(j.count),chip(j.state,j.state==="正常終了"?"good":"warn")])):'<div class="empty">ジョブはまだありません。</div>')+'</section>';
}
function quality(){
 return heading("Data Quality","合成レコードの指摘と、処理対象に含まれるレコードを確認する。")+
 '<section class="panel"><h2>Issues</h2><label for="issue-filter">表示対象</label><select id="issue-filter"><option value="all">すべて</option><option value="selected">取り込み済み</option><option value="pending">レビュー待ち</option></select><div id="quality-table"></div><p class="muted">指摘は合成データに設定済みの例で、実際のNLP検出結果ではありません。</p></section>';
}
function qualityTable(){
 const filter=$("issue-filter").value;
 const records=D.candidates.filter(r=>filter==="all"||filter==="selected"&&S.selected.has(r.id)||filter==="pending"&&S.selected.has(r.id)&&!S.reviews[r.id]);
 $("quality-table").innerHTML=records.length?table(["原文","原訳","指摘","状態"],records.map(r=>[esc(r.original),esc(r.originalJa||"—"),chip(r.issue,"warn"),chip(state(r.id))])):'<div class="empty">該当するレコードはありません。</div>';
}
function review(){
 const items=D.candidates.filter(r=>S.selected.has(r.id));
 return heading("Review Workspace","候補の編集、承認、却下を合成データで体験する。")+
 (items.length?'<section class="panel"><label for="review-item">処理対象</label><select id="review-item">'+items.map(r=>'<option value="'+r.id+'">'+esc(r.phrase+" · "+state(r.id))+'</option>').join("")+'</select><div id="review-detail"></div></section>':'<section class="panel"><div class="empty">Sourcesから候補を取り込むと、ここでレビューできます。<div class="actions"><button data-nav="sources">Sourcesを開く</button></div></div></section>');
}
function reviewDetail(){
 const r=D.candidates.find(x=>x.id===$("review-item").value),old=S.reviews[r.id];
 const details='<div class="comparison"><div><h3>Original</h3><div class="record"><strong>'+esc(r.original)+'</strong><p>'+esc(r.originalJa||"日本語訳なし")+'</p></div>'+chip(r.issue,"warn")+'</div><div><h3>Candidate</h3><div class="record"><strong>'+esc(old?.phrase||r.phrase)+'</strong><p>'+esc(old?.meaning||r.meaning)+'</p><p class="muted">'+esc(old?.usage||r.usage)+'</p></div></div></div>';
 $("review-detail").innerHTML=details+(old?'<p class="status">'+esc(state(r.id)+" · "+old.reason)+'</p><p class="muted">判断はこのデモ内では確定済みです。変更する場合はデモを初期化してください。</p>':'<form id="review-form"><label for="phrase">英語表現</label><input id="phrase" required maxlength="150" value="'+esc(r.phrase)+'"><label for="meaning">日本語の意味</label><textarea id="meaning" required maxlength="500">'+esc(r.meaning)+'</textarea><label for="usage">使い方</label><textarea id="usage" required maxlength="500">'+esc(r.usage)+'</textarea><label for="reason">判断理由</label><textarea id="reason" required maxlength="500" placeholder="例：意味・用法を確認"></textarea><label class="check"><input type="checkbox" id="confirm">合成データに対する模擬レビューであることを確認しました。</label><div class="actions"><button type="submit" name="decision" value="approve">模擬承認</button><button class="secondary" type="submit" name="decision" value="reject">模擬却下</button></div><p class="status" id="review-status"></p></form>');
 $("review-form")?.addEventListener("submit",e=>{
  e.preventDefault();
  const decision=e.submitter?.value;
  if(!["approve","reject"].includes(decision))return;
  if(!$("confirm").checked||!["phrase","meaning","usage","reason"].every(id=>$(id).value.trim())){$("review-status").textContent="必須項目と確認チェックを入力してください。";return;}
  S.reviews[r.id]={decision,phrase:$("phrase").value.trim(),meaning:$("meaning").value.trim(),usage:$("usage").value.trim(),reason:$("reason").value.trim()};S.gold=null;render();
 });
}
function experiments(){
 const X=t=>62+(t-.5)/.3*456,Y=f=>214-f*176;
 const grid=[0,.25,.5,.75,1].map(n=>'<line class="grid" x1="62" x2="518" y1="'+Y(n)+'" y2="'+Y(n)+'"/><text x="49" y="'+(Y(n)+4)+'" text-anchor="end">'+n.toFixed(2)+'</text>').join("");
 const points=k=>D.thresholds.map(r=>X(r.t)+","+Y(r[k])).join(" ");
 const labels=D.thresholds.map(r=>'<text x="'+X(r.t)+'" y="235" text-anchor="middle">'+r.t.toFixed(2)+'</text>').join("");
 return heading("Experiment Lab","共通の合成ラベルを使った閾値比較の表示例。")+
 '<section class="panel"><div class="panel-head"><h2>Threshold comparison</h2>'+chip("仮想値・実測ではない","warn")+'</div><svg class="chart" viewBox="0 0 560 252" role="img" aria-label="合成F1スコアの閾値比較。下の表と数値表示も参照。">'+grid+'<polyline class="series" points="'+points("f")+'"/><polyline class="other" points="'+points("b")+'"/>'+D.thresholds.map(r=>'<circle cx="'+X(r.t)+'" cy="'+Y(r.f)+'" r="4"/>').join("")+labels+'</svg><div class="legend"><b>━━ Model A (synthetic)</b><i>┄┄ Model B (synthetic)</i></div><label for="threshold">閾値を選択</label><select id="threshold">'+D.thresholds.map((r,i)=>'<option value="'+i+'" '+(i===2?"selected":"")+'>'+r.t.toFixed(2)+'</option>').join("")+'</select><div id="threshold-result"></div></section>'+
 '<section class="panel"><h2>Frozen comparison fixture</h2>'+table(["Threshold","Precision A","Recall A","F1 A","F1 B"],D.thresholds.map(r=>[r.t.toFixed(2),r.p.toFixed(3),r.r.toFixed(3),r.f.toFixed(3),r.b.toFixed(3)]))+'<p class="muted">例示用の数値です。モデルの品質、実験の成功や推論結果を示しません。</p></section>';
}
function thresholdResult(){const r=D.thresholds[Number($("threshold").value)];$("threshold-result").innerHTML=metrics([["Precision A",r.p.toFixed(3),"仮想値"],["Recall A",r.r.toFixed(3),"仮想値"],["F1 A",r.f.toFixed(3),"仮想値"],["F1 B",r.b.toFixed(3),"仮想値"]]);}
function releases(){
 const rows=approved();
 return heading("Releases","承認済み合成候補から、公開前のプレビューを作る。")+
 '<section class="panel"><h2>Approved expressions</h2>'+(rows.length?table(["表現","意味","状態"],rows.map(([,r])=>[esc(r.phrase),esc(r.meaning),chip("模擬承認済み","good")])):'<div class="empty">承認された候補はありません。</div>')+
 '<div class="actions"><button id="gold" '+(!rows.length?"disabled":"")+'>Goldプレビューを生成</button><button class="secondary" data-nav="review">レビューへ</button></div></section>'+
 (S.gold?'<section class="panel"><h2>Gold preview '+chip("合成データ")+'</h2><pre class="mono" style="white-space:pre-wrap">'+esc(JSON.stringify(S.gold,null,2))+'</pre><p class="muted">閲覧専用の模擬データです。公開用conversation.jsonとは異なる形式で、GitHubに送信されません。</p></section>':'');
}
const renderers={overview,sources,pipeline,quality,review,experiments,releases};
function render(){
 current=location.hash.slice(1);if(!Object.hasOwn(pages,current))current="overview";
 $("breadcrumb").textContent=pages[current];document.title=pages[current]+" | Expression Lab";
 document.querySelectorAll("[data-page]").forEach(a=>{if(a.dataset.page===current)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current")});
 $("view").innerHTML=renderers[current]();
 $("view").querySelectorAll("[data-nav]").forEach(b=>b.onclick=()=>{location.hash=b.dataset.nav});
 if(current==="sources")$("promote").onclick=()=>{const checked=[...$("view").querySelectorAll("[data-pick]:checked:not(:disabled)")];if(!checked.length){$("source-status").textContent="候補を選択してください。";return;}checked.forEach(x=>S.selected.add(x.dataset.pick));render();$("source-status").textContent=checked.length+"件を模擬取り込みしました。";};
 if(current==="pipeline")$("run").onclick=()=>{const job={id:"demo-job-"+(++serial),stage:$("stage").value,count:S.selected.size,state:"実行中"};S.jobs.unshift(job);render();setTimeout(()=>{if(S.jobs.includes(job)){job.state="正常終了";if(current==="pipeline"||current==="overview")render();}},550);};
 if(current==="quality"){$("issue-filter").onchange=qualityTable;qualityTable();}
 if(current==="review"&&$("review-item")){$("review-item").onchange=reviewDetail;reviewDetail();}
 if(current==="experiments"){$("threshold").onchange=thresholdResult;thresholdResult();}
 if(current==="releases")$("gold").onclick=()=>{S.gold={demo:true,publication:false,records:approved().map(([id,r])=>({id,phrase:r.phrase,meaning:r.meaning,usage:r.usage}))};render();};
}
window.addEventListener("hashchange",render);
$("reset").onclick=()=>{if(window.confirm("このタブのデモ操作を初期化しますか？")){S=fresh();serial=0;render();}};
render();
