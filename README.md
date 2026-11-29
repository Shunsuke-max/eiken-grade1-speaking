# English Expressions

日常会話・共同作業・研究の説明・議論に使える英語表現を蓄積する学習サイトです。

## Collections

- 実践会話: 108表現、168の対話例、10カテゴリー。相づち、質問、聞き返し、提案、研究説明、感情、句動詞など。類似表現の比較グループ8件。
- 英検1級・議論: 既存の300表現、900例文、30カテゴリー。元の番号・日本語訳・優先表現・補足を維持。

## Architecture

```
data/
  conversation.json  # 実践会話の正本
  eiken.json         # 英検・議論の正本
assets/
  app.js             # 表示・検索・応答練習
  styles.css         # UI
index.html           # ページの骨格
scripts/
  validate-data.mjs  # 構造と件数の検証
```

データとUIは同一リポジトリ内で独立して管理する。JSONはAPIやビルドなしで取得でき、別のWebアプリ等にも再利用できる。データ追加は原則としてdataのみ変更する。個人の自己評価はブラウザのlocalStorageに保存され、GitHubには送信しない。

### Data contract v1

各コレクションは schemaVersion、collection、categories、records を持つ。
categories は id と label。records は id、category、phrase、meaning、examples を必須とする。
examples の en と ja は必須、question（相手の発言）、highlights（強調箇所）は任意。
usage（使い方）、register（casual / neutral / polite）、priority（優先表現）、practice（cue / partner / answer）を任意で保持する。
conversation.json の comparisonGroups は id、label、intent、members（expressionId と distinction）を持つ。メンバーは既存表現のIDを参照する。比較データは現在のUIでは専用表示していない。
IDは削除後も再利用しない。練習記録のキーは collection:id。英文は実際の場面に合わせた自然な応答を優先し、訳語の機械的な対応にこだわらない。

## Run

```sh
python3 -m http.server 8000
# http://localhost:8000
node scripts/validate-data.mjs
node --check assets/app.js
```

JSONをfetchするため、index.htmlの直接ダブルクリックでは動作しない場合がある。GitHub Pagesでは通常どおり利用可能。

## Content note

学習用の作例であり、英検の公式教材・模範解答ではない。既存Excel版は英検1級コレクションの旧来の独立教材として保持し、新規会話データは未反映。会話の応答例は唯一の正解ではない。

## 英語音声（Web Speech API）

表現・例文・対話全体の「聴く」ボタンから、ブラウザのSpeech Synthesisで英文を読み上げる。応答練習では相手の発言だけを先に聞き、応答例は表示後に再生できる。音声と速度の設定はブラウザ内に保存する。音声を変更したり別の問題に進んだりすると再生を停止する。対話全体は同一音声で続けて読む。

APIキー・追加のサーバー・音声ファイルは不要。端末にある英語音声を優先し、利用できる音声・品質・通信要否はブラウザ/OSに依存する。リモート音声はブラウザ/OSの音声サービスへテキストを送信する場合がある。非対応時もテキスト学習は利用できる。マイクや音声認識は使用しない。

ブラウザテストは音声合成APIのモックで入力テキスト・言語・速度・停止・回答非表示・非対応時を検証する。実際の音質・端末での発声は手動確認が必要。

## Kokoro AI音声（試験版）

音声設定で「Kokoro AI音声」を選択し、「試聴する」または任意の例文の再生ボタンを押す。最初は標準音声で起動し、AIを選んで再生するまでモデル取得も推論も行わない。AI優先モードでは生成失敗時に標準音声に切り替える。AI専用モードはエラーを表示する。再生制限時はもう一度再生する。

- 実行: kokoro-js 1.2.1 (Apache-2.0), ONNX Community Kokoro-82M v1.0, q8/WASM。互換性を優先した初期設定。WebGPUは今後の比較対象。
- 英語音声: af_heart, am_michael, bf_emma, bm_fable。AとBを個別に指定し、対話では0.5秒の間を挿入する。
- 推論: Web Worker内。モデルとライブラリは初回にHugging Face/jsDelivr等から取得する。外部の推論APIを呼ばない。取得に通信が必要で、利用可能なブラウザキャッシュは端末に依存する。ライブラリのバージョンは固定、モデルのリポジトリrevisionは上流APIの制約により未固定。
- 音声: 16-bit mono WAV。音声は生成速度1で保存、再生速度をブラウザ側で変更。キャッシュキーはモデル設定・本文・話者・音声形式の組み合わせ。メモリ最大12件/16MiB、IndexedDB最大120件/48MiB。古い生成順に削除。キャッシュの手動削除は生成音声のみ、モデル本体はブラウザのサイトデータ管理から削除。保存失敗時はキャッシュなしでも再生を続ける。
- 停止/画面遷移: 生成中ならWorkerを終了し、生成結果は破棄。待機中のモデルは再利用。生成完了後は通常の音声再生停止。5分以内に完了しない生成はエラー扱い。
- 試聴: 同一試聴文で4音声を切り替え、各例文の発音・強勢・自然さを比較する。新規生成時は推論経過時間（モデル初期ロードを除く）と音声長を表示。キャッシュ再生と区別する。実測性能、発音品質、スマートフォンのメモリ利用量は別途実機確認する。

出典: https://github.com/hexgrad/kokoro/tree/main/kokoro.js / https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX / https://www.npmjs.com/package/kokoro-js/v/1.2.1
CIではネットワーク・実モデルに依存しないWorker/Audioモックを使用する。これは本物のKokoro発声・速度の検証ではない。初回取得のCORS、端末ごとの実行可否、音声品質は実機で確認する。
