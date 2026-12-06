import {test,expect} from "@playwright/test";
const url="http://127.0.0.1:8765/";
async function fakeSpeech(page){
 await page.addInitScript(()=>{
  const records=[];let current=null;
  const voices=[{voiceURI:"us",name:"Test US",lang:"en-US",localService:true,default:true},{voiceURI:"uk",name:"Test UK",lang:"en-GB",localService:true},{voiceURI:"jp",name:"Test JP",lang:"ja-JP",localService:true}];
  const synth={getVoices:()=>voices,addEventListener:()=>{},cancel(){if(current){const u=current;current=null;u.onerror?.({error:"canceled"});}},speak(u){current=u;records.push({text:u.text,rate:u.rate,lang:u.lang,voice:u.voice?.voiceURI});u.onstart?.();}};
  Object.defineProperty(window,"speechSynthesis",{value:synth,configurable:true});
  Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class{constructor(text){this.text=text;}},configurable:true});
  window.__speech={records,end(){const u=current;current=null;u?.onend?.();},active:()=>!!current};
 });
}
async function fakeKokoro(page){
 await page.route("**/assets/kokoro.js*",route=>route.fulfill({contentType:"application/javascript",body:`
  window.__speech={records:[],current:null,end(){const c=this.current;this.current=null;c?.end("AI音声の再生が終了しました。");},active(){return !!this.current;}};
  window.ExpressionKokoro={supported:true,stop(){window.__speech.current=null;},clear:async()=>true,play(parts,rate,callbacks){window.__speech.records.push({parts,rate});window.__speech.current=callbacks;callbacks.progress("AI音声を再生中（テスト）");}};
 `}));
}
test("speech controls and practice do not reveal the answer",async({page})=>{
 await fakeSpeech(page);await fakeKokoro(page);await page.goto(url);
 const phrase=page.locator('.card [data-kind="phrase"]').first();
 await expect(phrase).toBeEnabled();
 await page.locator("#audio-preferences summary").click();
 await page.locator("#ai-voice").selectOption("bf_emma");
 await page.locator("#speech-rate").selectOption("0.75");
 const expected=await phrase.getAttribute("data-speech");
 await phrase.click();
 expect(await page.evaluate(()=>window.__speech.records.at(-1))).toEqual({parts:[{text:expected,voice:"bf_emma"}],rate:0.75});
 await expect(phrase).toHaveAttribute("aria-pressed","true");
 await phrase.click();
 await expect(phrase).toHaveAttribute("aria-pressed","false");
 const dialog=page.locator('[data-kind="dialogue"]').first();
 await dialog.click();
 expect(await page.evaluate(()=>window.__speech.records.at(-1).parts.map(p=>p.text).join("\n"))).toBe((await dialog.getAttribute("data-speech")).trim());
 await page.evaluate(()=>window.__speech.end());
 await expect(dialog).toHaveAttribute("aria-pressed","false");
 await page.locator(".card").first().getByRole("button",{name:"この表現を練習"}).click();
 await expect(page.locator("#answer")).toBeHidden();
 const partner=page.locator("#partner-speech");
 await expect(partner).toBeVisible();
 await partner.click();
 expect(await page.evaluate(()=>window.__speech.records.at(-1).parts.map(p=>p.text).join("\n"))).toBe((await partner.getAttribute("data-speech")).trim());
 await expect(page.locator("#answer")).toBeHidden();
 await page.locator("#reveal").click();
 await page.locator('[data-kind="practice-answer"]').click();
 expect(await page.evaluate(()=>window.__speech.records.at(-1).parts.map(p=>p.text).join("\n"))).toBe(await page.locator("#answer .english").textContent());
 await page.locator("#next").click();
 expect(await page.evaluate(()=>window.__speech.active())).toBe(false);
 await expect(page.locator("#answer")).toBeHidden();
 await page.locator("#eiken").click();
 await expect(page.locator("#total")).toHaveText("300");
 await expect(page.locator('[data-kind="example"]').first()).toBeEnabled();
 await page.locator('[data-kind="example"]').first().click();
 await page.locator("#speech-stop").click();
 expect(await page.evaluate(()=>window.__speech.active())).toBe(false);
});
test("unsupported Kokoro preserves text learning",async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(window,"Worker",{value:undefined,configurable:true}));
 await page.goto(url);
 await expect(page.locator("#speech-status")).toContainText("対応していません");
 await expect(page.locator('.card [data-kind="phrase"]').first()).toBeDisabled();
 await page.locator("#random").click();
 await expect(page.locator("#practice")).toBeVisible();
 await page.locator("#reveal").click();
 await expect(page.locator("#answer")).toBeVisible();
});

test("every example has a visible, dedicated primary play action on desktop and mobile",async({page})=>{
 await fakeSpeech(page);await fakeKokoro(page);await page.goto(url);
 await expect(page.locator("#total")).toHaveText("108");
 for(const collection of ["conversation","eiken"]){
  await page.locator("#"+collection).click();
  await expect(page.locator("#total")).toHaveText(collection==="conversation"?"108":"300");
  const cards=page.locator(".example");
  const buttons=page.locator(".example-head button[data-kind=example]");
  await expect(buttons).toHaveCount(collection==="conversation"?168:900);
  expect(await cards.count()).toBe(await buttons.count());
  for(const width of [1280,390]){
   await page.setViewportSize({width,height:844});
   const first=cards.first(),button=first.locator(".example-head button");
   await expect(button).toBeVisible();
   await expect(button.locator(".play-label")).toHaveText("例文を再生");
   const box=await button.boundingBox();
   expect(box.height).toBeGreaterThanOrEqual(44);
   await button.click();
   await expect(button.locator(".stop-label")).toBeVisible();
   await expect(first.locator(".example-feedback")).toHaveText("AI音声を再生中（テスト）");
   await page.evaluate(()=>window.__speech.end());
   await expect(button.locator(".play-label")).toBeVisible();
   await expect(first.locator(".example-feedback")).toHaveText("AI音声の再生が終了しました。");
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  }
 }
});

test("Kokoro default uses local worker, two voices, cancellation and cache without browser fallback",async({page})=>{
 await fakeSpeech(page);
 await page.addInitScript(()=>{
  window.__aiCalls=[];window.__terminated=0;window.__aiFail=false;window.__aiDelay=false;
  class WorkerMock{
   constructor(){this.dead=false;}
   terminate(){this.dead=true;window.__terminated++;}
   postMessage(m){
    window.__aiCalls.push(m);
    if(window.__aiDelay)return;
    setTimeout(()=>{if(this.dead)return;
     if(window.__aiFail){this.onmessage({data:{id:m.id,type:"error"}});return;}
     const b=new Blob([new Uint8Array(100)],{type:"audio/wav"});
     this.onmessage({data:{id:m.id,type:"result",blob:b,duration:1,elapsed:10}});
    },10);
   }
  }
  Object.defineProperty(window,"Worker",{value:WorkerMock});
  class AudioMock{
   constructor(url){this.src=url;}
   play(){this.onplaying?.();return Promise.resolve();}
   pause(){}removeAttribute(){}load(){}
  }
  Object.defineProperty(window,"Audio",{value:AudioMock});
 });
 await page.goto(url);
 await expect(page.locator("#total")).toHaveText("108");
 await expect(page.locator("#speech-engine")).toHaveCount(0);
 expect(await page.evaluate(()=>window.__aiCalls.length)).toBe(0);
 const dialogue=page.locator('[data-kind="dialogue"]').first(),button=page.locator('[data-kind="example"]').first();
 await page.route("**/shared-audio/manifest.json",route=>route.fulfill({json:{schemaVersion:1,identityVersion:"kokoro-js@1.2.1/82m-v1.0/q8/wasm/pcm16/pause500/v1",codec:"mp3",entries:{}}}));
 await page.locator("#audio-preferences summary").click();
 await page.locator("#ai-voice").selectOption("bf_emma");
 await page.locator("#ai-partner").selectOption("am_michael");
 await dialogue.click();
 await expect(page.locator("#speech-status")).toHaveAttribute("data-source",/^新規生成/);
 const request=await page.evaluate(()=>window.__aiCalls[0]);
 expect(request.parts.map(x=>x.voice)).toEqual(["am_michael","bf_emma"]);
 expect(request.parts.map(x=>x.text).join("\n")).toBe(await dialogue.getAttribute("data-speech"));
 await dialogue.click();
 await dialogue.click();
 await expect(page.locator("#speech-status")).toHaveAttribute("data-source",/キャッシュ/);
 expect(await page.evaluate(()=>window.__aiCalls.length)).toBe(1);
 await dialogue.click();
 await page.evaluate(()=>window.__aiDelay=true);
 await button.click();
 await expect.poll(()=>page.evaluate(()=>window.__aiCalls.length)).toBe(2);
 await button.click();
 expect(await page.evaluate(()=>window.__terminated)).toBeGreaterThan(0);
 await page.evaluate(()=>{window.__aiDelay=false;window.__aiFail=true;});
 await button.click();
 await expect(page.locator("#speech-status")).toContainText("生成に失敗");
 await expect(button).toHaveAttribute("aria-pressed","false");
 expect(await page.evaluate(()=>window.__speech.records.length)).toBe(0);
 await expect(page.locator("#ai-clear")).toHaveCount(0);
 expect(await page.evaluate(()=>window.ExpressionKokoro.clear())).toBe(true);
});

test("shared MP3 is verified, reused across reload and avoids loading the AI worker",async({page})=>{
 await fakeSpeech(page);
 await page.addInitScript(()=>{
  window.__workerCount=0;
  Object.defineProperty(window,"Worker",{value:class{constructor(){window.__workerCount++;throw Error("Unexpected inference");}}});
  Object.defineProperty(window,"Audio",{value:class{constructor(url){this.src=url;}play(){this.onplaying?.();return Promise.resolve();}pause(){}removeAttribute(){}load(){}}});
 });
 await page.goto(url);
 await expect(page.locator("#total")).toHaveText("108");
 const button=page.locator('[data-kind="example"]').first();
 const text=(await button.getAttribute("data-speech")).trim();
 const {createHash}=await import("node:crypto");
 const sha=b=>createHash("sha256").update(b).digest("hex");
 const version="kokoro-js@1.2.1/82m-v1.0/q8/wasm/pcm16/pause500/v1";
 const key=sha(JSON.stringify([version,[{text,voice:"af_heart"}]]));
 const bytes=Buffer.alloc(256,123);let manifestRequests=0,clipRequests=0;
 await page.route("**/shared-audio/manifest.json",route=>{manifestRequests++;return route.fulfill({json:{schemaVersion:1,identityVersion:version,codec:"mp3",entries:{[key]:{bytes:bytes.length,sha256:sha(bytes),duration:1}}}});});
 await page.route("**/shared-audio/clips/"+key+".mp3",route=>{clipRequests++;return route.fulfill({contentType:"audio/mpeg",body:bytes});});
 await button.click();
 await expect(page.locator("#speech-status")).toHaveAttribute("data-source","共有キャッシュ");
 expect(await page.evaluate(()=>window.__workerCount)).toBe(0);
 expect(clipRequests).toBe(1);
 await expect.poll(()=>page.evaluate(async()=>await new Promise(resolve=>{
  const req=indexedDB.open("expression-kokoro-audio-v1",1);
  req.onerror=()=>resolve(0);
  req.onsuccess=()=>{const db=req.result;const count=db.transaction("clips").objectStore("clips").count();count.onsuccess=()=>{resolve(count.result);db.close();};count.onerror=()=>{resolve(0);db.close();};};
 }))).toBe(1);
 await page.reload();await expect(page.locator("#total")).toHaveText("108");
 await button.click();
 await expect(page.locator("#speech-status")).toHaveAttribute("data-source","保存済み音声");
 expect(await page.evaluate(()=>window.__workerCount)).toBe(0);
 expect(manifestRequests).toBe(1);expect(clipRequests).toBe(1);
});
test("corrupt shared clip falls back to device generation",async({page})=>{
 await fakeSpeech(page);
 await page.addInitScript(()=>{
  window.__workerCount=0;
  Object.defineProperty(window,"Worker",{value:class{constructor(){window.__workerCount++;}terminate(){}postMessage(m){setTimeout(()=>this.onmessage({data:{id:m.id,type:"result",blob:new Blob([new Uint8Array(100)],{type:"audio/wav"}),duration:1,elapsed:20}}),0);}}});
  Object.defineProperty(window,"Audio",{value:class{play(){this.onplaying?.();return Promise.resolve();}pause(){}removeAttribute(){}load(){}}});
 });
 await page.goto(url);await expect(page.locator("#total")).toHaveText("108");
 const button=page.locator('[data-kind="example"]').first();
 const text=(await button.getAttribute("data-speech")).trim();
 const {createHash}=await import("node:crypto");
 const version="kokoro-js@1.2.1/82m-v1.0/q8/wasm/pcm16/pause500/v1";
 const key=createHash("sha256").update(JSON.stringify([version,[{text,voice:"af_heart"}]])).digest("hex");
 await page.route("**/shared-audio/manifest.json",route=>route.fulfill({json:{schemaVersion:1,identityVersion:version,codec:"mp3",entries:{[key]:{bytes:256,sha256:"0".repeat(64),duration:1}}}}));
 await page.route("**/shared-audio/clips/"+key+".mp3",route=>route.fulfill({contentType:"audio/mpeg",body:Buffer.alloc(256,123)}));
 await button.click();
 await expect(page.locator("#speech-status")).toHaveAttribute("data-source",/^新規生成/);
 expect(await page.evaluate(()=>window.__workerCount)).toBe(1);
});

test("Kokoro voice and speed settings persist and no standard voice option remains",async({page})=>{
 await page.goto(url);
 await expect(page.locator("#total")).toHaveText("108");
 await expect(page.locator("#speech-engine")).toHaveCount(0);
 await expect(page.locator("#speech-voice")).toHaveCount(0);
 await page.locator("#audio-preferences summary").click();
 await page.locator("#ai-voice").selectOption("bf_emma");
 await page.locator("#ai-partner").selectOption("bm_fable");
 await page.locator("#speech-rate").selectOption("0.85");
 await page.reload();
 await expect(page.locator("#ai-voice")).toHaveValue("bf_emma");
 await expect(page.locator("#ai-partner")).toHaveValue("bm_fable");
 await expect(page.locator("#speech-rate")).toHaveValue("0.85");
});

test("audio preferences start collapsed; essential settings remain accessible",async({page})=>{await page.goto(url);await expect(page.locator("#total")).toHaveText("108");await expect(page.locator("#audio-preferences")).not.toHaveAttribute("open","");await expect(page.locator("#ai-voice")).toBeHidden();await page.locator("#audio-preferences summary").click();await expect(page.locator("#ai-voice")).toBeVisible();await expect(page.locator("#speech-rate")).toBeVisible();});
