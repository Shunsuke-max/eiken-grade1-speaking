import {test,expect} from "@playwright/test";
import {mkdirSync,writeFileSync} from "node:fs";
test("real Kokoro WASM worker produces non-silent WAV and reports cold/warm timing",async({page})=>{
 test.setTimeout(420000);
 page.on("console",msg=>{if(msg.type()==="error"||msg.type()==="warning")console.log(msg.type(),msg.text().slice(0,500));});
 await page.goto("http://127.0.0.1:8765/");
 const report=await page.evaluate(async()=>{
  const w=new Worker(new URL("assets/kokoro-worker.mjs",document.baseURI),{type:"module"});
  const run=(id,parts)=>new Promise((resolve,reject)=>{
   const started=performance.now(),timeout=setTimeout(()=>reject(Error("worker timeout")),180000);
   w.onerror=e=>{clearTimeout(timeout);reject(Error(e.message||"worker error"));};
   w.onmessage=async({data:m})=>{
    if(m.id!==id)return;
    if(m.type==="progress")return;
    clearTimeout(timeout);
    if(m.type!=="result"){reject(Error(m.message||"worker error"));return;}
    try{
     const b=await m.blob.arrayBuffer(),v=new DataView(b);
     const tag=i=>String.fromCharCode(...new Uint8Array(b,i,4));
     const count=(b.byteLength-44)/2;let peak=0,energy=0,clipped=0;
     for(let i=44;i<b.byteLength;i+=2){const x=v.getInt16(i,true)/32768;peak=Math.max(peak,Math.abs(x));energy+=x*x;if(Math.abs(x)>.999)clipped++;}
     resolve({id,cold:m.cold,backend:m.backend,dtype:m.dtype,loadMs:m.loadMs,inferenceMs:m.elapsed,totalMs:performance.now()-started,duration:m.duration,rtf:m.elapsed/1000/m.duration,bytes:b.byteLength,riff:tag(0),wave:tag(8),sampleRate:v.getUint32(24,true),samples:count,peak,rms:Math.sqrt(energy/count),clippedFraction:clipped/count});
    }catch(e){reject(e);}
   };
   w.postMessage({id,parts});
  });
  try{
   const first=await run(1,[{text:"I see what you mean.",voice:"af_heart"}]);
   const second=await run(2,[{text:"Let us figure it out together.",voice:"am_michael"}]);
   const dialogue=await run(3,[{text:"Are you ready?",voice:"am_michael"},{text:"Yes, let's get started.",voice:"af_heart"}]);
   return {schemaVersion:1,model:"onnx-community/Kokoro-82M-v1.0-ONNX",library:"kokoro-js@1.2.1",browser:navigator.userAgent,hardwareConcurrency:navigator.hardwareConcurrency,measurements:[first,second,dialogue]};
  }finally{w.terminate();}
 });
 console.log("KOKORO_MEASUREMENTS",JSON.stringify(report));
 mkdirSync("test-results",{recursive:true});
 writeFileSync("test-results/kokoro-real.json",JSON.stringify(report,null,2));
 for(const m of report.measurements){
  expect(m.backend).toBe("wasm");expect(m.dtype).toBe("q8");
  expect(m.riff).toBe("RIFF");expect(m.wave).toBe("WAVE");
  expect(m.sampleRate).toBe(24000);
  expect(m.duration).toBeGreaterThan(0.2);expect(m.duration).toBeLessThan(60);
  expect(m.peak).toBeGreaterThan(.01);expect(m.rms).toBeGreaterThan(.001);
  expect(m.rtf).toBeGreaterThan(0);expect(Number.isFinite(m.rtf)).toBe(true);
  expect(m.samples/m.sampleRate).toBeCloseTo(m.duration,4);
 }
 expect(report.measurements[0].cold).toBe(true);
 expect(report.measurements[0].loadMs).toBeGreaterThan(0);
 for(const m of report.measurements.slice(1)){expect(m.cold).toBe(false);expect(m.loadMs).toBe(0);}
});
