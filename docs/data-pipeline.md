# 英語表現データパイプライン — v0.2

## 目的

Google Sheetsに収集した英語表現を、元データを失わず、再現可能な方法で検査する。公開サイトに自動反映しない。承認済みの公開候補をローカルに生成する。公開リポジトリに含むのはコード、文書、合成テストのみ。

## 1. 準備

Python 3.12.10（CIと同じ環境を推奨）。基本処理は標準ライブラリのみで動く。

```bash
python -m unittest discover -s tests -v
python -m pipeline --help
```

作業ディレクトリはリポジトリ外に置く。機密性が必要な場合はアクセス制限や暗号化を行う。GitHub Pagesや共有フォルダの配下には置かない。

## 2. Bronze: データ取得

### Google Sheets API（読み取り専用）

Google CloudでSheets APIを有効にし、対象ファイルの閲覧権限と `https://www.googleapis.com/auth/spreadsheets.readonly` スコープを持つ短命OAuthアクセストークンを安全な方法で取得する。トークンは環境変数 GOOGLE_SHEETS_ACCESS_TOKEN からのみ読み込む。トークンやサービスアカウント鍵をコミットしない。

```bash
python -m pipeline --workspace ../english-data-private fetch \
  --spreadsheet-id YOUR_SPREADSHEET_ID
```

対象のタブと初期範囲は次のとおり。必要に応じて --range を複数指定して上限を変更する。

| Tab | 初期範囲 |
|---|---|
| 語彙 | A1:B1233 |
| 暗唱例文 | A1:B2161 |
| スラング | A1:B1000 |
| 英検１級スピーキング対策 | A1:F1000 |

日常会話対策とSheet5は対象外。出典不明の長文を公開データへ混入させない。APIでは表示値を取得するため、数式・書式・コメント・セル履歴の保存ではない。末尾の未使用行はAPIが省略することがある。1回のbatchGetで取得するが、編集と競合した場合の原子的なシート全体スナップショットは保証しない。

### オフラインCSVから取り込む場合

```bash
python -m pipeline --workspace ../english-data-private snapshot \
  --csv /private/path/sentences.csv --sheet 暗唱例文
```

複数タブをまとめたJSONも `snapshot --input` で取り込める。形式は以下の合成例。

```json
{
  "source": "synthetic",
  "sheets": [
    {"name": "暗唱例文", "start_row": 1,
     "rows": [["英語", "日本語"], ["I'm ready.", "準備できました。"]]}
  ]
}
```

取得元、シート名、開始行、元セル値を保持し、正規化JSONのSHA-256でスナップショットを識別する。行番号は当該スナップショット内の位置であり、シート変更後の永続IDではない。

## 3. Silver: 再実行可能なクリーニング

fetch / snapshot が表示した保存先を --snapshot に指定する。

```bash
python -m pipeline --workspace ../english-data-private run \
  --snapshot ../english-data-private/bronze/SNAPSHOT_HASH/snapshot.json
```

任意で --dictionary /private/path/words.txt を追加すると語彙シートの英単語を辞書照合し、文字列類似度と編集距離から候補を生成する。辞書はUTF-8、1行1単語。専門用語・固有名詞・活用形などは誤検出し得る。候補は修正しない。

実装済み:
- Unicode NFKC、引用符、空白、大文字小文字の比較用正規化。原文と区別する。
- 欠損検出、正規化後の完全一致グループ検出、簡易英字検査、任意の辞書照合。
- 問題のある行を削除せず、issues.jsonlに記録する。
- 元セル参照、入力ハッシュ、Python・Unicodeのバージョン、辞書ハッシュ、処理コードハッシュ、出力ハッシュを記録する。
- 入力・コード・実行環境・辞書が同じ場合、同じ成果物を生成する。既存成果物の内容が異なる場合はエラーとし、上書きしない。

```text
../english-data-private/
  bronze/<snapshot-hash>/snapshot.json
  silver/<run-id>/
    normalized.jsonl
    issues.jsonl
    quality_report.json
    run_manifest.json
  alignment/<artifact-hash>/proposals.json
```

注意: paired は同じ行に両言語の値があるという構造上の意味。翻訳の正しさを保証しない。issue件数は複数の検査が同じ行に該当するため、issue_recordsと異なる。語彙シートの日本語欠損は仕様として許容する。topicの2列目は立場であり翻訳ではない。公開可否は全件blockedのまま。

## 4. 翻訳アラインメント（候補生成エンジン）

多言語Embedding等で事前に計算したコサイン類似度行列を入力する。スコアファイルには対象スナップショットID・シート名・モデル名とリビジョン・前処理・計算環境も記録することを推奨する。下記のPhase 3のコマンドでもスコアを生成できる。以下は合成例。

```json
{
  "english_rows": [10, 11],
  "japanese_rows": [10, 11, 12],
  "scores": [[0.1, 0.95, 0.2], [0.2, 0.1, 0.94]]
}
```

```bash
python -m pipeline.align --workspace ../english-data-private \
  --scores /private/path/scores.json --threshold 0.65
```

動的計画法で順序を維持する1対1の候補を探索し、行ずれ・対応しない行を記録する。閾値は未較正の仮設定であり、確率ではない。文の分割・結合、順序の入れ替え、否定や数値の誤訳には対応できない場合がある。結果は必ずレビュー対象であり、元データへの修正は行わない。

## 5. テストと公開境界

GitHub Actionsは合成データのみで実行し、Google認証情報・実データ・LLM APIを必要としない。CIはユニットテストを実行するが、ブランチ保護で必須チェックにする設定は別途必要。

## 6. Phase 3: ローカル多言語Embedding

仮想環境を作り、互換性のある sentence-transformers / torch / numpy をインストールする（初回のみネット接続が必要）。

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install sentence-transformers numpy
python -m pip freeze > ../english-data-private/requirements-frozen.txt
```

モデル例: sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2。Hugging Face上で利用条件とコミットSHAを確認し、モデルをリポジトリ外に取得する。MODEL_COMMIT は確認した実際のコミットSHAに置換する。

```python
from huggingface_hub import snapshot_download
snapshot_download(
    repo_id="sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
    revision="MODEL_COMMIT",
    local_dir="../english-models/multilingual",
)
```

```bash
python -m pipeline.embed --workspace ../english-data-private \
  --snapshot /private/path/snapshot.json \
  --model-dir ../english-models/multilingual --threshold 0.65
```

A列とB列の非空セルを行番号付きで取得する。CPU上でローカルモデルを使用し、正規化ベクトルからコサイン類似度行列を作成。モデルディレクトリの内容ハッシュ・ライブラリバージョン・Python・環境を記録する。丸めた類似度を保存するため、モデルを再実行せずアラインメントを再現できる。英文同士の近傍候補（類似度0.80以上、各行上位5件）も保存する。意味が近いというだけで表現を削除しない。初回推論のビット単位での再現性は異なる環境間では保証しない。閾値0.65は未較正。

## 7. Phase 4: LLM評価と候補生成（無料ローカルモデル）

Ollamaをインストールし、利用条件を確認したダウンロード型モデル（例: qwen2.5:7b）を準備。端末メモリに合わせて小型モデルを選ぶ。クラウドモデルは使用しない。

**重要:** プライベートデータを処理する前にOllamaを停止し、サーバーをクラウド無効モードで起動する。モデル取得後は外部ネットワークを遮断してもよい。クライアント側の環境変数だけではサーバーのクラウド無効化を検証できない。接続先はループバックに固定する。

```bash
# 既存のOllamaを停止してから別ターミナルで:
OLLAMA_NO_CLOUD=1 ollama serve
# モデルを事前に取得した後、クライアント側でも設定:
export OLLAMA_NO_CLOUD=1
python -m pipeline.evaluate --workspace ../english-data-private \
  --records /private/path/normalized.jsonl --model qwen2.5:7b --limit 10
```

--offset と --limit で処理範囲を分割できる。Silverレコードのうち英文のある語彙・暗唱例文・スラングを対象とする。モデルは文法・自然さ・翻訳・register・対話を評価し、表現・意味・カテゴリー・独自の2対話例を含む候補をJSONで出力する。入力に対する翻訳評価と新規例文の提案は別物であり、提案の正しさを保証しない。

同一入力・モデルdigest・サーバーバージョン・プロンプト・パラメータ・評価コードに対し保存済み出力を再利用する。JSON形式を検証し、不正な出力は承認不能とする。モデルの変更中に生成された結果は使用しない。自動承認なし。初回推論の完全な決定性は保証しない。AIの出力はレビュー対象であり、モデルがpassとしただけでは公開しない。

## 8. Phase 5: 評価データと性能検証

対象スナップショットから連続した評価範囲を選び、英文・日本語の対応関係を人間がラベル付けする。対応なしの行も明示するため、english_rows / japanese_rows に含めた全行を確認する。次のJSONは合成例。

```json
{
  "snapshot_id": "ACTUAL_SNAPSHOT_HASH",
  "sheet": "暗唱例文",
  "fully_labeled": true,
  "split": "validation",
  "english_rows": [10, 11],
  "japanese_rows": [10, 11, 12],
  "pairs": [[10, 11], [11, 12]]
}
```

```bash
python -m pipeline.benchmark --workspace ../english-data-private \
  --scores /private/path/scores.json --labels /private/path/labels.json \
  --threshold 0.50 --threshold 0.65 --threshold 0.80
```

同じ行を対応させるベースラインとEmbedding+動的計画法を同じ評価範囲で比較し、TP/FP/FN、Precision、Recall、F1を出力。分母ゼロはnull。ラベルをvalidation/testに分け、validationで閾値を選び、独立したtestで最終評価する。現在は実データの正解ラベル未作成で、CIは合成テストのみ。LLM評価の定量比較にも人手ラベルを使用する。各評価ファイルのSHA-256（canonical JSON）とchecksの5項目を対応させ、fully_labeled:true、split:"validation"または"test"を指定したrecords配列を用意する。評価ファイルは --evaluation を繰り返して指定できる。

```bash
python -m pipeline.quality_benchmark --workspace ../english-data-private \
  --labels /private/path/quality-labels.json \
  --evaluation /private/path/evaluation.json
```

failの検出Precision/Recall/F1、モデルがpass/failを回答した割合、回答時の正解率を報告する。unknownは自動的な合格にしない。人間の判断がunknownの項目は分母から除外する。

## 9. Phase 6: 人間のレビューとGold生成

評価ファイルを開いて候補の英文・訳・ニュアンス・対話・出典・公開権利を確認する。必要ならcandidateのみ別JSONに書き出して修正する。次の例は、実際に内容を確認し、独自作成と判断できた場合に限り実行する。

```bash
python -m pipeline.release --workspace ../english-data-private review \
  --evaluation /private/path/evaluation.json \
  --decision approve --reviewer YOUR_REVIEWER_ID \
  --reason "英文・和訳・対話例・権利を確認" --rights original
```

--edited-candidate を指定すると確認済みの修正版を承認対象にできる。承認不可なら --decision reject。判断理由と承認対象のSHA-256を保存する。承認はローカルの明示的な操作であり、デジタル署名による本人確認ではない。作業ディレクトリへの書き込み権限を管理する。

```bash
python -m pipeline.release --workspace ../english-data-private release \
  --base /private/path/current-conversation.json \
  --pair /private/path/evaluation.json /private/path/review.json
```

--pair を繰り返して複数の候補を処理できる。既存のconversation.jsonを維持し、新規IDを最大値の後に割り当てる。次回は前回の公開済みデータをベースにする。同一評価に複数の判断がある場合、重複表現、改変後の候補、カテゴリや参照の不整合、公開権利未確認は拒否する。競合するリリースは並行運用しない。現在のconversation.jsonは別PR #2にあるため、そのデータを先にローカルに取得する必要がある。

出力:
- gold/<release-hash>/conversation.json — 公開候補（既存Webのschema v1）
- gold/<release-hash>/private_manifest.json — 監査履歴。非公開のまま保持

**公開は手動:** 公開候補の差分と権利を確認し、conversation.jsonのみ別PRとして提出する。GitHub Actionsで公開用データの検証を行い、レビュー後にマージする。原本、評価キャッシュ、レビュー者情報、元のセル情報は公開しない。公開用JSONに含まれるテキスト自体に個人情報がないことも人間が確認する。自動push・デプロイはしない。

## 10. 運用上の限界

全6段階の基本経路を用意したが、実モデルによる推論・API認証・実データの評価・閾値の較正・公開は別途実施する必要がある。CIは外部モデルをダウンロードせず、合成入力とモックを使う。追加費用のあるサービスは必須でないが、通信・計算資源・電力等は必要。モデルの利用条件を確認すること。
