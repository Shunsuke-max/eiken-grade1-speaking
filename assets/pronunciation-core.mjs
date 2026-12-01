// Pure deterministic pronunciation analysis primitives.
// No DOM, network, or ONNX Runtime dependencies so this module can run
// in Web Workers, browsers, and Node tests identically.

export const ARPA_PHONES = Object.freeze([
  "AA", "AE", "AH", "AO", "AW", "AY",
  "B", "CH", "D", "DH", "EH", "ER", "EY",
  "F", "G", "HH", "IH", "IY", "JH", "K",
  "L", "M", "N", "NG", "OW", "OY", "P",
  "R", "S", "SH", "T", "TH", "UH", "UW",
  "V", "W", "Y", "Z", "ZH"
]);

export const PHONES = new Set(ARPA_PHONES);

// Exact 43-token CTC vocabulary for Peacockery/hubert-base-phoneme-en
// and ron-jo/hubert-base-phoneme-en-onnx (39 ARPAbet + [UNK], [PAD], <s>, </s>).
export const HUBERT_VOCAB = Object.freeze([
  ...ARPA_PHONES,
  "[UNK]",
  "[PAD]",
  "<s>",
  "</s>"
]);

export const HUBERT_BLANK_ID = 40; // [PAD]

const VOWELS = new Set([
  "AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY", "IH", "IY", "OW", "OY", "UH", "UW"
]);

const VOICELESS_OBSTRUENTS = new Set(["P", "T", "K", "F", "TH"]);
const SIBILANTS = new Set(["S", "Z", "SH", "ZH", "CH", "JH"]);

// Verified ARPAbet supplement for words appearing in this site's corpus that are
// absent from CMU Pronouncing Dictionary 3.0.0.
export const SUPPLEMENTAL_LEXICON = Object.freeze({
  chatbots: ["CH AE T B AA T S"],
  customization: ["K AH S T AH M AH Z EY SH AH N", "K AH S T AH M AY Z EY SH AH N"],
  evaluator: ["IH V AE L Y UW EY T ER", "IY V AE L Y UW EY T ER"],
  evaluators: ["IH V AE L Y UW EY T ER Z", "IY V AE L Y UW EY T ER Z"],
  json: ["JH EY S AH N", "JH EY S AA N"],
  memorization: ["M EH M ER AH Z EY SH AH N", "M EH M ER AY Z EY SH AH N"],
  nonurgent: ["N AA N ER JH AH N T"],
  repairability: ["R IH P EH R AH B IH L AH T IY", "R IY P EH R AH B IH L AH T IY"],
  reproducibility: ["R IY P R AH D UW S AH B IH L AH T IY", "R IH P R AH D UW S AH B IH L AH T IY"],
  sustainably: ["S AH S T EY N AH B L IY"]
});

// Concise, non-diagnostic articulatory comparison tips for common contrasts.
const CONTRAST_TIPS = Object.freeze([
  {
    pair: ["R", "L"],
    label: "R / L",
    tip: "R は舌先を歯茎につけずに軽く引き、L は舌先を上の歯茎に当てて発音します。"
  },
  {
    pair: ["TH", "S"],
    label: "TH / S",
    tip: "TH（無声）は舌先を上の前歯に軽く当てて息を流し、S は舌先を歯茎の近くで狭めて発音します。"
  },
  {
    pair: ["DH", "Z"],
    label: "DH / Z",
    tip: "DH（有声の th）は舌先を上の前歯に軽く当てて声を出し、Z は歯茎付近で摩擦を作ります。"
  },
  {
    pair: ["V", "B"],
    label: "V / B",
    tip: "V は上の前歯を下唇に軽く当てて息と声を出し、B は上下の唇を閉じて破裂させます。"
  },
  {
    pair: ["F", "V"],
    label: "F / V",
    tip: "口の形は同じ（上の前歯を下唇に軽く当てる）で、F は無声、V は声帯を震わせます。"
  },
  {
    pair: ["F", "HH"],
    label: "F / H",
    tip: "F は上の前歯を下唇に軽く当てて息を出し、H は唇を当てずに喉から息を出します。"
  },
  {
    pair: ["IH", "IY"],
    label: "IH / IY",
    tip: "IH（ship）は短く力を抜いた母音、IY（sheep）は口角を引いて長めに張る母音です。"
  },
  {
    pair: ["AE", "EH"],
    label: "AE / EH",
    tip: "AE（cat）は顎を広めに開け、EH（bed）は口を中くらいに開いて短く発音します。"
  },
  {
    pair: ["S", "SH"],
    label: "S / SH",
    tip: "SH は唇をやや丸めて舌の中央を少し上げ、S は唇を丸めずに鋭い息を出します。"
  }
]);

export function validateVocab(labels, blankId) {
  if (!Array.isArray(labels) || labels.length !== HUBERT_VOCAB.length) {
    throw new Error("音素ラベル辞書の長さがモデル仕様と一致しません。");
  }
  for (let i = 0; i < HUBERT_VOCAB.length; i++) {
    if (labels[i] !== HUBERT_VOCAB[i]) {
      throw new Error("音素ラベル辞書の内容がモデル仕様と一致しません。");
    }
  }
  if (blankId !== HUBERT_BLANK_ID) {
    throw new Error("CTC blank ID がモデル仕様と一致しません。");
  }
}

export function decodeWithFrames(data, frames, labels = HUBERT_VOCAB, blank = HUBERT_BLANK_ID, vocabSize = labels.length) {
  if (!Number.isInteger(frames) || frames < 0) {
    throw new Error("出力フレーム数が不正です。");
  }
  if (!Number.isInteger(vocabSize) || vocabSize !== labels.length || vocabSize < 1) {
    throw new Error("出力音素数がモデル仕様と一致しません。");
  }
  if (!data || data.length < frames * vocabSize) {
    throw new Error("出力ロジットのサイズが不足しています。");
  }

  const tokens = [];
  let previous = -1;
  let active = null;

  for (let t = 0; t < frames; t++) {
    const offset = t * vocabSize;
    let best = 0;
    let bestVal = data[offset];
    for (let j = 1; j < vocabSize; j++) {
      const v = data[offset + j];
      if (v > bestVal) {
        bestVal = v;
        best = j;
      }
    }

    if (best === previous && active) {
      active.endFrame = t;
      if (bestVal > active.peakLogit) active.peakLogit = bestVal;
      continue;
    }

    active = null;
    if (best !== blank && PHONES.has(labels[best])) {
      // Compute frame posterior probability (softmax) at peak onset frame for future GOP / confidence use.
      let sumExp = 0;
      for (let j = 0; j < vocabSize; j++) {
        sumExp += Math.exp(data[offset + j] - bestVal);
      }
      const prob = sumExp > 0 ? 1 / sumExp : 0;
      active = {
        phone: labels[best],
        id: best,
        startFrame: t,
        endFrame: t,
        peakLogit: bestVal,
        confidence: Math.round(prob * 1000) / 1000
      };
      tokens.push(active);
    }
    previous = best;
  }

  return tokens;
}

export function decode(data, frames, labels = HUBERT_VOCAB, blank = HUBERT_BLANK_ID, vocabSize = labels.length) {
  return decodeWithFrames(data, frames, labels, blank, vocabSize).map(item => item.phone);
}

function substitutionPenalty(a, b) {
  if (a === b) return 0;
  // Exact Levenshtein cost is 1024; small phonetic tie-breaker only affects equal-distance ties.
  const sameClass = VOWELS.has(a) === VOWELS.has(b);
  return 1024 + (sameClass ? 1 : 3);
}

export function align(expected, actual) {
  const n = expected.length;
  const m = actual.length;
  const UNIT = 1024;
  const d = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = 0; i <= n; i++) d[i][0] = i * UNIT;
  for (let j = 0; j <= m; j++) d[0][j] = j * UNIT;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const del = d[i - 1][j] + UNIT;
      const ins = d[i][j - 1] + UNIT;
      const sub = d[i - 1][j - 1] + substitutionPenalty(expected[i - 1], actual[j - 1]);
      d[i][j] = Math.min(del, ins, sub);
    }
  }

  const matches = Array(n).fill(null);
  const ops = [];
  let i = n;
  let j = m;
  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + substitutionPenalty(expected[i - 1], actual[j - 1])) {
      const exp = expected[i - 1];
      const act = actual[j - 1];
      matches[i - 1] = act;
      if (exp === act) {
        ops.push({ type: "match", expected: exp, actual: act, expectedIndex: i - 1, actualIndex: j - 1 });
      } else {
        substitutions++;
        ops.push({ type: "substitute", expected: exp, actual: act, expectedIndex: i - 1, actualIndex: j - 1 });
      }
      i--;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + UNIT) {
      deletions++;
      ops.push({ type: "delete", expected: expected[i - 1], actual: null, expectedIndex: i - 1, actualIndex: null });
      i--;
    } else {
      insertions++;
      ops.push({ type: "insert", expected: null, actual: actual[j - 1], expectedIndex: null, actualIndex: j - 1 });
      j--;
    }
  }

  ops.reverse();
  const distance = substitutions + deletions + insertions;
  const agreement = Math.max(0, Math.round(100 * (1 - distance / Math.max(1, n))));

  return {
    matches,
    ops,
    substitutions,
    deletions,
    insertions,
    distance,
    agreement
  };
}

function parsePhones(raw) {
  if (typeof raw !== "string") return null;
  const phones = raw.trim().split(/\s+/).filter(Boolean).map(p => p.replace(/[012]$/, ""));
  if (!phones.length || phones.some(p => !PHONES.has(p))) return null;
  return phones;
}

function lookupWordVariants(word, dictionary, supplement = SUPPLEMENTAL_LEXICON) {
  const variants = [];
  const seen = new Set();

  const pushRaw = raw => {
    const phones = parsePhones(raw);
    if (!phones) return;
    const key = phones.join(" ");
    if (!seen.has(key)) {
      seen.add(key);
      variants.push(phones);
    }
  };

  if (dictionary && Object.hasOwn(dictionary, word)) {
    pushRaw(dictionary[word]);
    for (let k = 2; k <= 8; k++) {
      const altKey = `${word}(${k})`;
      if (!Object.hasOwn(dictionary, altKey)) break;
      pushRaw(dictionary[altKey]);
    }
  }

  if (!variants.length && supplement && Object.hasOwn(supplement, word)) {
    const list = Array.isArray(supplement[word]) ? supplement[word] : [supplement[word]];
    for (const raw of list) pushRaw(raw);
  }

  // Regular possessive fallback (e.g., textbook's -> textbook + S/Z/IH Z) when base word exists.
  if (!variants.length && word.endsWith("'s") && word.length > 2) {
    const base = word.slice(0, -2);
    const baseVariants = lookupWordVariants(base, dictionary, supplement);
    for (const phones of baseVariants) {
      const last = phones[phones.length - 1];
      let suffix;
      if (SIBILANTS.has(last)) suffix = ["IH", "Z"];
      else if (VOICELESS_OBSTRUENTS.has(last)) suffix = ["S"];
      else suffix = ["Z"];
      const combined = [...phones, ...suffix];
      const key = combined.join(" ");
      if (!seen.has(key)) {
        seen.add(key);
        variants.push(combined);
      }
    }
  }

  return variants;
}

export function reference(text, dictionary, supplement = SUPPLEMENTAL_LEXICON) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("評価できる英文がありません。");
  }
  if (/[0-9]/.test(text)) {
    throw new Error("数字を含む英文は現在未対応です。");
  }

  const normalized = text.toLowerCase().replace(/[’‘`]/g, "'");
  const rawTokens = normalized.match(/[a-z]+(?:[-'][a-z]+)*/g) || [];
  if (!rawTokens.length) {
    throw new Error("評価できる英文がありません。");
  }

  const words = [];
  for (const token of rawTokens) {
    const direct = lookupWordVariants(token, dictionary, supplement);
    if (direct.length) {
      words.push({ word: token, phones: direct[0], variants: direct });
      continue;
    }
    if (token.includes("-")) {
      const parts = token.split("-").filter(Boolean);
      const resolvedParts = parts.map(part => ({
        word: part,
        variants: lookupWordVariants(part, dictionary, supplement)
      }));
      if (resolvedParts.length && resolvedParts.every(p => p.variants.length > 0)) {
        for (const p of resolvedParts) {
          words.push({ word: p.word, phones: p.variants[0], variants: p.variants });
        }
        continue;
      }
    }
    throw new Error("発音辞書にない単語が含まれています: " + token);
  }

  return words;
}

// Exact globally optimal dynamic programming over CMUdict pronunciation variants.
// Selects the variant per word that minimizes global edit distance against actual.
export function alignWords(words, actual) {
  const W = words.length;
  const M = actual.length;
  const UNIT = 1024;
  const INF = 0x3fffffff;

  const dp = Array.from({ length: W + 1 }, () => new Int32Array(M + 1).fill(INF));
  const backPrevJ = Array.from({ length: W + 1 }, () => new Int32Array(M + 1).fill(-1));
  const backVariant = Array.from({ length: W + 1 }, () => new Int32Array(M + 1).fill(0));

  for (let j = 0; j <= M; j++) {
    dp[0][j] = j * UNIT;
  }

  for (let w = 0; w < W; w++) {
    const variants = words[w].variants?.length ? words[w].variants : [words[w].phones];
    for (let vIdx = 0; vIdx < variants.length; vIdx++) {
      const phones = variants[vIdx];
      const L = phones.length;
      let prevCost = new Int32Array(M + 1);
      let prevStart = new Int32Array(M + 1);
      for (let j = 0; j <= M; j++) {
        prevCost[j] = dp[w][j];
        prevStart[j] = j;
      }

      for (let i = 1; i <= L; i++) {
        const curCost = new Int32Array(M + 1).fill(INF);
        const curStart = new Int32Array(M + 1).fill(-1);
        curCost[0] = prevCost[0] + UNIT;
        curStart[0] = prevStart[0];
        const targetPhone = phones[i - 1];

        for (let j = 1; j <= M; j++) {
          let best = prevCost[j - 1] + substitutionPenalty(targetPhone, actual[j - 1]);
          let start = prevStart[j - 1];

          const del = prevCost[j] + UNIT;
          if (del < best) {
            best = del;
            start = prevStart[j];
          }

          const ins = curCost[j - 1] + UNIT;
          if (ins < best) {
            best = ins;
            start = curStart[j - 1];
          }

          curCost[j] = best;
          curStart[j] = start;
        }
        prevCost = curCost;
        prevStart = curStart;
      }

      for (let j = 0; j <= M; j++) {
        if (prevCost[j] < dp[w + 1][j]) {
          dp[w + 1][j] = prevCost[j];
          backPrevJ[w + 1][j] = prevStart[j];
          backVariant[w + 1][j] = vIdx;
        }
      }
    }
  }

  // Allow trailing insertions at the end of the utterance.
  let bestEndJ = M;
  let bestTotal = dp[W][M];
  for (let j = 0; j < M; j++) {
    const candidate = dp[W][j] + (M - j) * UNIT;
    if (candidate < bestTotal) {
      bestTotal = candidate;
      bestEndJ = j;
    }
  }

  const slices = new Array(W);
  let cursor = bestEndJ;
  for (let w = W - 1; w >= 0; w--) {
    const startJ = backPrevJ[w + 1][cursor];
    const vIdx = backVariant[w + 1][cursor];
    const variants = words[w].variants?.length ? words[w].variants : [words[w].phones];
    slices[w] = {
      word: words[w].word,
      phones: variants[vIdx],
      variantIndex: vIdx,
      variantCount: variants.length,
      startJ,
      endJ: cursor
    };
    cursor = startJ;
  }

  const leadingInsertions = actual.slice(0, cursor);
  const trailingInsertions = actual.slice(bestEndJ);

  let totalExpected = 0;
  let totalSubstitutions = 0;
  let totalDeletions = 0;
  let totalInsertions = leadingInsertions.length + trailingInsertions.length;

  const details = slices.map((slice, idx) => {
    const observedSlice = actual.slice(slice.startJ, slice.endJ);
    const wordAlign = align(slice.phones, observedSlice);
    totalExpected += slice.phones.length;
    totalSubstitutions += wordAlign.substitutions;
    totalDeletions += wordAlign.deletions;
    totalInsertions += wordAlign.insertions;

    const extras = wordAlign.ops.filter(op => op.type === "insert").map(op => op.actual);
    if (idx === 0 && leadingInsertions.length) {
      extras.unshift(...leadingInsertions);
    }
    if (idx === slices.length - 1 && trailingInsertions.length) {
      extras.push(...trailingInsertions);
    }

    return {
      word: slice.word,
      phones: slice.phones,
      observed: wordAlign.matches,
      ops: wordAlign.ops,
      insertions: extras,
      substitutions: wordAlign.substitutions,
      deletions: wordAlign.deletions,
      insertionCount: extras.length,
      matched: wordAlign.substitutions === 0 && wordAlign.deletions === 0 && extras.length === 0,
      variantIndex: slice.variantIndex,
      variantCount: slice.variantCount
    };
  });

  const distance = totalSubstitutions + totalDeletions + totalInsertions;
  const agreement = Math.max(0, Math.round(100 * (1 - distance / Math.max(1, totalExpected))));

  return {
    details,
    expectedCount: totalExpected,
    observedCount: actual.length,
    substitutions: totalSubstitutions,
    deletions: totalDeletions,
    insertions: totalInsertions,
    distance,
    agreement,
    tips: collectContrastTips(details)
  };
}

export function collectContrastTips(details) {
  const observedPairs = new Set();
  for (const word of details) {
    for (const op of word.ops || []) {
      if (op.type === "substitute") {
        observedPairs.add(`${op.expected}:${op.actual}`);
        observedPairs.add(`${op.actual}:${op.expected}`);
      }
    }
  }
  return CONTRAST_TIPS.filter(({ pair: [a, b] }) => observedPairs.has(`${a}:${b}`));
}

// Trim excessive leading/trailing silence while preserving a 200ms margin
// (and padding up to 160ms if speech starts/ends right at the boundary, preventing
// HuBERT CNN receptive-field edge clipping on isolated words).
export function trimSilence(samples, sampleRate = 16000) {
  const frameSize = Math.round(sampleRate * 0.02); // 20ms
  const marginSamples = Math.round(sampleRate * 0.2); // 200ms safety margin
  const minEdgePad = Math.round(sampleRate * 0.16); // 160ms minimum edge margin

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }

  const threshold = Math.max(0.008, peak * 0.06);
  let firstActive = -1;
  let lastActive = -1;

  for (let start = 0; start < samples.length; start += frameSize) {
    const end = Math.min(samples.length, start + frameSize);
    let sq = 0;
    for (let i = start; i < end; i++) sq += samples[i] * samples[i];
    const rms = Math.sqrt(sq / (end - start));
    if (rms >= threshold) {
      if (firstActive === -1) firstActive = start;
      lastActive = end;
    }
  }

  if (firstActive === -1) {
    return { samples, trimmedLeadMs: 0, trimmedTailMs: 0, paddedMs: 0 };
  }

  const keepStart = Math.max(0, firstActive - marginSamples);
  const keepEnd = Math.min(samples.length, lastActive + marginSamples);
  const leadPad = firstActive < minEdgePad ? minEdgePad - firstActive : 0;
  const tailPad = (samples.length - lastActive) < minEdgePad ? minEdgePad - (samples.length - lastActive) : 0;

  // Avoid unnecessary copy if little silence would be removed and no edge padding is needed.
  const removed = keepStart + (samples.length - keepEnd);
  if (removed < sampleRate * 0.25 && leadPad === 0 && tailPad === 0) {
    return { samples, trimmedLeadMs: 0, trimmedTailMs: 0, paddedMs: 0 };
  }

  const sliceLen = keepEnd - keepStart;
  const totalLen = Math.min(480000, leadPad + sliceLen + tailPad);
  const out = new Float32Array(totalLen);
  const copyLen = Math.min(sliceLen, totalLen - leadPad);
  out.set(samples.subarray(keepStart, keepStart + copyLen), leadPad);

  return {
    samples: out,
    trimmedLeadMs: Math.round((keepStart / sampleRate) * 1000),
    trimmedTailMs: Math.round(((samples.length - keepEnd) / sampleRate) * 1000),
    paddedMs: Math.round(((leadPad + tailPad) / sampleRate) * 1000)
  };
}

export function prepareAudio(samples, { trim = true } = {}) {
  if (!(samples instanceof Float32Array) && !ArrayBuffer.isView(samples) && !Array.isArray(samples)) {
    throw new Error("音声データが不正です。");
  }
  const raw = samples instanceof Float32Array ? samples : Float32Array.from(samples);
  if (raw.length < 4800 || raw.length > 480000) {
    throw new Error("0.3〜30秒の音声を録音してください。");
  }

  let peak = 0;
  let clipped = 0;
  let maxWindowRms = 0;
  const windowSize = 3200; // 200ms

  for (let i = 0; i < raw.length; i++) {
    const x = raw[i];
    if (!Number.isFinite(x)) throw new Error("音声データが不正です。");
    const a = Math.abs(x);
    if (a > peak) peak = a;
    if (a >= 0.99) clipped++;
  }

  for (let start = 0; start < raw.length; start += windowSize) {
    const end = Math.min(raw.length, start + windowSize);
    let sq = 0;
    for (let i = start; i < end; i++) sq += raw[i] * raw[i];
    const rms = Math.sqrt(sq / (end - start));
    if (rms > maxWindowRms) maxWindowRms = rms;
  }

  if (maxWindowRms < 0.003 || peak < 0.01) {
    throw new Error("音声が小さすぎます。マイクの位置や入力音量を確認してください。");
  }
  const clippedRatio = clipped / raw.length;
  if (clippedRatio > 0.05) {
    throw new Error("音割れしています。マイクから少し離れて録音してください。");
  }

  const trimmed = trim ? trimSilence(raw, 16000) : { samples: raw, trimmedLeadMs: 0, trimmedTailMs: 0, paddedMs: 0 };
  const target = trimmed.samples.length >= 4800 ? trimmed.samples : raw;

  let sum = 0;
  let sq = 0;
  for (let i = 0; i < target.length; i++) {
    const x = target[i];
    sum += x;
    sq += x * x;
  }
  const mean = sum / target.length;
  const variance = Math.max(0, sq / target.length - mean * mean);
  const denom = Math.sqrt(variance + 1e-7);

  const normalized = new Float32Array(target.length);
  for (let i = 0; i < target.length; i++) {
    normalized[i] = (target[i] - mean) / denom;
  }

  return {
    samples: normalized,
    originalDuration: raw.length / 16000,
    analyzedDuration: normalized.length / 16000,
    peak,
    rms: Math.sqrt(variance),
    clippedRatio,
    trimmedLeadMs: trimmed.trimmedLeadMs,
    trimmedTailMs: trimmed.trimmedTailMs,
    paddedMs: trimmed.paddedMs
  };
}

export function prepare(samples) {
  return prepareAudio(samples).samples;
}

export function buildAssessment({ words, tokens, audioMeta, engineMeta, timings }) {
  const actual = tokens.map(t => t.phone);
  const aligned = alignWords(words, actual);
  return {
    schemaVersion: 1,
    engine: engineMeta,
    agreement: aligned.agreement,
    distance: aligned.distance,
    substitutions: aligned.substitutions,
    deletions: aligned.deletions,
    insertions: aligned.insertions,
    expectedCount: aligned.expectedCount,
    observedCount: aligned.observedCount,
    details: aligned.details,
    tips: aligned.tips,
    actual,
    frames: tokens,
    duration: audioMeta.originalDuration,
    analyzedDuration: audioMeta.analyzedDuration,
    audio: audioMeta,
    timings
  };
}
