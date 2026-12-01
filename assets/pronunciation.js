"use strict";
(() => {
  const dialog=document.createElement("dialog");
  dialog.className="pronunciation-dialog";
  dialog.innerHTML='<h2>発音練習 <small>試験版</small></h2><p class="pronunciation-target"></p><p>米国英語の辞書音素と比較します。初回は約122MBのモデルと実行用ファイルを取得します。録音は端末内で処理し、サーバーへ送信しません。</p><div class="pronunciation-actions"><button type="button" data-speech="" data-kind="example">お手本を聴く</button><button type="button" data-action="record">録音開始</button><button type="button" data-action="stop" disabled>録音終了</button><button type="button" data-action="analyze" disabled>音素を分析</button><button type="button" data-action="close">閉じる</button></div><audio controls hidden></audio><p role="status" aria-live="polite"></p><div class="pronunciation-results"></div><p class="pronunciation-note">AIの音素推定と辞書との一致度は参考値です。発音能力の得点ではなく、方言・連結・雑音・認識誤りでも差が出ます。</p>';
  document.body.append(dialog);
  const get=s=>dialog.querySelector(s),target=get(".pronunciation-target"),status=get("[role=status]"),results=get(".pronunciation-results"),player=get("audio"),modelButton=get("[data-action=analyze]"),recordButton=get("[data-action=record]"),stopButton=get("[data-action=stop]"),sampleButton=get("[data-speech]");
  let stream,recorder,blob,url,worker,timer,analysisTimer,epoch=0,phase="idle",origin;
  const setStatus=t=>{status.textContent=t;};
  function state(p){phase=p;recordButton.disabled=p!=="idle";stopButton.disabled=p!=="recording";modelButton.disabled=p!=="idle"||!blob;sampleButton.disabled=p!=="idle";if(p==="idle")window.ExpressionAudio?.sync(dialog);}
  function release(){clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;}
  function clearRecording(){player.pause();player.removeAttribute("src");player.hidden=true;if(url)URL.revokeObjectURL(url);url=null;blob=null;}
  function cleanup(){epoch++;clearTimeout(analysisTimer);if(recorder?.state==="recording")recorder.stop();recorder=null;release();worker?.terminate();worker=null;clearRecording();window.ExpressionAudio?.stop();state("idle");}
  function open(button){
    cleanup();origin=button;target.textContent=button.dataset.pronunciation;sampleButton.dataset.speech=target.textContent;results.replaceChildren();setStatus("お手本を聞いてから録音してください。");
    dialog.showModal();window.ExpressionAudio?.sync(dialog);
  }
  dialog.addEventListener("close",()=>{cleanup();origin?.focus();});
  document.addEventListener("click",e=>{const b=e.target.closest?.("[data-pronunciation]");if(b&&!dialog.open)open(b);});
  get("[data-action=close]").onclick=()=>dialog.close();
  recordButton.onclick=async()=>{
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){setStatus("このブラウザでは録音できません。");return;}
    const id=++epoch;window.ExpressionAudio?.stop();clearRecording();results.replaceChildren();state("requesting");setStatus("マイクの許可を確認中…");
    try{
      const input=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
      if(id!==epoch||!dialog.open){input.getTracks().forEach(t=>t.stop());return;}
      stream=input;recorder=new MediaRecorder(stream);const chunks=[];
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onerror=()=>{if(id!==epoch)return;epoch++;release();state("idle");setStatus("録音に失敗しました。");};
      recorder.onstop=()=>{if(id!==epoch)return;release();blob=new Blob(chunks,{type:recorder.mimeType});if(!blob.size){blob=null;state("idle");setStatus("録音が空です。");return;}url=URL.createObjectURL(blob);player.src=url;player.hidden=false;state("idle");setStatus("録音完了。音素を分析できます。");};
      recorder.start();state("recording");setStatus("録音中（最大30秒）…");timer=setTimeout(()=>{if(recorder?.state==="recording"){state("stopping");recorder.stop();release();}},29000);
    }catch(e){if(id===epoch){release();state("idle");setStatus("マイクを使用できません: "+e.message);}}
  };
  stopButton.onclick=()=>{if(recorder?.state==="recording"){state("stopping");recorder.stop();release();}};
  async function pcm(file){
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error("音声デコードに未対応です。");
    const ctx=new AC();
    try{const decoded=await ctx.decodeAudioData(await file.arrayBuffer());const length=Math.ceil(decoded.duration*16000);if(length<4800||length>480000)throw Error("0.3〜30秒の音声を録音してください。");
      const offline=new OfflineAudioContext(1,length,16000),source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();return new Float32Array((await offline.startRendering()).getChannelData(0));
    }finally{await ctx.close();}
  }
  function show(data){
    results.replaceChildren();const title=document.createElement("h3");title.textContent="音素列の一致度（参考）: "+data.agreement+"%";results.append(title);
    const summary=document.createElement("p");summary.textContent="録音 "+data.duration.toFixed(1)+" 秒 / 余分な推定音素 "+data.insertions+" 個";results.append(summary);
    for(const word of data.details){const p=document.createElement("p");p.className="pronunciation-word";const strong=document.createElement("strong");strong.textContent=word.word+" ";p.append(strong);
      word.phones.forEach((phone,i)=>{const span=document.createElement("span");span.className=phone===word.observed[i]?"phone-match":"phone-review";span.textContent=phone===word.observed[i]?phone:phone+" → "+(word.observed[i]||"未検出");p.append(span);});results.append(p);}
    const hint=document.createElement("p");hint.textContent="一致しなかった音素は再度聞き比べてください。未検出・置換の表示は誤発音の確定診断ではありません。";results.append(hint);
  }
  modelButton.onclick=async()=>{
    if(!blob||phase!=="idle")return;const id=++epoch;window.ExpressionAudio?.stop();player.pause();state("analyzing");setStatus("録音を変換中…");results.replaceChildren();
    const fail=message=>{if(id!==epoch)return;clearTimeout(analysisTimer);worker?.terminate();worker=null;state("idle");setStatus(message);};
    try{
      const samples=await pcm(blob);if(id!==epoch)return;
      worker??=new Worker(new URL("assets/pronunciation-worker.mjs",document.baseURI),{type:"module"});
      worker.onmessage=({data})=>{if(id!==epoch)return;if(data.type==="status")setStatus(data.message);else if(data.type==="error")fail(data.message);else if(data.type==="result"){clearTimeout(analysisTimer);show(data);state("idle");setStatus("分析完了");}};
      worker.onerror=()=>fail("音素モデルを実行できませんでした。通信状況や端末のメモリを確認してください。");
      analysisTimer=setTimeout(()=>fail("分析が時間切れになりました。"),180000);worker.postMessage({text:target.textContent,samples},[samples.buffer]);
    }catch(e){fail(e.message);}
  };
  window.addEventListener("pagehide",cleanup);document.addEventListener("visibilitychange",()=>{if(document.hidden&&dialog.open){cleanup();setStatus("画面を離れたため録音・分析を停止しました。");}});
})();
