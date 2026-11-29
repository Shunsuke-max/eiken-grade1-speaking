# 英語表現データパイプライン — v0.1

## 目的

Google Sheetsに収集した英語表現を、元データを失わず、再現可能な方法で検査する。公開サイトに自動反映しない。公開リポジトリに含むのはコード、文書、合成テストのみ。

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

多言語Embedding等で事前に計算したコサイン類似度行列を入力する。スコアファイルには対象スナップショットID・シート名・モデル名とリビジョン・前処理・計算環境も記録することを推奨する。現在はスコア算出器自体は未実装。以下は合成例。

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

次段階:
1. 辞書・多言語Embeddingによる実データ検査、手動評価セットで閾値を校正。
2. レビュー・修正履歴の独立保存、LLM評価のモデル/プロンプト/結果キャッシュ。
3. 公開権利の確認と人手承認、Goldのスキーマ検証、既存conversation.jsonへの安全な変換。
4. 必要に応じてDVC/uv、非公開専用リポジトリ、定期実行。

現時点ではGold生成・公開・実データの書き換えは行わない。Google Sheetsの原本も変更しない。
