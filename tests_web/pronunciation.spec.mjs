import { test, expect } from "@playwright/test";

const url = "http://127.0.0.1:8765/";

async function installPronunciationMocks(page, options = {}) {
  await page.route("**/assets/kokoro.js*",route=>route.fulfill({contentType:"application/javascript",body:`
    window.ExpressionKokoro={supported:true,stop(){window.__pronTest.kokoroCallbacks=null;},clear:async()=>true,play(parts,rate,callbacks){window.__pronTest.speechRecords.push({text:parts.map(p=>p.text).join("\\n"),rate,voice:parts[0].voice});window.__pronTest.kokoroCallbacks=callbacks;callbacks.progress("AI音声を再生中（テスト）");}};
  `}));
  await page.addInitScript(opts => {
    // Mock SpeechSynthesis for sample audio playback
    const speechRecords = [];
    let currentUtterance = null;
    const voices = [{ voiceURI: "us", name: "Test US", lang: "en-US", localService: true, default: true }];
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => voices,
        addEventListener: () => {},
        cancel() {
          if (currentUtterance) {
            const u = currentUtterance;
            currentUtterance = null;
            u.onerror?.({ error: "canceled" });
          }
        },
        speak(u) {
          currentUtterance = u;
          speechRecords.push({ text: u.text, rate: u.rate, lang: u.lang });
          u.onstart?.();
        }
      }
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      value: class { constructor(text) { this.text = text; } }
    });

    // Track mic stream & MediaRecorder lifecycle
    window.__pronTest = {
      speechRecords,
      micStopped: 0,
      micRequests: 0,
      denyMic: !!opts.denyMic,
      workerCreated: 0,
      workerTerminated: 0,
      workerCalls: [],
      nextWorkerMode: opts.initialWorkerMode || "ok",
      endSpeech() {
        const callbacks=this.kokoroCallbacks;
        this.kokoroCallbacks=null;
        callbacks?.end("AI音声の再生が終了しました。");
      }
    };

    const makeStream = () => ({
      getTracks: () => [{
        stop() { window.__pronTest.micStopped++; }
      }]
    });

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        async getUserMedia() {
          window.__pronTest.micRequests++;
          if (window.__pronTest.denyMic) {
            const e = new Error("Permission denied");
            e.name = "NotAllowedError";
            throw e;
          }
          return makeStream();
        }
      }
    });

    class FakeMediaRecorder {
      static isTypeSupported() { return true; }
      constructor(stream, cfg) {
        this.stream = stream;
        this.mimeType = cfg?.mimeType || "audio/webm";
        this.state = "inactive";
      }
      start() {
        this.state = "recording";
      }
      stop() {
        if (this.state !== "recording") return;
        this.state = "inactive";
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob([new Uint8Array(512)], { type: this.mimeType }) });
          this.onstop?.();
        }, 15);
      }
    }
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: FakeMediaRecorder });

    // Mock AudioContext decodeAudioData -> 1s 16kHz sine wave
    class FakeAudioContext {
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() {
        return {
          fftSize: 256,
          getByteTimeDomainData(arr) { arr.fill(140); }
        };
      }
      async decodeAudioData() {
        const samples = Float32Array.from({ length: 16000 }, (_, i) => 0.15 * Math.sin(i / 20));
        return {
          duration: 1.0,
          sampleRate: 16000,
          numberOfChannels: 1,
          getChannelData: () => samples
        };
      }
      async close() {}
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeAudioContext });

    // Mock Pronunciation Worker (only intercept pronunciation-worker.mjs)
    const NativeWorker = window.Worker;
    class MockWorker {
      constructor(scriptUrl, workerOpts) {
        const str = String(scriptUrl);
        if (!str.includes("pronunciation-worker")) {
          return new NativeWorker(scriptUrl, workerOpts);
        }
        this.dead = false;
        window.__pronTest.workerCreated++;
      }
      terminate() {
        this.dead = true;
        window.__pronTest.workerTerminated++;
      }
      postMessage(msg) {
        if (msg?.type === "dispose") return;
        window.__pronTest.workerCalls.push({ id: msg.id, text: msg.text, sampleCount: msg.samples?.length });
        const mode = window.__pronTest.nextWorkerMode;
        setTimeout(() => {
          if (this.dead) return;
          if (mode === "network-error") {
            this.onmessage?.({ data: { id: msg.id, type: "error", recoverable: false, message: "音素認識モデルの取得に失敗しました（HTTP 503）。" } });
            return;
          }
          if (mode === "recoverable-error") {
            this.onmessage?.({ data: { id: msg.id, type: "error", recoverable: true, message: "音声が小さすぎます。マイクの位置や入力音量を確認してください。" } });
            return;
          }
          if (mode === "hang") {
            this.onmessage?.({ data: { id: msg.id, type: "progress", stage: "download", percent: 35, message: "音素認識モデルを取得中… 35%（40.6 / 116 MB）" } });
            return;
          }
          this.onmessage?.({ data: { id: msg.id, type: "progress", stage: "download", percent: 50, message: "音素認識モデルを取得中… 50%（58.0 / 116 MB）" } });
          setTimeout(() => {
            if (this.dead) return;
            const callNum = window.__pronTest.workerCalls.length;
            this.onmessage?.({
              data: {
                id: msg.id,
                type: "result",
                schemaVersion: 1,
                agreement: 78,
                expectedCount: 9,
                substitutions: 1,
                deletions: 1,
                insertions: 1,
                duration: 1.0,
                analyzedDuration: 0.9,
                actual: ["L", "AY", "T", "S"],
                details: [
                  {
                    word: "right",
                    phones: ["R", "AY", "T"],
                    observed: ["L", "AY", null],
                    ops: [
                      { type: "substitute", expected: "R", actual: "L" },
                      { type: "match", expected: "AY", actual: "AY" },
                      { type: "delete", expected: "T", actual: null },
                      { type: "insert", expected: null, actual: "S" }
                    ],
                    insertions: ["S"],
                    substitutions: 1,
                    deletions: 1,
                    insertionCount: 1,
                    matched: false
                  }
                ],
                tips: [{ label: "R / L", tip: "R は舌先を歯茎につけずに軽く引き、L は舌先を上の歯茎に当てて発音します。" }],
                engine: { id: "mock-hubert", backend: "wasm" },
                timings: { warm: callNum > 1, cacheHit: callNum > 1, loadMs: callNum > 1 ? 0 : 1200, inferenceMs: 420 }
              }
            });
          }, 20);
        }, 15);
      }
    }
    Object.defineProperty(window, "Worker", { configurable: true, value: MockWorker });
  }, options);
}

test("pronunciation practice flow: sample audio, record, stop, analyze, tips, warm reuse and resource release", async ({ page }) => {
  await installPronunciationMocks(page);
  await page.goto(url);
  await expect(page.locator("#total")).toHaveText("108");

  // Open from first example card
  const firstExampleBtn = page.locator(".example .pronunciation-button").first();
  await expect(firstExampleBtn).toBeVisible();
  const targetText = await firstExampleBtn.getAttribute("data-pronunciation");
  await firstExampleBtn.click();

  const dialog = page.locator("dialog.pronunciation-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".pronunciation-target")).toHaveText(targetText);
  await expect(dialog.locator("[data-action=clear-cache]")).toHaveCount(0);
  await expect(dialog.locator("[data-action=analyze]")).toBeHidden();
  await expect(dialog.locator("[data-action=stop]")).toBeHidden();

  // Sample audio playback inside dialog
  const sampleBtn = dialog.locator("[data-speech]");
  await sampleBtn.click();
  await expect(sampleBtn).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window.__pronTest.speechRecords.at(-1)?.text)).toBe(targetText);
  expect(await page.evaluate(() => window.__pronTest.speechRecords.at(-1)?.voice)).toBe("af_heart");
  await page.evaluate(() => window.__pronTest.endSpeech());
  await expect(sampleBtn).toHaveAttribute("aria-pressed", "false");

  // Record -> Stop -> Audio player visible
  await dialog.locator("[data-action=record]").click();
  await expect(dialog.locator(".pronunciation-recording-bar")).toBeVisible();
  await expect(dialog.locator("[data-action=stop]")).toBeEnabled();
  await dialog.locator("[data-action=stop]").click();
  await expect(dialog.locator(".pronunciation-player-wrap")).toBeVisible();
  await expect(dialog.locator("[data-action=analyze]")).toBeEnabled();
  expect(await page.evaluate(() => window.__pronTest.micStopped)).toBe(1);

  // Learner-facing candidates first; technical evidence remains available in details.
  await dialog.locator("[data-action=analyze]").click();
  await expect(dialog.locator(".pronunciation-result-heading")).toHaveText("練習のポイント");
  await expect(dialog.locator(".review-candidate")).toHaveText("right");
  await expect(dialog.locator(".pronunciation-review-item").getByRole("button",{name:"right の単語音声を聴く"})).toBeVisible();
  await expect(dialog.locator(".pronunciation-compare-actions")).toBeVisible();
  await expect(dialog.locator(".pronunciation-tips")).toContainText("right");
  await expect(dialog.locator(".pronunciation-analysis-detail")).not.toHaveAttribute("open","");
  await expect(dialog.locator(".pronunciation-score")).toBeHidden();
  await dialog.locator(".pronunciation-analysis-detail > summary").click();
  await expect(dialog.locator(".pronunciation-score")).toHaveText("78%");
  await expect(dialog.locator(".pronunciation-words .phone-sub")).toContainText("R → L");
  await expect(dialog.locator(".pronunciation-words .phone-del")).toContainText("T → 未検出");
  await expect(dialog.locator(".pronunciation-words .phone-ins")).toContainText("+S");
  await expect(dialog.locator(".pronunciation-tips")).toContainText("R / L");

  // Recoverable error keeps warm worker alive (does not terminate)
  await page.evaluate(() => { window.__pronTest.nextWorkerMode = "recoverable-error"; });
  await dialog.locator("[data-action=analyze]").click();
  await expect(dialog.locator(".pronunciation-status")).toContainText("音声が小さすぎます");
  expect(await page.evaluate(() => window.__pronTest.workerTerminated)).toBe(0);

  // Re-analyze reuses same warm worker (workerCreated still 1)
  await page.evaluate(() => { window.__pronTest.nextWorkerMode = "ok"; });
  await dialog.locator("[data-action=analyze]").click();
  await expect(dialog.locator(".pronunciation-score")).toHaveText("78%");
  expect(await page.evaluate(() => window.__pronTest.workerCreated)).toBe(1);

  // Visibility hidden while idle preserves completed results and frees idle worker
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(dialog.locator(".pronunciation-score")).toHaveText("78%");
  expect(await page.evaluate(() => window.__pronTest.workerTerminated)).toBe(1);

  // Restore visibility and close dialog
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await dialog.locator(".pronunciation-footer [data-action=close]").click();
  await expect(dialog).toBeHidden();
});

test("microphone denial shows actionable error without breaking page", async ({ page }) => {
  await installPronunciationMocks(page, { denyMic: true });
  await page.goto(url);
  await expect(page.locator("#total")).toHaveText("108");

  await page.locator(".card .pronunciation-button").first().click();
  const dialog = page.locator("dialog.pronunciation-dialog");
  await dialog.locator("[data-action=record]").click();
  await expect(dialog.locator(".pronunciation-status")).toContainText("マイクの使用が許可されませんでした");
  await expect(dialog.locator("[data-action=record]")).toBeEnabled();
  await expect(dialog.locator("[data-action=analyze]")).toBeDisabled();
});

test("network error terminates failed worker and recovers cleanly on retry", async ({ page }) => {
  await installPronunciationMocks(page, { initialWorkerMode: "network-error" });
  await page.goto(url);
  await expect(page.locator("#total")).toHaveText("108");

  await page.locator(".card .pronunciation-button").first().click();
  const dialog = page.locator("dialog.pronunciation-dialog");
  await dialog.locator("[data-action=record]").click();
  await dialog.locator("[data-action=stop]").click();
  await expect(dialog.locator("[data-action=analyze]")).toBeEnabled();

  // First attempt fails with network error -> worker terminated
  await dialog.locator("[data-action=analyze]").click();
  await expect(dialog.locator(".pronunciation-status")).toContainText("HTTP 503");
  expect(await page.evaluate(() => window.__pronTest.workerTerminated)).toBe(1);

  // Retry after network recovers -> spawns clean worker and succeeds
  await page.evaluate(() => { window.__pronTest.nextWorkerMode = "ok"; });
  await dialog.locator("[data-action=analyze]").click();
  await expect(dialog.locator(".pronunciation-score")).toHaveText("78%");
  expect(await page.evaluate(() => window.__pronTest.workerCreated)).toBe(2);
});

test("closing dialog during recording or analysis releases mic and terminates in-flight worker", async ({ page }) => {
  await installPronunciationMocks(page, { initialWorkerMode: "hang" });
  await page.goto(url);
  await expect(page.locator("#total")).toHaveText("108");

  await page.locator(".card .pronunciation-button").first().click();
  const dialog = page.locator("dialog.pronunciation-dialog");

  // Start recording then close immediately -> mic must be stopped
  await dialog.locator("[data-action=record]").click();
  await expect(dialog.locator("[data-action=stop]")).toBeEnabled();
  await dialog.locator(".pronunciation-icon-close").click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.__pronTest.micStopped)).toBe(1);

  // Reopen, record, start hanging analysis, then close -> in-flight worker must terminate
  await page.locator(".card .pronunciation-button").first().click();
  await dialog.locator("[data-action=record]").click();
  await dialog.locator("[data-action=stop]").click();
  await expect(dialog.locator("[data-action=analyze]")).toBeEnabled();
  await dialog.locator("[data-action=analyze]").click();
  await expect(dialog.locator(".pronunciation-progress")).toBeVisible();
  await dialog.locator(".pronunciation-icon-close").click();
  expect(await page.evaluate(() => window.__pronTest.workerTerminated)).toBe(1);
});

test("mobile 390px responsive layout has no horizontal overflow and >=44px touch targets", async ({ page }) => {
  await installPronunciationMocks(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await expect(page.locator("#total")).toHaveText("108");

  // Page itself has no horizontal overflow with pronunciation buttons
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();

  const btn = page.locator(".example .pronunciation-button").first();
  const btnBox = await btn.boundingBox();
  expect(btnBox.height).toBeGreaterThanOrEqual(44);

  await btn.click();
  const dialog = page.locator("dialog.pronunciation-dialog");
  await expect(dialog).toBeVisible();
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox.width).toBeLessThanOrEqual(390);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();

  for (const sel of ["[data-speech]", "[data-action=record]", "[data-action=stop]", "[data-action=analyze]"]) {
    const box = await dialog.locator(sel).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
});
