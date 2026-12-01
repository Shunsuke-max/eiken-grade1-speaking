import assert from "node:assert/strict";
import {
  HUBERT_VOCAB,
  HUBERT_BLANK_ID,
  PHONES,
  validateVocab,
  decode,
  decodeWithFrames,
  align,
  alignWords,
  reference,
  trimSilence,
  prepare,
  prepareAudio,
  buildAssessment
} from "../assets/pronunciation-core.mjs";

// 1. Vocabulary contract (43 tokens: 39 ARPAbet + [UNK]=39 + [PAD]=40 + <s>=41 + </s>=42)
assert.equal(HUBERT_VOCAB.length, 43);
assert.equal(HUBERT_VOCAB[HUBERT_BLANK_ID], "[PAD]");
assert.equal(HUBERT_VOCAB[39], "[UNK]");
assert.equal(HUBERT_VOCAB[41], "<s>");
assert.equal(HUBERT_VOCAB[42], "</s>");
validateVocab(HUBERT_VOCAB, HUBERT_BLANK_ID);
assert.throws(() => validateVocab(HUBERT_VOCAB.slice(0, 41), HUBERT_BLANK_ID));
assert.throws(() => validateVocab(HUBERT_VOCAB, 0));

// 2. CTC decoding: collapses repeats, skips blank and special tokens (<s>, </s>, [UNK])
const miniLabels = ["R", "[PAD]", "L", "<s>", "</s>", "[UNK]"];
const miniFrames = [
  [9, 0, 0, 0, 0, 0], // R
  [9, 0, 0, 0, 0, 0], // R (collapsed)
  [0, 9, 0, 0, 0, 0], // [PAD] (blank resets)
  [9, 0, 0, 0, 0, 0], // R (second R)
  [0, 0, 0, 9, 0, 0], // <s> (ignored)
  [0, 0, 9, 0, 0, 0], // L
  [0, 0, 0, 0, 9, 0], // </s> (ignored)
  [0, 0, 0, 0, 0, 9]  // [UNK] (ignored)
].flat();
assert.deepEqual(decode(miniFrames, 8, miniLabels, 1, 6), ["R", "R", "L"]);

const frameTokens = decodeWithFrames(miniFrames, 8, miniLabels, 1, 6);
assert.equal(frameTokens.length, 3);
assert.equal(frameTokens[0].startFrame, 0);
assert.equal(frameTokens[0].endFrame, 1);
assert.ok(frameTokens[0].confidence > 0.99);

// Stride mismatch must throw
assert.throws(() => decode(miniFrames, 8, miniLabels, 1, 4));

// 3. Edit distance alignment: match, substitution, deletion, insertion
const subRes = align(["R", "AY", "T"], ["L", "AY", "T"]);
assert.equal(subRes.agreement, 67);
assert.equal(subRes.substitutions, 1);
assert.equal(subRes.deletions, 0);
assert.equal(subRes.insertions, 0);
assert.deepEqual(subRes.matches, ["L", "AY", "T"]);
assert.equal(subRes.ops[0].type, "substitute");

const delRes = align(["R", "AY", "T"], ["R", "T"]);
assert.deepEqual(delRes.matches, ["R", null, "T"]);
assert.equal(delRes.deletions, 1);

const insRes = align(["R"], ["R", "L"]);
assert.equal(insRes.insertions, 1);
assert.equal(insRes.ops.some(op => op.type === "insert" && op.actual === "L"), true);

// 4. Multi-pronunciation CMUdict resolution & supplemental lexicon & possessives
const miniDict = {
  "right": "R AY1 T",
  "the": "DH AH0",
  "the(2)": "DH AH1",
  "the(3)": "DH IY0",
  "to": "T UW1",
  "to(2)": "T IH0",
  "to(3)": "T AH0",
  "read": "R EH1 D",
  "read(2)": "R IY1 D",
  "textbook": "T EH1 K S T B UH2 K",
  "long": "L AO1 NG",
  "term": "T ER1 M"
};
const refBasic = reference("Right!", miniDict);
assert.deepEqual(refBasic[0].phones, ["R", "AY", "T"]);

// Deduplicated stress-less variants for "the"
const refThe = reference("the", miniDict);
assert.deepEqual(refThe[0].variants, [["DH", "AH"], ["DH", "IY"]]);

// Possessive 's fallback
const refPoss = reference("textbook's", miniDict);
assert.deepEqual(refPoss[0].phones, ["T", "EH", "K", "S", "T", "B", "UH", "K", "S"]);

// Hyphenated split
const refHyphen = reference("long-term", miniDict);
assert.deepEqual(refHyphen.map(w => w.word), ["long", "term"]);

// Supplemental lexicon coverage (e.g., json, memorization, chatbots)
const refSupp = reference("json memorization chatbots", miniDict);
assert.equal(refSupp.length, 3);
assert.ok(refSupp.every(w => w.phones.every(p => PHONES.has(p))));

// Reject digits and unknown words
assert.throws(() => reference("Grade 1", miniDict), /数字/);
assert.throws(() => reference("xylophonistxyz", miniDict), /発音辞書にない単語/);

// 5. Global variant-aware DP alignment selects matching CMUdict alternate
const wordsToRead = reference("to read the", miniDict);
const alignedAlt = alignWords(wordsToRead, ["T", "AH", "R", "IY", "D", "DH", "IY"]);
assert.equal(alignedAlt.agreement, 100);
assert.equal(alignedAlt.distance, 0);
assert.equal(alignedAlt.details[0].phones.join(" "), "T AH");
assert.equal(alignedAlt.details[1].phones.join(" "), "R IY D");
assert.equal(alignedAlt.details[2].phones.join(" "), "DH IY");

// Contrast tips triggered on R -> L substitution
const alignedMinimal = alignWords(reference("right", miniDict), ["L", "AY", "T"]);
assert.equal(alignedMinimal.substitutions, 1);
assert.ok(alignedMinimal.tips.some(t => t.label === "R / L"));

// 6. Audio preprocessing: silence rejection, clipping rejection, trimming & edge padding
assert.throws(() => prepare(new Float32Array(16000)), /小さすぎ/);
assert.throws(() => prepare(new Float32Array(1000)), /0\.3〜30秒/);
assert.throws(() => prepare(Float32Array.from({ length: 16000 }, () => 1.0)), /音割れ/);

// Leading/trailing long silence gets trimmed while preserving 200ms margin
const speech1s = Float32Array.from({ length: 16000 }, (_, i) => 0.12 * Math.sin(i / 18));
const padded5s = new Float32Array(80000);
padded5s.set(speech1s, 32000); // 2s silence + 1s speech + 2s silence
const metaTrim = prepareAudio(padded5s);
assert.equal(metaTrim.originalDuration, 5);
assert.ok(metaTrim.analyzedDuration < 1.6, `Expected trimmed duration < 1.6s, got ${metaTrim.analyzedDuration}`);
assert.ok(metaTrim.analyzedDuration >= 1.35, `Expected margin preserved >= 1.35s, got ${metaTrim.analyzedDuration}`);

// Zero-margin speech gets padded to avoid HuBERT CNN edge clipping
const noMargin = trimSilence(speech1s, 16000);
assert.ok(noMargin.paddedMs >= 300, `Expected edge padding >= 300ms, got ${noMargin.paddedMs}`);

// Zero-mean unit-variance normalization
const normalized = prepare(speech1s);
let mean = 0, sq = 0;
for (const x of normalized) { mean += x; sq += x * x; }
mean /= normalized.length;
const variance = sq / normalized.length - mean * mean;
assert.ok(Math.abs(mean) < 1e-4);
assert.ok(Math.abs(variance - 1) < 1e-3);

// 7. Assessment builder schema contract
const built = buildAssessment({
  words: reference("right", miniDict),
  tokens: [{ phone: "R", id: 27, startFrame: 5, endFrame: 8, peakLogit: 5, confidence: 0.99 }, { phone: "AY", id: 5, startFrame: 9, endFrame: 14, peakLogit: 6, confidence: 0.99 }, { phone: "T", id: 30, startFrame: 15, endFrame: 17, peakLogit: 5, confidence: 0.99 }],
  audioMeta: metaTrim,
  engineMeta: { id: "test", backend: "wasm" },
  timings: { warm: false, cacheHit: true, inferenceMs: 250 }
});
assert.equal(built.schemaVersion, 1);
assert.equal(built.agreement, 100);
assert.equal(built.details.length, 1);

console.log("pronunciation core tests passed");
