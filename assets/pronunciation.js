"use strict";
(() => {
  const WORKER_URL = new URL("assets/pronunciation-worker.mjs?v=2", document.baseURI);
  const MAX_RECORD_MS = 29000;
  const ANALYSIS_TIMEOUT_MS = 180000;
  const IDLE_DISPOSE_MS = 180000;
  const PLAY_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path class="play-icon" d="M8 5v14l11-7z"/><rect class="stop-icon" x="6" y="6" width="12" height="12" rx="1"/></svg>';

  const dialog = document.createElement("dialog");
  dialog.className = "pronunciation-dialog";
  dialog.setAttribute("aria-labelledby", "pronunciation-dialog-title");
  dialog.setAttribute("closedby", "closerequest");
  dialog.innerHTML = [
    '<div class="pronunciation-header">',
      '<h2 id="pronunciation-dialog-title">発音練習</h2>',
      '<button type="button" class="pronunciation-icon-close" data-action="close" aria-label="発音練習を閉じる">✕</button>',
    '</div>',
    '<div class="pronunciation-target-box">',
      '<p class="pronunciation-target"></p>',
    '</div>',
    '<p class="pronunciation-intro">録音は端末内で処理されます。</p>',
    '<p class="pronunciation-step" aria-live="polite">1 / 3　聴いて話す</p>',
    '<div class="pronunciation-actions">',
      '<button type="button" class="speech-button pronunciation-sample-btn" data-speech="" data-kind="example" aria-pressed="false">' + PLAY_ICON + '<span class="play-label">お手本を聴く</span><span class="stop-label" aria-hidden="true">停止</span></button>',
      '<button type="button" class="pronunciation-primary" data-action="record">録音開始</button>',
      '<button type="button" data-action="stop" disabled hidden>録音停止</button>',
      '<button type="button" class="pronunciation-analyze" data-action="analyze" disabled hidden>発音を確認</button>',
    '</div>',
    '<div class="pronunciation-recording-bar" hidden>',
      '<span class="pronunciation-rec-dot" aria-hidden="true"></span>',
      '<span class="pronunciation-rec-time">00:00 / 00:29</span>',
      '<div class="pronunciation-meter" aria-hidden="true"><div class="pronunciation-meter-fill"></div></div>',
    '</div>',
    '<div class="pronunciation-player-wrap" hidden>',
      '<span class="pronunciation-player-label">自分の録音</span>',
      '<audio controls></audio>',
    '</div>',
    '<div class="pronunciation-status-wrap">',
      '<p class="pronunciation-status" role="status" aria-live="polite"></p>',
      '<p class="pronunciation-audio-status" aria-live="polite" hidden></p>',
      '<progress class="pronunciation-progress" max="100" value="0" hidden></progress>',
    '</div>',
    '<div class="pronunciation-results" aria-live="polite"></div>',
    '<p class="pronunciation-note" hidden>米国英語の辞書音素との比較結果です。方言や認識誤りでも差が出るため、発音の採点には使えません。</p>',
    '<div class="pronunciation-footer">',
      '<button type="button" data-action="close">閉じる</button>',
    '</div>'
  ].join("");
  document.body.append(dialog);

  const q = sel => dialog.querySelector(sel);
  const targetEl = q(".pronunciation-target");
  const statusEl = q(".pronunciation-status");
  const audioStatusEl = q(".pronunciation-audio-status");
  const progressEl = q(".pronunciation-progress");
  const resultsEl = q(".pronunciation-results");
  const playerWrap = q(".pronunciation-player-wrap");
  const player = q("audio");
  const recBar = q(".pronunciation-recording-bar");
  const recTimeEl = q(".pronunciation-rec-time");
  const meterFill = q(".pronunciation-meter-fill");
  const sampleButton = q("[data-speech]");
  const recordButton = q("[data-action=record]");
  const stopButton = q("[data-action=stop]");
  const analyzeButton = q("[data-action=analyze]");
  const stepEl = q(".pronunciation-step");
  const noteEl = q(".pronunciation-note");

  let stream = null;
  let recorder = null;
  let blob = null;
  let blobUrl = null;
  let worker = null;
  let recordTimer = null;
  let stopFallbackTimer = null;
  let tickTimer = null;
  let analysisTimer = null;
  let idleTimer = null;
  let meterCtx = null;
  let meterRaf = 0;
  let recordStartedAt = 0;
  let epoch = 0;
  let requestSeq = 0;
  let phase = "idle"; // idle | requesting | recording | stopping | analyzing

  function setStatus(message, tone = "normal") {
    statusEl.textContent = message;
    statusEl.dataset.tone = tone;
  }

  function setProgress(percent) {
    if (percent === null || percent === undefined) {
      progressEl.hidden = true;
      progressEl.removeAttribute("value");
      return;
    }
    progressEl.hidden = false;
    if (percent < 0) {
      progressEl.removeAttribute("value"); // indeterminate
    } else {
      progressEl.value = Math.max(0, Math.min(100, percent));
    }
  }

  function setPhase(next) {
    phase = next;
    const busy = next !== "idle";
    recordButton.disabled = busy;
    stopButton.disabled = next !== "recording";
    analyzeButton.disabled = busy || !blob;
    sampleButton.disabled = busy;
    recordButton.hidden = next === "recording" || next === "stopping" || next === "analyzing";
    stopButton.hidden = next !== "recording";
    analyzeButton.hidden = !blob || busy;
    recordButton.textContent = blob ? "録音し直す" : "録音開始";
    const hasResults = !!resultsEl.children.length;
    stepEl.textContent = next === "analyzing" ? "3 / 3　分析中" : hasResults ? "3 / 3　聞き比べる" : blob ? "2 / 3　録音を確認" : "1 / 3　聴いて話す";
    noteEl.hidden = !hasResults;
    dialog.dataset.phase = next;
    dialog.dataset.result = String(hasResults);
    analyzeButton.textContent = hasResults ? "もう一度分析" : "発音を確認";
    for (const b of resultsEl.querySelectorAll("button")) b.disabled = busy;
    recBar.hidden = next !== "recording";
    if (!busy) {
      setProgress(null);
      window.ExpressionAudio?.sync(dialog);
      const own = resultsEl.querySelector(".pronunciation-own-play"); if(own) own.disabled=!blob;
    }
  }

  player.addEventListener("play",()=>{window.ExpressionAudio?.stop();const b=resultsEl.querySelector(".pronunciation-own-play");if(b)b.textContent="録音の再生を停止";});
  for(const event of ["pause","ended"])player.addEventListener(event,()=>{const b=resultsEl.querySelector(".pronunciation-own-play");if(b)b.textContent="自分の録音を聴く";});
  dialog.addEventListener("click",event=>{if(event.target.closest?.("button[data-speech]"))player.pause();});

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }

  function stopMeter() {
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = 0;
    }
    meterFill.style.width = "0%";
    if (meterCtx) {
      const ctx = meterCtx;
      meterCtx = null;
      ctx.close().catch(() => {});
    }
  }

  function startMeter(mediaStream) {
    stopMeter();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      meterCtx = ctx;
      const source = ctx.createMediaStreamSource(mediaStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const update = () => {
        if (meterCtx !== ctx || phase !== "recording") return;
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const pct = Math.min(100, Math.round(rms * 420));
        meterFill.style.width = pct + "%";
        meterRaf = requestAnimationFrame(update);
      };
      meterRaf = requestAnimationFrame(update);
    } catch {
      stopMeter();
    }
  }

  function releaseStream() {
    clearTimeout(recordTimer);
    clearTimeout(stopFallbackTimer);
    clearInterval(tickTimer);
    recordTimer = null;
    stopFallbackTimer = null;
    tickTimer = null;
    stopMeter();
    if (stream) {
      stream.getTracks().forEach(track => {
        try { track.stop(); } catch {}
      });
      stream = null;
    }
  }

  function clearRecording() {
    player.pause();
    player.removeAttribute("src");
    player.load();
    playerWrap.hidden = true;
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
    blob = null;
  }

  function terminateWorker() {
    clearTimeout(analysisTimer);
    clearTimeout(idleTimer);
    analysisTimer = null;
    idleTimer = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      worker = null;
    }
  }

  function scheduleIdleDispose() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (phase === "idle" && worker) {
        worker.postMessage({ type: "dispose" });
        setTimeout(() => {
          if (phase === "idle") terminateWorker();
        }, 500);
      }
    }, IDLE_DISPOSE_MS);
  }

  function stopActiveWork({ terminateIdleWorker = false, clearResults = false } = {}) {
    epoch++;
    clearTimeout(analysisTimer);
    analysisTimer = null;
    const wasAnalyzing = phase === "analyzing";
    if (recorder && recorder.state === "recording") {
      try {
        recorder.onstop = null;
        recorder.onerror = null;
        recorder.ondataavailable = null;
        recorder.stop();
      } catch {}
    }
    recorder = null;
    releaseStream();
    window.ExpressionAudio?.stop();
    if (wasAnalyzing || terminateIdleWorker) {
      terminateWorker();
    }
    if (clearResults) {
      clearRecording();
      resultsEl.replaceChildren();
    }
    setPhase("idle");
  }

  // Mirror #speech-status into the open modal so Kokoro AI loading/errors remain visible.
  const pageSpeechStatus = document.getElementById("speech-status");
  if (pageSpeechStatus && typeof MutationObserver === "function") {
    const observer = new MutationObserver(() => {
      if (!dialog.open) return;
      const text = pageSpeechStatus.textContent?.trim() || "";
      audioStatusEl.textContent = text ? "お手本音声: " + text : "";
      audioStatusEl.hidden = !text;
    });
    observer.observe(pageSpeechStatus, { childList: true, characterData: true, subtree: true });
  }

  function pickRecorderMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4;codecs=mp4a.40.2",
      "audio/mp4",
      "audio/ogg;codecs=opus"
    ];
    return candidates.find(type => {
      try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
    }) || "";
  }

  function describeMicError(err) {
    const name = err?.name || "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
      return "マイクの使用が許可されませんでした。ブラウザの設定やアドレスバーからマイク権限を許可して、もう一度お試しください。";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "利用可能なマイクが見つかりませんでした。マイクの接続を確認してください。";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "マイクにアクセスできませんでした。他のアプリがマイクを使用していないか確認してください。";
    }
    return "マイクを使用できませんでした: " + String(err?.message || err || "不明なエラー");
  }

  function openForText(text) {
    const clean = String(text || "").trim();
    if (!clean) return;
    stopActiveWork({ terminateIdleWorker: false, clearResults: true });
    targetEl.textContent = clean;
    sampleButton.dataset.speech = clean;
    audioStatusEl.textContent = "";
    audioStatusEl.hidden = true;
    setStatus("");
    dialog.showModal();
    window.ExpressionAudio?.sync(dialog);
    sampleButton.disabled ? recordButton.focus() : sampleButton.focus();
  }

  dialog.addEventListener("close", () => {
    stopActiveWork({ terminateIdleWorker: false, clearResults: true });
    audioStatusEl.textContent = "";
    audioStatusEl.hidden = true;
    dialog.returnValue = "";
  });

  document.addEventListener("click", event => {
    const button = event.target.closest?.("[data-pronunciation]");
    if (button && !dialog.open) {
      openForText(button.dataset.pronunciation);
    }
  });

  for (const closeBtn of dialog.querySelectorAll("[data-action=close]")) {
    closeBtn.addEventListener("click", () => {
      stopActiveWork({ terminateIdleWorker: false, clearResults: true });
      dialog.close();
    });
  }

  function requestStopRecording() {
    if (!recorder || recorder.state !== "recording") return;
    const stopEpoch = epoch;
    setPhase("stopping");
    setStatus("録音をまとめています…");
    clearTimeout(recordTimer);
    clearInterval(tickTimer);
    try {
      recorder.stop();
    } catch {
      releaseStream();
      setPhase("idle");
      setStatus("録音の停止に失敗しました。もう一度お試しください。", "error");
      return;
    }
    // Safety net: release tracks even if a browser fails to emit onstop.
    stopFallbackTimer = setTimeout(() => {
      if (epoch === stopEpoch && phase === "stopping") {
        releaseStream();
        setPhase("idle");
        setStatus("録音の完了処理がタイムアウトしました。もう一度録音してください。", "error");
      }
    }, 3000);
  }

  recordButton.addEventListener("click", async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder !== "function") {
      setStatus("このブラウザはマイク録音に対応していません。", "error");
      return;
    }
    const id = ++epoch;
    window.ExpressionAudio?.stop();
    clearRecording();
    resultsEl.replaceChildren();
    setPhase("requesting");
    setStatus("マイクの許可を確認中…");

    try {
      const input = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: false
      });
      if (id !== epoch || !dialog.open) {
        input.getTracks().forEach(t => t.stop());
        return;
      }

      stream = input;
      const mimeType = pickRecorderMimeType();
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks = [];

      recorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onerror = () => {
        if (id !== epoch) return;
        epoch++;
        recorder = null;
        releaseStream();
        setPhase("idle");
        setStatus("録音中にエラーが発生しました。もう一度お試しください。", "error");
      };

      recorder.onstop = () => {
        if (id !== epoch) return;
        const type = chunks[0]?.type || recorder?.mimeType || mimeType || "audio/webm";
        recorder = null;
        releaseStream();
        blob = new Blob(chunks, { type });
        if (!blob.size) {
          blob = null;
          setPhase("idle");
          setStatus("録音データが空でした。マイクを確認してもう一度お試しください。", "error");
          return;
        }
        blobUrl = URL.createObjectURL(blob);
        player.src = blobUrl;
        playerWrap.hidden = false;
        setPhase("idle");
        setStatus("録音完了。初回の分析には約116MB以上の通信が必要です。");
        analyzeButton.focus();
      };

      recordStartedAt = Date.now();
      recTimeEl.textContent = "00:00 / 00:29";
      recorder.start(250);
      setPhase("recording");
      stopButton.focus();
      setStatus("録音中…（最大29秒）");
      startMeter(stream);
      tickTimer = setInterval(() => {
        if (id !== epoch || phase !== "recording") return;
        const elapsed = (Date.now() - recordStartedAt) / 1000;
        recTimeEl.textContent = formatTime(elapsed) + " / 00:29";
      }, 250);
      recordTimer = setTimeout(() => {
        if (id === epoch && recorder?.state === "recording") {
          requestStopRecording();
        }
      }, MAX_RECORD_MS);
    } catch (err) {
      if (id === epoch) {
        recorder = null;
        releaseStream();
        setPhase("idle");
        setStatus(describeMicError(err), "error");
      }
    }
  });

  stopButton.addEventListener("click", requestStopRecording);

  async function decodeTo16kMono(file) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("このブラウザは音声の変換に対応していません。");
    const ctx = new AC();
    try {
      const arrayBuf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuf);
      if (!Number.isFinite(decoded.duration) || decoded.duration <= 0) {
        throw new Error("録音音声をデコードできませんでした。");
      }
      const length = Math.ceil(decoded.duration * 16000);
      if (length < 4800 || length > 480000) {
        throw new Error("0.3〜30秒の音声を録音してください。");
      }
      if (decoded.sampleRate === 16000 && decoded.numberOfChannels === 1) {
        return new Float32Array(decoded.getChannelData(0));
      }
      const offline = new OfflineAudioContext(1, length, 16000);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start();
      const rendered = await offline.startRendering();
      return new Float32Array(rendered.getChannelData(0));
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  function renderResults(data) {
    resultsEl.replaceChildren();
    const resultHeading = document.createElement("h3");
    resultHeading.className = "pronunciation-result-heading";
    resultHeading.tabIndex = -1;
    resultHeading.textContent = "練習のポイント";
    resultsEl.append(resultHeading);
    const allWords = Array.isArray(data.details) ? data.details : [];
    const candidates = allWords.filter(w => !w.matched);
    const overview = document.createElement("p");
    overview.className = "pronunciation-overview";
    overview.textContent = !allWords.length ? "単語ごとの比較結果はありません。録音を聞き直してみましょう。" : candidates.length ? `${candidates.length} / ${allWords.length} 語に聞き比べの候補があります。` : "聞き比べが必要な箇所は検出されませんでした。";
    resultsEl.append(overview);
    const sentence = document.createElement("div");
    sentence.className = "pronunciation-sentence-review";
    for (const word of allWords) {
      const span = document.createElement("span");
      span.className = word.matched ? "review-word" : "review-word review-candidate";
      span.textContent = word.word;
      if (!word.matched) span.setAttribute("aria-label", word.word + "：聞き比べ候補");
      sentence.append(span, document.createTextNode(" "));
    }
    if (allWords.length) resultsEl.append(sentence);
    const listen = document.createElement("div"); listen.className = "pronunciation-compare-actions";
    const full = sampleButton.cloneNode(true); full.removeAttribute("data-playing"); full.setAttribute("aria-pressed","false"); full.dataset.speech = targetEl.textContent; full.querySelector(".play-label").textContent="お手本を聴く";
    const own = document.createElement("button"); own.type = "button"; own.className = "pronunciation-own-play"; own.textContent = "自分の録音を聴く";
    own.addEventListener("click", () => { if(phase !== "idle" || !blob) return; if(!player.paused){player.pause();return;} window.ExpressionAudio?.stop(); player.currentTime=0; player.play().catch(()=>setStatus("録音を再生できませんでした。","error")); });
    listen.append(full, own); resultsEl.append(listen);
    if (candidates.length) {
      const list = document.createElement("div");
      list.className = "pronunciation-review-list";
      for (const word of candidates) {
        const item = document.createElement("div");
        item.className = "pronunciation-review-item";
        const name = document.createElement("strong"); name.textContent = word.word;
        const play = document.createElement("button");
        play.type = "button"; play.className = "speech-button"; play.dataset.speech = word.word; play.dataset.kind = "example"; play.setAttribute("aria-pressed","false");
        play.setAttribute("aria-label",word.word+" の単語音声を聴く");
        play.innerHTML = PLAY_ICON + '<span class="play-label">単語を聴く</span><span class="stop-label" aria-hidden="true">停止</span>';
        const row = document.createElement("div"); row.className = "pronunciation-review-row"; row.append(name,play); item.append(row);
        const hint = document.createElement("p");
        const messages = [];
        if (word.substitutions > 0) messages.push("別の音として認識された箇所");
        if (word.deletions > 0) messages.push("検出できなかった音");
        if (word.insertionCount > 0) messages.push("余分に認識された音");
        hint.textContent = messages.length ? messages.join("・") + "があります。" : "お手本と聞き比べてみましょう。";
        item.append(hint); list.append(item);
      }
      resultsEl.append(list);
    }
    const summary = document.createElement("section");
    summary.className = "pronunciation-summary";

    const header = document.createElement("div");
    header.className = "pronunciation-summary-head";
    const title = document.createElement("h3");
    title.textContent = "音素列の一致度（参考）";
    const score = document.createElement("strong");
    score.className = "pronunciation-score";
    score.textContent = data.agreement + "%";
    header.append(title, score);

    const matchedCount = Math.max(0, (data.expectedCount || 0) - (data.substitutions || 0) - (data.deletions || 0));
    const stats = document.createElement("div");
    stats.className = "pronunciation-metrics";
    const metricItems = [
      `一致 ${matchedCount} / ${data.expectedCount || 0} 音素`,
      `置換 ${data.substitutions || 0}`,
      `未検出 ${data.deletions || 0}`,
      `余分 ${data.insertions || 0}`,
      `録音 ${Number(data.duration || 0).toFixed(1)}秒`
    ];
    for (const label of metricItems) {
      const span = document.createElement("span");
      span.className = "pronunciation-metric";
      span.textContent = label;
      stats.append(span);
    }

    const legend = document.createElement("div");
    legend.className = "pronunciation-legend";
    for (const [cls, text] of [
      ["phone-match", "一致"],
      ["phone-sub", "別の音素として推定（置換）"],
      ["phone-del", "未検出（脱落）"],
      ["phone-ins", "余分に推定（挿入）"]
    ]) {
      const item = document.createElement("span");
      item.className = "pronunciation-legend-item";
      const chip = document.createElement("span");
      chip.className = "phone-chip " + cls;
      chip.textContent = "AA";
      chip.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.textContent = text;
      item.append(chip, label);
      legend.append(item);
    }

    summary.append(header, stats, legend);
    const detailWrap = document.createElement("details");
    detailWrap.className = "pronunciation-analysis-detail";
    const detailLabel = document.createElement("summary"); detailLabel.textContent = "詳しい分析結果";
    detailWrap.append(detailLabel, summary);

    const wordsWrap = document.createElement("div");
    wordsWrap.className = "pronunciation-words";

    for (const word of data.details || []) {
      const card = document.createElement("div");
      card.className = "pronunciation-word" + (word.matched ? " is-matched" : " needs-review");

      const wordHead = document.createElement("div");
      wordHead.className = "pronunciation-word-head";
      const strong = document.createElement("strong");
      strong.textContent = word.word;
      const badge = document.createElement("span");
      badge.className = "pronunciation-word-state";
      badge.textContent = word.matched ? "一致" : "聞き比べ候補";
      wordHead.append(strong, badge);

      const phonesRow = document.createElement("div");
      phonesRow.className = "pronunciation-phones";

      if (Array.isArray(word.ops) && word.ops.length) {
        // Render leading/in-word/trailing ops in sequence.
        for (const op of word.ops) {
          const chip = document.createElement("span");
          if (op.type === "match") {
            chip.className = "phone-chip phone-match";
            chip.textContent = op.expected;
            chip.title = `辞書音素 ${op.expected} と一致`;
          } else if (op.type === "substitute") {
            chip.className = "phone-chip phone-sub";
            chip.textContent = `${op.expected} → ${op.actual}`;
            chip.title = `辞書音素 ${op.expected} に対して ${op.actual} と推定`;
          } else if (op.type === "delete") {
            chip.className = "phone-chip phone-del";
            chip.textContent = `${op.expected} → 未検出`;
            chip.title = `辞書音素 ${op.expected} が検出されませんでした`;
          } else if (op.type === "insert") {
            chip.className = "phone-chip phone-ins";
            chip.textContent = `+${op.actual}`;
            chip.title = `余分に推定された音素 ${op.actual}`;
          }
          phonesRow.append(chip);
        }
        // Any boundary insertions assigned to first/last word outside its local ops
        const localInsCount = word.ops.filter(o => o.type === "insert").length;
        if (Array.isArray(word.insertions) && word.insertions.length > localInsCount) {
          for (const extra of word.insertions.slice(localInsCount)) {
            const chip = document.createElement("span");
            chip.className = "phone-chip phone-ins";
            chip.textContent = `+${extra}`;
            chip.title = `語境界で余分に推定された音素 ${extra}`;
            phonesRow.append(chip);
          }
        }
      } else {
        // Backward-compatible fallback if a mock worker returns legacy observed[] only.
        (word.phones || []).forEach((phone, i) => {
          const obs = word.observed?.[i] || null;
          const chip = document.createElement("span");
          if (phone === obs) {
            chip.className = "phone-chip phone-match";
            chip.textContent = phone;
          } else if (obs) {
            chip.className = "phone-chip phone-sub";
            chip.textContent = `${phone} → ${obs}`;
          } else {
            chip.className = "phone-chip phone-del";
            chip.textContent = `${phone} → 未検出`;
          }
          phonesRow.append(chip);
        });
      }

      card.append(wordHead, phonesRow);
      wordsWrap.append(card);
    }
    detailWrap.append(wordsWrap);

    if (Array.isArray(data.tips) && data.tips.length) {
      const tipsBox = document.createElement("section");
      tipsBox.className = "pronunciation-tips";
      const tipsTitle = document.createElement("h4");
      tipsTitle.textContent = "聞き比べのヒント（参考）";
      tipsBox.append(tipsTitle);
      const list = document.createElement("ul");
      for (const item of data.tips) {
        const li = document.createElement("li");
        const b = document.createElement("strong");
        const pair = Array.isArray(item.pair) ? item.pair : String(item.label).split(" / ");
        const words = [...new Set(candidates.filter(w => (w.ops || []).some(op => op.type === "substitute" && pair.includes(op.expected) && pair.includes(op.actual))).map(w=>w.word))];
        b.textContent = (words.length ? words.join("・") + " — " : "") + item.label + ": ";
        li.append(b, document.createTextNode(item.tip));
        list.append(li);
      }
      tipsBox.append(list);
      resultsEl.append(tipsBox);
    }

    const detailsEl = document.createElement("details");
    detailsEl.className = "pronunciation-tech";
    const summaryEl = document.createElement("summary");
    summaryEl.textContent = "推定音素列・実行情報を見る";
    const rawLine = document.createElement("p");
    rawLine.className = "pronunciation-raw-phones";
    rawLine.textContent = "推定音素列: " + (Array.isArray(data.actual) ? data.actual.join(" ") : "—");
    detailsEl.append(summaryEl, rawLine);

    if (data.timings) {
      const modeLabel = data.timings.warm
        ? "メモリ常駐（再利用）"
        : data.timings.cacheHit
          ? "ブラウザキャッシュ利用"
          : "初回ダウンロード";
      const metaLine = document.createElement("p");
      metaLine.className = "pronunciation-tech-meta";
      const parts = [
        `読込方式: ${modeLabel}`,
        data.timings.loadMs ? `モデル準備 ${(data.timings.loadMs / 1000).toFixed(2)}秒` : null,
        Number.isFinite(data.timings.inferenceMs) ? `推論 ${(data.timings.inferenceMs / 1000).toFixed(2)}秒` : null,
        Number.isFinite(data.analyzedDuration) ? `分析区間 ${data.analyzedDuration.toFixed(2)}秒` : null,
        data.engine?.backend ? `実行: ${data.engine.backend.toUpperCase()}` : null
      ].filter(Boolean);
      metaLine.textContent = parts.join(" / ");
      detailsEl.append(metaLine);
    }
    detailWrap.append(detailsEl);
    resultsEl.append(detailWrap);
    const retry = document.createElement("button");
    retry.type = "button"; retry.className = "pronunciation-primary pronunciation-retry"; retry.textContent = "もう一度練習する";
    retry.addEventListener("click", () => { if (phase === "idle") recordButton.click(); });
    resultsEl.append(retry);
    window.ExpressionAudio?.sync(resultsEl);
  }

  function ensureWorker() {
    if (!worker) {
      worker = new Worker(WORKER_URL, { type: "module" });
    }
    return worker;
  }

  analyzeButton.addEventListener("click", async () => {
    if (!blob || phase !== "idle") return;
    const id = ++epoch;
    const reqId = ++requestSeq;
    clearTimeout(idleTimer);
    window.ExpressionAudio?.stop();
    player.pause();
    setPhase("analyzing");
    setProgress(-1);
    setStatus("分析準備中…");
    resultsEl.replaceChildren();
    noteEl.hidden = true;

    const fail = (message, recoverable = false) => {
      if (id !== epoch) return;
      clearTimeout(analysisTimer);
      analysisTimer = null;
      if (!recoverable) {
        terminateWorker();
      } else {
        scheduleIdleDispose();
      }
      setPhase("idle");
      setStatus(message, "error");
    };

    try {
      const samples = await decodeTo16kMono(blob);
      if (id !== epoch) return;

      const w = ensureWorker();
      w.onmessage = ({ data }) => {
        if (id !== epoch) return;
        if (data.id !== undefined && data.id !== reqId) return;
        if (data.type === "status") {
          setStatus(data.message);
          if (data.stage === "infer" || data.stage === "init") setProgress(-1);
        } else if (data.type === "progress") {
          setStatus(data.message);
          setProgress(typeof data.percent === "number" ? data.percent : -1);
        } else if (data.type === "error") {
          fail(data.message || "音素の分析に失敗しました。", !!data.recoverable);
        } else if (data.type === "result") {
          clearTimeout(analysisTimer);
          analysisTimer = null;
          renderResults(data);
          setPhase("idle");
          setStatus("");
          resultsEl.querySelector(".pronunciation-result-heading")?.focus({preventScroll:true});
          resultsEl.scrollIntoView({block:"start",behavior:"auto"});
          scheduleIdleDispose();
        }
      };

      w.onerror = () => fail("音素モデルの実行に失敗しました。通信状況や端末のメモリを確認して再試行してください。", false);
      w.onmessageerror = () => fail("分析結果の受け取りに失敗しました。もう一度お試しください。", false);

      analysisTimer = setTimeout(() => {
        fail("分析が時間切れになりました。通信状況を確認して再度お試しください。", false);
      }, ANALYSIS_TIMEOUT_MS);

      w.postMessage({ type: "analyze", id: reqId, text: targetEl.textContent, samples }, [samples.buffer]);
    } catch (err) {
      fail(String(err?.message || err || "音声を変換できませんでした。"), true);
    }
  });

  // Internal maintenance only; never expose cache deletion in the learner UI.
  async function clearModelCache() {
    if (phase !== "idle") return false;
    terminateWorker();
    if (typeof caches === "undefined") return false;
    const d2 = await caches.delete("expression-pronunciation-v2");
    const d1 = await caches.delete("expression-pronunciation-v1");
    return d2 || d1;
  }

  window.addEventListener("pagehide", () => {
    stopActiveWork({ terminateIdleWorker: true, clearResults: true });
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    const hadActive = phase !== "idle";
    // Stop active mic/recording/inference and release idle worker RAM,
    // without wiping out already-completed results if the user simply checked another tab.
    stopActiveWork({ terminateIdleWorker: true, clearResults: false });
    if (dialog.open && hadActive) {
      setStatus("画面を離れたため、録音・分析を停止しました。");
    }
  });

  window.ExpressionPronunciation = {
    openForText,
    clearModelCache,
    dispose: () => stopActiveWork({ terminateIdleWorker: true, clearResults: true })
  };
})();
