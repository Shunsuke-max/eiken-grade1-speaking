import {test,expect} from "@playwright/test";
const url="http://127.0.0.1:8765/";
test("daily session is separate from search, hides answer and persists rating",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 await page.locator("#search").fill("no_such_expression_01234");
 await page.locator("#learning-start").click();
 await expect(page.locator("#learning-session")).toHaveText("DAILY PRACTICE · 1 / 5");
 await expect(page.locator("#answer")).toBeHidden();
 await page.locator("#reveal").click();
 await page.locator('[data-grade="known"]').click();
 await expect(page.locator("#learning-feedback")).toHaveText("次の復習：1日後");
 await expect(page.locator('[data-grade="known"]')).toBeDisabled();
 await expect(page.locator("#learning-scheduled")).toHaveText("1");
 await page.locator("#next").click();
 await expect(page.locator("#learning-session")).toHaveText("DAILY PRACTICE · 2 / 5");
 await expect(page.locator("#answer")).toBeHidden();
 await page.reload();
 await expect(page.locator("#learning-scheduled")).toHaveText("1");
 await expect(page.locator("#learning-new")).toHaveText("107");
 await page.locator("#eiken").click();
 await expect(page.locator("#learning-new")).toHaveText("300");
 await expect(page.locator("#learning-comparison")).toBeHidden();
});
test("legacy rating migrates to due and existing comparison data is usable",async({page})=>{
 await page.addInitScript(()=>localStorage.setItem("expression-progress-v1",JSON.stringify({"conversation:c001":"known"})));
 await page.goto(url);
 await expect(page.locator("#learning-due")).toHaveText("1");
 await page.locator("#comparison-title").click();
 await expect(page.locator(".comparison-member")).toHaveCount(7);
 await page.locator("#comparison-group").selectOption("disagreement");
 await expect(page.locator(".comparison-member")).toHaveCount(5);
 await page.locator(".comparison-member").first().getByRole("button",{name:"この表現を練習"}).click();
 await expect(page.locator("#practice")).toBeVisible();
 await expect(page.locator("#answer")).toBeHidden();
});
test("session completion reports rated count and skips do not create records",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 await page.locator("#learning-limit").selectOption("5");await page.locator("#learning-start").click();
 for(let i=0;i<5;i++)await page.locator("#next").click();
 await expect(page.locator("#practice")).toBeHidden();
 await expect(page.locator("#learning-summary")).toContainText("0 / 5");
 await expect(page.locator("#learning-new")).toHaveText("108");
});

test("learning home precedes search, practice progresses and returns focus",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 expect(await page.evaluate(()=>!!(document.querySelector("#learning-start").compareDocumentPosition(document.querySelector("#search"))&Node.DOCUMENT_POSITION_FOLLOWING))).toBeTruthy();
 await page.locator("#learning-start").click();await expect(page.locator("#session-progress")).toHaveAttribute("value","1");await expect(page.locator("#next")).toHaveText("スキップ");
 await page.locator("#reveal").click();await expect(page.locator("#reveal")).toBeHidden();
 await page.locator('[data-grade="known"]').click();await expect(page.locator("#next")).toHaveText("次の問題");await expect(page.locator('[data-grade="known"]')).toHaveAttribute("aria-pressed","true");
 await page.locator("#next").click();await expect(page.locator("#session-progress")).toHaveAttribute("value","2");await expect(page.locator("#reveal")).toBeVisible();
 await page.locator("#close").click();await expect(page.locator("#practice")).toBeHidden();await expect(page.locator("#learning-start")).toBeFocused();
});
test("empty search can be reset",async({page})=>{
 await page.goto(url);await expect(page.locator("#learning-new")).toHaveText("108");
 await page.locator("#search").fill("no_such_expression_01234");await expect(page.locator("#empty")).toBeVisible();
 await page.locator("#empty-reset").click();await expect(page.locator("#search")).toHaveValue("");await expect(page.locator("#empty")).toBeHidden();await expect(page.locator("#reset-filters")).toBeHidden();
});

test("speaking lab is reachable and supports source, recall modes and independent review",async({page})=>{
 await page.goto(url);await page.getByRole("link",{name:"専門スピーチ"}).click();
 await expect(page.locator("#sp-title")).toHaveText("From AlphaFold to a Virtual Cell");
 await expect(page.locator("#sp-video")).toHaveAttribute("href","https://www.youtube.com/watch?v=-HzgcbRXUK8&t=2629s");
 await expect(page.locator("#sp-source-info")).toContainText("43:49–44:31");
 await expect(page.locator("#sp-script")).toContainText("a starting point");
 await page.getByRole("button",{name:"穴埋め"}).click();
 await expect(page.locator("#sp-script")).toContainText("________");
 await expect(page.locator("#sp-script")).not.toContainText("a starting point");
 await expect(page.locator("#sp-read-all")).toHaveAttribute("data-speech","");
 await page.getByRole("button",{name:"完全暗唱"}).click();
 await expect(page.locator("#sp-model-audio")).toBeHidden();
 await expect(page.locator("#sp-script")).not.toContainText("AlphaFold");
 await page.locator('[data-rating="known"]').click();
 await expect(page.locator("#sp-feedback")).toContainText("1日後");
 await expect(page.locator("#sp-scheduled")).toHaveText("1");
 await page.reload();await expect(page.locator("#sp-scheduled")).toHaveText("1");
 await page.locator("#sp-collection").selectOption("scientific");
 await page.locator("#sp-list button").first().click();await expect(page.locator("#sp-source")).toBeHidden();
 await page.locator("#sp-search").fill("nonexistentqwerty");await expect(page.locator("#sp-count")).toContainText("0 /");
 await page.getByRole("link",{name:"実践会話・英検1級"}).click();await expect(page.locator("#learning-new")).toHaveText("108");
});
test("speaking recorder handles denied microphone without leaving controls locked",async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async()=>{throw new DOMException("denied","NotAllowedError");}}}));
 await page.goto(url+"speaking.html");await expect(page.locator("#sp-title")).toBeVisible();
 await page.locator("#sp-record").click();await expect(page.locator("#sp-record-status")).toContainText("録音を開始できません");
 await expect(page.locator("#sp-record")).toBeEnabled();await expect(page.locator("#sp-list button").first()).toBeEnabled();
});

test("speaking recording is local and is discarded on lesson change",async({page})=>{
 await page.addInitScript(()=>{
  window.stoppedTracks=0;
  Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>window.stoppedTracks++}]})}});
  window.MediaRecorder=class {
   constructor(){this.state="inactive";this.mimeType="audio/webm";}
   start(){this.state="recording";}
   stop(){this.state="inactive";queueMicrotask(()=>{this.ondataavailable({data:new Blob(["mock audio"],{type:this.mimeType})});this.onstop();});}
  };
 });
 await page.goto(url+"speaking.html");await expect(page.locator("#sp-title")).toBeVisible();
 await page.locator("#sp-record").click();await expect(page.locator("#sp-record-status")).toHaveText("録音中…");
 await expect(page.locator("#sp-list button").first()).toBeDisabled();
 await expect(page.locator("#sp-read-all")).toBeDisabled();
 await page.locator("#sp-stop").click();await expect(page.locator("#sp-record-status")).toContainText("録音終了");
 await expect(page.locator("#sp-playback")).toHaveAttribute("src",/^blob:/);
 await expect(page.locator("#sp-download")).toHaveAttribute("download","speaking-a001.webm");
 expect(await page.evaluate(()=>window.stoppedTracks)).toBe(1);
 expect(await page.evaluate(()=>localStorage.getItem("expression-speaking-review-v1"))).toBeNull();
 await page.locator('[data-lesson="a002"]').click();
 await expect(page.locator("#sp-playback")).toBeHidden();
 await expect(page.locator("#sp-playback")).not.toHaveAttribute("src",/./);
});

test("speaking lab supports interactive recitation ladder, hints, check diff and target time",async({page})=>{
 await page.goto(url+"speaking.html");await expect(page.locator("#sp-title")).toBeVisible();
 await expect(page.locator("#sp-time")).toHaveText("0:00 / 1:00");
 await page.getByRole("button",{name:"90秒"}).click();
 await expect(page.locator("#sp-time")).toHaveText("0:00 / 1:30");
 // Full mode chunk toggle
 await page.getByRole("button",{name:"次の段落を隠す"}).click();
 await expect(page.locator("#sp-drill-tools")).toContainText("非表示: 1 /");
 await expect(page.locator(".sp-chunk-hidden")).toHaveCount(1);
 // Cloze mode interactive reveal
 await page.getByRole("button",{name:"穴埋め"}).click();
 await expect(page.locator("#sp-script")).not.toContainText("a starting point");
 await page.locator(".sp-blank").first().click();
 await expect(page.locator(".sp-blank").first()).toHaveAttribute("aria-pressed","true");
 await expect(page.locator("#sp-script")).toContainText("a starting point");
 await page.getByRole("button",{name:"空欄をリセット"}).click();
 await expect(page.locator("#sp-script")).not.toContainText("a starting point");
 // Initials mode and sentence hint
 await page.getByRole("button",{name:"頭文字"}).click();
 await expect(page.locator("#sp-script")).toHaveClass(/is-initials/);
 await expect(page.locator("#sp-model-audio")).toBeHidden();
 await page.getByRole("button",{name:"次の1文を見る"}).click();
 await expect(page.locator("#sp-hint-box")).toBeVisible();
 await expect(page.locator("#sp-hint-box")).toContainText("ヒント（表示中 1 /");
 // Recall check diff
 await page.locator("#sp-check-panel summary").click();
 await page.locator("#sp-attempt").fill("I think the way to look at AlphaFold is that it gives us a starting point rather than a complete picture.");
 await page.locator("#sp-check").click();
 await expect(page.locator("#sp-check-result")).toContainText("一致率");
 await expect(page.locator("#sp-check-result")).toContainText("表現 1 / 3");
 await expect(page.locator("#sp-list")).toContainText("暗唱 ");
});
