# 発音評価研究基盤 v0.1（実験）
既存のHuBERT int8 ONNXの出力 logits を追加コピーし、既存認識結果の辞書候補をCTC Viterbiで対応付ける。CTCの単一音素＋blankに縮約される経路の前向き確率和を固定区間で計算し、39音素のうち最強の別候補と全blankの仮説との対数尤度差を得る。GOPに着想を得た区間ベースの代理特徴量で、2024年のalignment-free CTC-GOPの再実装ではない。マージンが負であっても誤発音を断定できない。強制アラインメントの成立は実際の発話の証明ではなく、選択された辞書候補にも依存する。座標は前処理後のモデルフレームであって元音声の厳密な時間ではない。

YIN（CMNDF・閾値付き）で元録音の音高を推定し、有声候補の中央値を基準に半音差を計算。20msのRMS閾値で200ms以上の内部低エネルギー区間を計測する。VADモデルや流暢さの評価ではない。音高は40ms刻みの60ms窓、低エネルギー・非周期フレームは欠測。ノイズ・無声子音・音高範囲等の限界がある。録音・特徴量は端末のメモリ内のみ。UIの発音評価点には使用しない。既存処理は追加特徴量の失敗時にも維持。

## 検証順序
1. 合成logitsの正規化・反復音素・不可能な対応・代替音素・全blank、合成正弦波/無音で単体検証。実音声性能は未検証。
2. 許諾済みのSpeechOcean762等のラベル付きデータを公開リポジトリ外で処理。話者独立のtrain/validation/test、欠測率と収録条件を記録し、音素・単語・文章の各粒度でPearson/Spearman/MAEを算出。誤発音検出はPR-AUC・precision/recallを報告。既存一致度を比較基準にする。
3. 日本語母語話者の独立評価データで汎化・校正を検証。YINは信頼できるF0参照と比較、強制対応は時間ラベルと比較。発音品質の推定値の校正完了までユーザー向け採点を出さない。
4. 軽量回帰/木モデルから始め、特徴量が整った後GOPT型モデルを比較。Kokoro比較はシャドーイング補助として別途検証。実機速度とメモリも計測する。

参考: https://www.isca-archive.org/interspeech_2024/cao24b_interspeech.html ; https://pubmed.ncbi.nlm.nih.gov/12002874/ ; https://aclanthology.org/2026.bea-1.3/

## v0.2: Local SpeechOcean762 utterance benchmark

Corpus: https://www.openslr.org/101/ (Zhang et al., Interspeech 2021), original train/test metadata and scores.json. Keep all audio, scores, extracted features, and results outside this repository. The initial comparison uses sentence-level scores (stored 0–10, including completeness); confirm the corpus revision before running. No use of reference phones derived from human ratings. The official test partition is not used for model selection. Speaker-hash 20% validation split within official training. Compare mean, uncalibrated agreement, ridge baseline, ridge+GOP, ridge+all, fixed histogram gradient boosting. Training-only imputation/scaling; same eligible cohort across models, report missingness and coverage; all labels and raw features stay local. Test correlations undefined for constant predictions. No optimization on test. Report native CPU inference as distinct from browser WASM and check parity before exporting a learned model. This is not a GOPT reproduction.

Set up a directory OUT outside both corpus and repo, and download the exact pinned model and dictionary listed in assets/pronunciation-worker.mjs into a separate local assets directory. Verify their licenses and hashes. Install onnxruntime-node@1.22.0 inside OUT (npm install --prefix "$OUT" onnxruntime-node@1.22.0). Python: numpy==2.2.6 scipy==1.15.3 scikit-learn==1.6.1 in a private environment. Use a local PCM16 mono 16kHz corpus with original relative wav.scp paths, no shell commands. Extractor fails closed for missing labels, mismatched text, invalid split, and records audio-level abstentions. First run a train-only smoke test:

```sh
node scripts/extract-pronunciation-benchmark.mjs "$CORPUS" "$MODEL" "$DICT" "$OUT" train 50
python scripts/evaluate-pronunciation-benchmark.py --train "$OUT/train-50.jsonl" --output "$OUT/pilot.json"
````

For a representative validation, use train 0 (all 2,500), choose the model on validation only. Freeze the protocol before extracting test 0. For final evaluation, add --final-test "$OUT/test-0.jsonl" and choose a new --output path. Outputs are exclusive-create; remove incomplete files manually only after inspecting them, or use a new private output folder. Full runs are compute-intensive. The extractor and experiment were added but actual corpus ingestion and training have not been run. Word/phone label mapping, speaker-bootstrap intervals, cross-L1 generalization and browser parity remain future work.
