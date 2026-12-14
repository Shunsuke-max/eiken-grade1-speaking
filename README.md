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

## 英語音声（Kokoroに統合）

表現・例文・対話・応答練習・類似表現比較・発音練習のお手本はすべてKokoroで再生します。ブラウザ標準のSpeech Synthesisと自動フォールバックは廃止しました。発音練習の利用者自身の録音再生・HuBERT分析は変更しません。

初期話者はB/例文=af_heart、A/相手=am_michael。話者と速度はブラウザに保存されます。再生ボタンを押すまでモデルを取得しません。共有音声を優先し、未生成の場合のみ端末内推論を実行します。Kokoro非対応時・取得失敗時は明示的なエラーを表示し、テキスト学習を継続できます。録音音声を外部に送信しません。実機の音質・速度は別途検証が必要です。

- 実行: kokoro-js 1.2.1 (Apache-2.0), ONNX Community Kokoro-82M v1.0, q8/WASM。互換性を優先した初期設定。WebGPUは今後の比較対象。
- 英語音声: af_heart, am_michael, bf_emma, bm_fable。AとBを個別に指定し、対話では0.5秒の間を挿入する。
- 推論: Web Worker内。モデルとライブラリは初回にHugging Face/jsDelivr等から取得する。外部の推論APIを呼ばない。取得に通信が必要で、利用可能なブラウザキャッシュは端末に依存する。ライブラリのバージョンは固定、モデルのリポジトリrevisionは上流APIの制約により未固定。
- 音声: 16-bit mono WAV。音声は生成速度1で保存、再生速度をブラウザ側で変更。キャッシュキーはモデル設定・本文・話者・音声形式の組み合わせ。メモリ最大12件/16MiB、IndexedDB最大120件/48MiB。古い生成順に削除。キャッシュの手動削除は生成音声のみ、モデル本体はブラウザのサイトデータ管理から削除。保存失敗時はキャッシュなしでも再生を続ける。
- 停止/画面遷移: 生成中ならWorkerを終了し、生成結果は破棄。待機中のモデルは再利用。生成完了後は通常の音声再生停止。5分以内に完了しない生成はエラー扱い。
- 試聴: 同一試聴文で4音声を切り替え、各例文の発音・強勢・自然さを比較する。新規生成時は推論経過時間（モデル初期ロードを除く）と音声長を表示。キャッシュ再生と区別する。実測性能、発音品質、スマートフォンのメモリ利用量は別途実機確認する。

出典: https://github.com/hexgrad/kokoro/tree/main/kokoro.js / https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX / https://www.npmjs.com/package/kokoro-js/v/1.2.1
CIではネットワーク・実モデルに依存しないWorker/Audioモックを使用する。これは本物のKokoro発声・速度の検証ではない。初回取得のCORS、端末ごとの実行可否、音声品質は実機で確認する。

## 共有音声キャッシュ（GitHub Pages）

Kokoro音声では、メモリ → IndexedDB → 同一オリジンの shared-audio/manifest.json と MP3 → 未生成時のブラウザ内推論、の順に利用する。共有ファイルのサイズとSHA-256を検証し、不一致、404、通信失敗、マニフェスト不一致時には従来の生成経路を使う。共有ヒット時はモデル取得も推論も不要。ダウンロード済みMP3も個別キャッシュに保存する。再生速度変更では別ファイルを生成しない。Kokoroを唯一の合成音声として使用する。

生成対象は公開済み data/conversation.json と data/eiken.json の英文のみ。既定話者（B/例文/表現=af_heart、A=am_michael）を対象に、例文・フレーズ・質問・対話全体のキーを重複排除する。その他の話者はオンデマンド生成。既存のKokoro Worker (kokoro-js 1.2.1, q8/WASM) を使い、24kHz mono 64kbps MP3に変換し、無音チェック・MP3デコード・ハッシュ検証を実施する。上流モデルのrevisionは未固定で、同一ハッシュキーは生成設定とテキストを表す（バイナリの同一性は別途SHA-256で検証）。

### 生成・公開手順

- PRの Shared audio pilot は公開英文3件の実生成を試し、成果物を7日間保存する（公開はしない）。
- mainの対象変更時、または Generate shared audio release の手動実行時に、不足分を生成する。limit=0 は全不足分、正の値は上限件数。全件初回生成は長時間を要する場合がある。最大300MiBの共有音声予算を設ける。
- GitHub Actionsは音声ファイルとマニフェストを成果物として保存し、audio-cache/ から始まるレビュー用ブランチを作成する。mainを直接書き換えない。PRの自動作成がリポジトリ設定で制限される場合は実行サマリーの比較URLから手動作成する。生成されたブランチの英文対応、ファイル差分、試聴、権利を確認した上で人間がマージする。GitHub Pagesの配信後に共有再生を確認する。
- マニフェストが空の場合、共有音声はまだ存在しない。モデルや学習データの私的なアップロード、利用者の音声の送信、サーバー契約は不要。GitHub PagesとActionsの利用制限は遵守する。

ローカル検証: Node 22、ffmpeg、Playwright Chromiumを準備し、別ターミナルで python3 -m http.server 8765 --bind 127.0.0.1 を起動して node scripts/generate-shared-audio.mjs 3 を実行する。生成結果は shared-audio/ に出力される。生成済みの正常なファイルは再生成しない。レビュー後に公開すること。ブラウザの共有キャッシュテストでは音声再生APIをモックし、実MP3生成は別のpilotで確認する。

### 並列・チェックポイント方式（v2）

8個の独立した標準ランナーで、公開英文から得た重複排除済みキーの順序を8分割する。各シャードの制限時間は150分。失敗しても他シャードを中止しない。計画IDは音声設定・順序付きキー・Workerコードハッシュから作る。

- 各シャードの checkpoint ref は audio-checkpoint/<plan-id>/<shard>。50件ごとに内容ハッシュを記録した音声ファイルとmanifestをコミット・pushする。通常終了時・捕捉可能な例外時も保存する。強制終了時は最後の成功したpush以降の未保存分（通常最大50件程度）を再生成する。ネットワーク障害中のpushは保証しない。
- 同じ計画IDで再実行すると、公開済み音声とチェックポイントを検証し、不足したキーだけ生成する。計画IDが変わると旧未公開チェックポイントは自動移行しない。公開済みの一致するキーは再利用できる。ブランチの削除は公開後に手動で判断する。
- 手動実行の limit は **シャードごとの新規生成上限** に変更（0=全不足分、10=各シャード最大10件、全体最大80件）。同じ計画の再実行は追加分を生成する。
- 全シャード成功後、統合ジョブが8つのリモートチェックポイントを取得し、担当範囲・ハッシュ・容量を照合する。limit=0のときは欠損があれば公開候補を作らない。limit>0は部分公開候補を許す。main直接更新なし。
- 生成済み音声は公開コーパスの派生物のみ。チェックポイントブランチは公開リポジトリ上に存在するが、Pages配信対象のmainには含まれない。個人データを入れない。
- Actionsの同時実行数は最大8を要求するが、サービスのキューや割当で制約される。理論速度を保証しない。実際の8並列フル生成は公開後に実測する。進捗は各ジョブログの DURABLE_CHECKPOINT と統合ログ ASSEMBLED_AUDIO で確認する。公開候補PRの自動作成権限がない場合は比較URLから手動作成する。
- CIはローカルbare Git remoteを使い、実MP3を2件生成・push、作業領域を破棄、リモートから再取得、追加1件のみ生成し、先の2件のハッシュ・メタデータが変化しないことを検証する。GitHubリモート書き込み権限と8並列全件運用は別途確認する。


## 発音練習（試験版）

表現・例文・公開後の応答例の「発音練習」から、Kokoroでお手本を聴き、最大29秒の録音・再生・ブラウザ内音素分析を行えます。マイク権限が必要です。録音音声は端末内で処理し、外部サーバーへ送信しません。録音や分析結果は永続化しません。

- **音声前処理**: 16kHz モノラルへ変換し、無音に近い録音や音割れ（クリッピング）を検査します。前後の長い無音は 200ms の余白を残してトリミングし、境界の発話欠けを防ぐため最小 160ms の余白を確保したうえで平均 0・分散 1 へ正規化します。
- **音素認識モデル**: HuBERT 音素 CTC ONNX（`ron-jo/hubert-base-phoneme-en-onnx` の固定コミット `f3bb2cd6e990ec859a9a2f7bb5e29d083893dd41` / `hubert_phoneme_emb.onnx`、Apache-2.0、約 116 MiB、SHA-256 `de142bc9db527a97ec61d2e8b42722acb78d20c28ee046d2a3e0d95cfbb49f74`）を ONNX Runtime Web 1.22.0 の WASM（単一スレッド、GitHub Pages 互換）で Web Worker 内推論します。出力テンソルは `logits`（43 トークン: 39 ARPAbet + `[UNK]` / `[PAD]`(CTC blank=40) / `<s>` / `</s>`）のみを取得します。
- **辞書とアライメント**: CMU Pronouncing Dictionary 3.0.0（ISC、SHA-256 検証済み）の複数発音バリエーションと、本サイト固有語の補足辞書・所有格規則を用いて参照音素を生成し、動的計画法により単語ごとの最適な発音バリエーションを選択して置換・脱落（未検出）・挿入（余分）を比較します。数字を含む英文や辞書外単語は分析不可として明示します。
- **キャッシュとリソース解放**: 初回の明示的な分析時にモデルと辞書を取得し、SHA-256 検証後に Cache Storage（`expression-pronunciation-v2`）へ保存します。2 回目以降はキャッシュまたはメモリ常駐 Worker を再利用します。ダイアログを閉じる・タブを離れる・ページ遷移する際はマイクと実行中処理を直ちに解放し、一定時間未操作の Worker も自動解放します。モーダル下部からモデルキャッシュを手動削除できます。
- **限界と位置づけ**: 一致度は CTC 音素列の編集距離に基づく参考値であり、GOP、Forced Alignment、人間校正済みの発音採点、流暢さ・イントネーション評価ではありません。方言・連結・弱化・マイク環境・認識誤りでも差が出ます。外部の有料 API や専用サーバーは不要です。

テスト: `node scripts/test-pronunciation.mjs`、`npx playwright test lab/demo.spec.mjs tests_web/speech.spec.mjs tests_web/pronunciation.spec.mjs --workers=1`。
モデル: https://huggingface.co/ron-jo/hubert-base-phoneme-en-onnx
辞書: https://github.com/words/cmu-pronouncing-dictionary


## Daily practice（学習体験 v1）

選択中のコレクションの復習期限・復習予定・未学習の件数を表示。検索条件に依存しないセッションで期限順の復習と最大5件の新規表現を練習します。自己評価は4段階で、もう一度=10分、難しかった=最低1日（前回間隔×1.2）、言えた=最低1日（×2）、余裕で言えた=最低4日（×2.8）。最大90日。FSRSではなく未較正のルールベース方式で、表示は自己評価による復習予定であり客観的習得度ではありません。旧自己評価を期限到来の記録として移行し、過去の日付・回数は推定しません。新しい記録は expression-learning-v1 に保存し、旧キーも維持。ブラウザ間同期・履歴分析・音声保存は未対応です。既存比較グループを表示し、各表現のニュアンス・音声・練習にアクセスできます。

検証: `node scripts/test-learning.mjs`、`node --check assets/app.js`。音声・モバイルは既存ブラウザテストと実機確認が必要です。

学習画面では操作に必要な短い文言を優先し、音声設定は初期状態で折りたたむ。音声の再生経路・RTFは再生状態の data-source 属性で確認可能。初回通信量、録音の端末内処理、音素一致度の限界は利用者向けに保持する。

UX: 学習ホームを検索より先に表示し、表現一覧の検索は一覧の直前に配置。応答例の確認、自己評価、次へを順に提示し、セッション終了時に開始操作へフォーカスを戻す。出題の日本語は選ばれた例文に対応させる。検索ゼロ件時は条件をリセットできる。モバイルでは検索を固定せず、ボタンを44px以上にする。


## Speaking Lab（専門スピーチ）

[公開ページ](https://shunsuke-max.github.io/eiken-grade1-speaking/speaking.html)はこの変更をmainへマージしてから利用できます。

- Authentic English: 実在の研究者の公式音声・トランスクリプトへのリンクと、独自に執筆した練習原稿。逐語録・音声のダウンロードや転載はしない。区間の終点は手動停止。
- Scientific English: 機械学習・AI創薬・世界モデルのオリジナルスピーチ。
- `data/speaking.json` が教材の正本（schemaVersion 1、categories、lessons）。各lessonは固定ID、collection、category、title、subtitle、script（段落）、ja（日本語要点）、keywords、cloze（原稿内の完全一致部分）、expressions（en/ja/example）、questions。Authenticのみsource（speaker/title/date/videoId/transcript/start/end、秒単位）。
- 全文・穴埋め・キーワード・完全暗唱、Kokoroによる合成音声、自己評価と既存の復習スケジューラを利用する。復習記録は別キーでlocalStorageに保存。録音は最大180秒を目安とし、ブラウザ内で再生・ダウンロード・破棄できる。端末やブラウザによって録音形式が異なる。別タブに切り替えた場合は録音を停止する。ブラウザが停止状態になった場合はタイマーが遅延し得る。マイク音声はアップロード・自動保存しない。発音・流暢さの自動採点や録音からのWPM推定は未実装。
- 公開教材は独自作例であり、原典の話者の発言・見解そのものではない。既存の非公開原文収集・Goldレビュー工程とは独立し、既存コレクションは変更しない。

検証: `node scripts/test-speaking.mjs`（既存のtest-learningからも実行）。既存Playwrightのlearning.spec.mjsに画面・録音拒否・ローカル録音ライフサイクル（モック）のテストを追加。実マイク・長文Kokoroは別途端末確認が必要。
