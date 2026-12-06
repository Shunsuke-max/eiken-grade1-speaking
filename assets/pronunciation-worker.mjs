// Dedicated Web Worker for browser-local phoneme recognition.
// All audio processing and inference stay inside the user's browser;
// no recorded audio is ever transmitted to any server.

import {
  HUBERT_VOCAB,
  HUBERT_BLANK_ID,
  validateVocab,
  decodeWithFrames,
  reference,
  prepareAudio,
  buildAssessment
} from "./pronunciation-core.mjs";
import {buildAcousticEvidence} from "./pronunciation-evidence.mjs?v=1";

const CACHE_NAME = "expression-pronunciation-v2";
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";

// Pinned to an immutable commit of ron-jo/hubert-base-phoneme-en-onnx (Apache-2.0).
// hubert_phoneme_emb.onnx retains the original LibriSpeech-960 weights
// (Peacockery/hubert-base-phoneme-en) without L2 canonical over-correction,
// while exposing hidden states for future GOP/alignment extensions.
// We request only the "logits" output tensor for current CTC decoding.
const MODEL_CONFIG = Object.freeze({
  id: "ron-jo/hubert-base-phoneme-en-onnx@f3bb2cd6/hubert_phoneme_emb.onnx",
  url: "https://huggingface.co/ron-jo/hubert-base-phoneme-en-onnx/resolve/f3bb2cd6e990ec859a9a2f7bb5e29d083893dd41/hubert_phoneme_emb.onnx",
  sha256: "de142bc9db527a97ec61d2e8b42722acb78d20c28ee046d2a3e0d95cfbb49f74",
  expectedBytes: 121952194,
  backend: "wasm",
  quantization: "int8-dynamic"
});

const LEXICON_CONFIG = Object.freeze({
  id: "cmu-pronouncing-dictionary@3.0.0",
  url: "https://cdn.jsdelivr.net/npm/cmu-pronouncing-dictionary@3.0.0/index.js",
  sha256: "ef8b2b976d2e5801b7541ebcc7714f538d1ffa0ebb28645259536e2666bd2948"
});

class RecoverableError extends Error {
  constructor(message) {
    super(message);
    this.recoverable = true;
  }
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

async function openCacheSafe() {
  if (typeof caches === "undefined") return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

async function readResponseWithProgress(response, expectedBytes, onProgress) {
  const headerLen = Number(response.headers.get("content-length")) || expectedBytes || 0;
  if (!response.body || typeof response.body.getReader !== "function") {
    const buf = new Uint8Array(await response.arrayBuffer());
    onProgress?.(buf.byteLength, headerLen || buf.byteLength);
    return buf;
  }

  const reader = response.body.getReader();
  let lastEmit = 0;

  if (headerLen > 0) {
    const out = new Uint8Array(headerLen);
    let offset = 0;
    let overflow = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!overflow && offset + value.byteLength <= out.byteLength) {
        out.set(value, offset);
        offset += value.byteLength;
      } else {
        if (!overflow) overflow = [out.subarray(0, offset)];
        overflow.push(value);
        offset += value.byteLength;
      }
      const now = performance.now();
      if (now - lastEmit >= 120 || offset >= headerLen) {
        lastEmit = now;
        onProgress?.(offset, headerLen);
      }
    }
    if (!overflow) {
      return offset === out.byteLength ? out : out.subarray(0, offset);
    }
    const merged = new Uint8Array(offset);
    let pos = 0;
    for (const chunk of overflow) {
      merged.set(chunk, pos);
      pos += chunk.byteLength;
    }
    return merged;
  }

  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    const now = performance.now();
    if (now - lastEmit >= 150) {
      lastEmit = now;
      onProgress?.(total, 0);
    }
  }
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.byteLength;
  }
  onProgress?.(total, total);
  return merged;
}

async function fetchVerifiedBytes({ url, sha256, expectedBytes, contentType, label, onProgress }) {
  const cache = await openCacheSafe();
  let fromCache = false;
  let bytes = null;
  let sha256Ms = 0;

  const cached = await cache?.match(url);
  if (cached) {
    fromCache = true;
    bytes = new Uint8Array(await cached.arrayBuffer());
    const tSha0 = performance.now();
    const actual = await sha256Hex(bytes);
    sha256Ms = Math.round(performance.now() - tSha0);
    if (actual !== sha256) {
      // Corrupt cache entry: evict and re-fetch cleanly from origin.
      await cache.delete(url);
      bytes = null;
      fromCache = false;
    }
  }

  if (!bytes) {
    const response = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!response.ok) {
      throw new Error(`${label}の取得に失敗しました（HTTP ${response.status}）。通信状況を確認して再試行してください。`);
    }
    bytes = await readResponseWithProgress(response, expectedBytes, onProgress);
    const tSha0 = performance.now();
    const actual = await sha256Hex(bytes);
    sha256Ms = Math.round(performance.now() - tSha0);
    if (actual !== sha256) {
      throw new Error(`${label}の整合性検証（SHA-256）に失敗しました。`);
    }
    try {
      await cache?.put(
        url,
        new Response(bytes, { headers: { "Content-Type": contentType } })
      );
    } catch {
      // Cache quota exceeded or private browsing: proceed without persisting.
    }
  }

  return { bytes, fromCache, sha256Ms };
}

class CmuLexiconStore {
  constructor() {
    this.dictionary = null;
    this.cacheHit = false;
  }

  async ensureLoaded(emit) {
    if (this.dictionary) return this.dictionary;
    emit({ type: "status", stage: "lexicon", message: "発音辞書を準備中…" });
    const { bytes, fromCache } = await fetchVerifiedBytes({
      url: LEXICON_CONFIG.url,
      sha256: LEXICON_CONFIG.sha256,
      expectedBytes: 4699401,
      contentType: "text/plain; charset=utf-8",
      label: "CMU発音辞書"
    });
    this.cacheHit = fromCache;
    const raw = new TextDecoder("utf-8").decode(bytes);
    const marker = "export const dictionary = ";
    const idx = raw.indexOf(marker);
    if (idx < 0) throw new Error("CMU発音辞書の形式を解釈できませんでした。");
    const parsed = JSON.parse(raw.slice(idx + marker.length));
    if (!parsed || typeof parsed !== "object" || !parsed.right) {
      throw new Error("CMU発音辞書の内容が不正です。");
    }
    this.dictionary = parsed;
    return this.dictionary;
  }
}

class HubertCtcAcousticEngine {
  constructor() {
    this.ort = null;
    this.session = null;
    this.lastLoadMeta = null;
  }

  async ensureLoaded(emit) {
    if (this.session && this.ort) {
      return { warm: true, ...this.lastLoadMeta };
    }

    validateVocab(HUBERT_VOCAB, HUBERT_BLANK_ID);
    const tStart = performance.now();

    emit({ type: "status", stage: "runtime", message: "推論ランタイムを準備中…" });
    const ort = await import(ORT_BASE + "ort.wasm.min.mjs");
    ort.env.wasm.wasmPaths = ORT_BASE;
    ort.env.wasm.numThreads = 1;

    emit({
      type: "status",
      stage: "download",
      message: "音素認識モデルを確認中（初回は約116MBを取得します）…"
    });

    const { bytes, fromCache, sha256Ms } = await fetchVerifiedBytes({
      url: MODEL_CONFIG.url,
      sha256: MODEL_CONFIG.sha256,
      expectedBytes: MODEL_CONFIG.expectedBytes,
      contentType: "application/octet-stream",
      label: "音素認識モデル",
      onProgress: (loaded, total) => {
        const mbLoaded = (loaded / 1048576).toFixed(1);
        const mbTotal = total ? (total / 1048576).toFixed(0) : "116";
        const percent = total ? Math.min(99, Math.round((loaded / total) * 100)) : null;
        emit({
          type: "progress",
          stage: "download",
          percent,
          loadedBytes: loaded,
          totalBytes: total,
          message: percent !== null
            ? `音素認識モデルを取得中… ${percent}%（${mbLoaded} / ${mbTotal} MB）`
            : `音素認識モデルを取得中… ${mbLoaded} MB`
        });
      }
    });

    emit({
      type: "status",
      stage: "init",
      message: fromCache
        ? "キャッシュ済みモデルを初期化中…"
        : "音素認識モデルを初期化中…"
    });

    const tSess0 = performance.now();
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: [MODEL_CONFIG.backend],
      graphOptimizationLevel: "all"
    });
    const sessionCreateMs = Math.round(performance.now() - tSess0);

    if (!session.inputNames.includes("input_values") || !session.outputNames.includes("logits")) {
      await session.release?.();
      throw new Error("モデルの入出力仕様が一致しません。");
    }

    this.ort = ort;
    this.session = session;
    this.lastLoadMeta = {
      cacheHit: fromCache,
      loadMs: Math.round(performance.now() - tStart),
      sha256Ms,
      sessionCreateMs
    };
    return { warm: false, ...this.lastLoadMeta };
  }

  async recognize(normalizedSamples) {
    const tensor = new this.ort.Tensor("float32", normalizedSamples, [1, normalizedSamples.length]);
    let output;
    try {
      const tInf0 = performance.now();
      output = await this.session.run({ input_values: tensor }, ["logits"]);
      const inferenceMs = Math.round(performance.now() - tInf0);
      const logits = output.logits;
      if (!logits || logits.dims.length !== 3 || logits.dims[0] !== 1 || logits.dims[2] !== HUBERT_VOCAB.length) {
        throw new Error(`モデル出力の形状が想定外です（${logits?.dims?.join("×") || "unknown"}）。`);
      }
      const tokens = decodeWithFrames(
        logits.data,
        logits.dims[1],
        HUBERT_VOCAB,
        HUBERT_BLANK_ID,
        logits.dims[2]
      );
      return { tokens, inferenceMs, frames: logits.dims[1], logits: Float32Array.from(logits.data) };
    } finally {
      tensor.dispose?.();
      for (const v of Object.values(output || {})) v.dispose?.();
    }
  }

  async dispose() {
    const s = this.session;
    this.session = null;
    this.lastLoadMeta = null;
    if (s) {
      try { await s.release?.(); } catch {}
    }
  }
}

const lexicon = new CmuLexiconStore();
const acoustic = new HubertCtcAcousticEngine();
let initPromise = null;

async function ensureReady(emit) {
  if (!initPromise) {
    initPromise = (async () => {
      const [dictionary, loadMeta] = await Promise.all([
        lexicon.ensureLoaded(emit),
        acoustic.ensureLoaded(emit)
      ]);
      return { dictionary, loadMeta };
    })().catch(err => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

self.onmessage = async ({ data }) => {
  const id = data?.id;
  const emit = payload => self.postMessage({ id, ...payload });

  if (data?.type === "dispose") {
    initPromise = null;
    await acoustic.dispose();
    emit({ type: "disposed" });
    return;
  }

  if (data?.type === "clearCache") {
    try {
      let deleted = false;
      if (typeof caches !== "undefined") {
        deleted = await caches.delete(CACHE_NAME);
        // Clean up legacy v1 cache from earlier prototype builds if present.
        await caches.delete("expression-pronunciation-v1").catch(() => false);
      }
      emit({ type: "cacheCleared", deleted });
    } catch (err) {
      emit({ type: "error", recoverable: true, message: "モデルキャッシュを削除できませんでした: " + String(err?.message || err) });
    }
    return;
  }

  const tTotal0 = performance.now();
  try {
    // 1. Validate & preprocess audio first (fast local check before any network fetch).
    let audioMeta;
    try {
      audioMeta = prepareAudio(data.samples);
    } catch (err) {
      throw new RecoverableError(String(err?.message || err));
    }

    // 2. Load lexicon + ONNX model (cached after first download).
    const wasWarm = !!acoustic.session;
    const { dictionary, loadMeta } = await ensureReady(emit);

    // 3. Resolve target text into multi-variant ARPAbet phonemes.
    let words;
    try {
      words = reference(data.text, dictionary);
    } catch (err) {
      throw new RecoverableError(String(err?.message || err));
    }

    // 4. Run acoustic CTC inference.
    emit({ type: "status", stage: "infer", message: "録音から音素を推定中…" });
    const { tokens, inferenceMs, frames, logits } = await acoustic.recognize(audioMeta.samples);
    if (!tokens.length) {
      throw new RecoverableError("英語の発話を検出できませんでした。静かな環境ではっきり発音して再度お試しください。");
    }

    // 5. Align observed phonemes against multi-variant reference & build structured result.
    const assessment = buildAssessment({
      words,
      tokens,
      audioMeta: {
        originalDuration: audioMeta.originalDuration,
        analyzedDuration: audioMeta.analyzedDuration,
        peak: Math.round(audioMeta.peak * 1000) / 1000,
        rms: Math.round(audioMeta.rms * 10000) / 10000,
        clippedRatio: Math.round(audioMeta.clippedRatio * 10000) / 10000,
        trimmedLeadMs: audioMeta.trimmedLeadMs,
        trimmedTailMs: audioMeta.trimmedTailMs,
        paddedMs: audioMeta.paddedMs
      },
      engineMeta: {
        id: MODEL_CONFIG.id,
        backend: MODEL_CONFIG.backend,
        quantization: MODEL_CONFIG.quantization,
        lexicon: LEXICON_CONFIG.id,
        frames
      },
      timings: {
        warm: wasWarm,
        cacheHit: loadMeta.cacheHit,
        lexiconCacheHit: lexicon.cacheHit,
        loadMs: wasWarm ? 0 : loadMeta.loadMs,
        sha256Ms: wasWarm ? 0 : loadMeta.sha256Ms,
        sessionCreateMs: wasWarm ? 0 : loadMeta.sessionCreateMs,
        inferenceMs,
        totalMs: Math.round(performance.now() - tTotal0)
      }
    });

    // Keep existing learner feedback usable if experimental features fail.
    let evidence;
    try { evidence = buildAcousticEvidence({logits,frames,details:assessment.details,samples:data.samples}); }
    catch { evidence = {schemaVersion:1,status:"unavailable"}; }
    emit({ type: "result", ...assessment, evidence });
  } catch (err) {
    const recoverable = !!err?.recoverable;
    emit({
      type: "error",
      recoverable,
      message: String(err?.message || err)
    });
  }
};
