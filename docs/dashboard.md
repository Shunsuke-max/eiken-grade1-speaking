# Expression Lab — ローカル管理ダッシュボード v0.3

既存のPhase 1〜6が生成した成果物を読み込む、学習者向けWebアプリとは独立した管理画面。成果物閲覧に加え、SQLiteによるジョブ登録・状態管理・専用ワーカーでの実行に対応。レビュー編集・承認・却下にも対応。定期収集と公開は次段階とする。JSONを正本とし、同じデータを重複保存しない。

## セットアップ（Mac / Python 3.12推奨）

PR #3のパイプラインをベースにした開発ブランチ。既にcloneしている場合はfetchして対象ブランチへ切り替える。

```bash
git clone -b feature/expression-lab-dashboard https://github.com/Shunsuke-max/eiken-grade1-speaking.git
cd eiken-grade1-speaking
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dashboard.txt
```

Streamlitの直接依存バージョンは固定。依存パッケージ全体の完全なロックではないため、必要なら pip freeze を非公開領域に保存する。

## まずは合成データで体験

認証・モデル取得・実データは不要。空の専用ディレクトリをリポジトリの外に作成する。

```bash
mkdir ../expression-lab-demo
python -m dashboard.demo --workspace ../expression-lab-demo
python -m dashboard --workspace ../expression-lab-demo
```

ブラウザで http://127.0.0.1:8501 を開く。停止は Ctrl+C。合成データであることを画面に表示する。モデルの実測性能や本人のデータではない。デモと実データのディレクトリは混ぜない。ポート変更は --port 8502。

## 実データを閲覧する

既存パイプラインで作った専用ディレクトリを指定する。

```bash
python -m dashboard --workspace ../english-data-private
```

成果物の作り方は [data-pipeline.md](data-pipeline.md) を参照。新しい成果物は「成果物を再読み込み」で反映する。必要な段階だけ実行すればよく、空の段階は未観測と表示する。

| 画面 | 実装内容 |
|---|---|
| Overview | 有効な成果物の件数、選択したSilver実行の行数・指摘率、未レビュー評価数 |
| Sources | スナップショット、シート、取得行数、非空行 |
| Pipeline | 入出力のハッシュ、環境、Embedding・アラインメント成果物、行ずれ候補 |
| Data Quality | 完全性、指摘件数、種類別グラフ、行位置・フィルター |
| Review Workspace | 選択したSilver入力と完全一致する評価、原文・提案・対話例の比較、編集・承認・却下、保存済みレビュー |
| Experiment Lab | 評価split・ラベルのハッシュ、Precision/Recall/F1、LLM判定率など |
| Releases | Gold候補、今回の追加件数、ベース・公開候補のハッシュ |

実行IDやハッシュ順は時系列ではない。既存成果物だけから取得時刻・処理時間・公開済み件数は確定しない。管理画面経由の新規ジョブについては開始・終了時刻・所要時間をSQLiteに保存する。実行ごとに分母を分け、重複するスナップショットの件数を合算しない。LLM評価の件数は表現のユニーク件数ではない。比較可能な同一ベンチマーク内でのみグラフ化する。

## 安全性・データ契約

- 公式起動コマンドは127.0.0.1にbindする。テレメトリ・Agent APIを無効化、CORS/XSRF保護を有効にする。ローカル単一ユーザー向け。外部公開・トンネル・共有端末での利用を想定しない。独自の認証機構は未実装。
- ワークスペースはリポジトリ外の専用ディレクトリ。アクセス権を制限する。シンボリックリンク経由の成果物、壊れたJSON・ハッシュ不一致を除外する。読み取りの並行書き換えを想定した完全なファイルシステム隔離ではない。
- Silverのrun ID、ファイルハッシュ、行数、指摘ID・件数を検証する。評価は選択したSilverレコードの内容ハッシュと照合する。複数の判断は「判断競合」と表示する。Gold候補は公開用JSONのハッシュとスキーマを検証する。
- ハッシュは整合性確認であり、データ提供者の真正性や言語品質を保証しない。別のファイルを一緒に書き換えられる攻撃や権利確認は別の対策が必要。
- ジョブの実行は固定のCLIのみ。任意のシェルコマンド、元データの取得・上書き・公開は管理画面から実行できない。レビューは専用サービスで行う。SQLiteはジョブ状態と定型イベントだけを保持し、JSONを成果物の正本として維持する。
- 個人データは公開リポジトリに置かない。Streamlit Community Cloud / GitHub Pages / 公開サーバーにこの管理画面をデプロイしない。リポジトリにあるデモコードは合成例のみ。

## テスト

```bash
python -m unittest discover -s tests -v
python -m unittest discover -s dashboard_tests -v
```

CIでは合成データのみ使用。実データ・認証情報・モデルは不要。Streamlit AppTestで全7画面と空状態を検証する。実ブラウザの描画品質やネットワーク・権限の完全な安全性を保証するものではない。

## 次のステップ

1. 実データの読み込みとブラウザ上での操作確認。
2. ベンチマークの実行管理・複数モデルの比較。
3. 許可済みソースの収集とChatGPT/Codex運用支援を追加する。


## 実行管理（v0.2）

管理画面とワーカーを別々のターミナルで起動する（Mac/Linux）。同じ専用ディレクトリを指定する。

```bash
# terminal 1
python -m dashboard --workspace ../expression-lab-demo
# terminal 2: 同じ仮想環境を有効にしてから
python -m dashboard.worker --workspace ../expression-lab-demo
```

Pipeline画面で処理と対象成果物を選択し「ジョブを登録」。ワーカーがキューから取得し、固定CLIを実行する。再読み込みでジョブ一覧・実行詳細を更新する。ブラウザを閉じても別ターミナルのワーカーが動いていれば処理は続く。ワーカーは Ctrl+C で停止できる。 `--once` は最大1件を実行して終了する。

| 処理 | 必要な入力 | 実行されるコマンド |
|---|---|---|
| クリーニング | 検証済みBronze | pipeline run |
| 翻訳アラインメント | 保存済み類似度行列 | pipeline.align |
| Embedding＋翻訳対応 | Bronze、ローカルモデル | pipeline.embed |
| LLM評価 | Silver、ローカルOllama | pipeline.evaluate |

クリーニングでは任意の辞書を専用ディレクトリ内の `inputs/words.txt` に置くと使用する。Embedding・LLMは事前に [data-pipeline.md](data-pipeline.md) の手順でモデルや依存ライブラリを用意し、ワーカー起動前に次を設定する。

```bash
export EXPRESSION_LAB_MODEL_DIR=/private/path/to/local/embedding-model
export EXPRESSION_LAB_OLLAMA_MODEL=qwen2.5:7b
export OLLAMA_NO_CLOUD=1
python -m dashboard.worker --workspace ../english-data-private
```

Ollamaサーバー自体もクラウド無効設定で起動する必要がある。ワーカーは認証情報を画面入力させず、一般的な商用APIキーを子プロセスへ渡さない。モデルの設定・辞書はローカル管理者が管理する。ジョブの再実行は同じ成果物IDとUIパラメータを再利用するが、辞書・モデル・コード・環境は再実行時点のものを利用する。厳密な再現性は成果物側のマニフェストを比較して確認する。

### ジョブの状態と履歴

```text
queued → running → succeeded
                 → failed
                 → interrupted
```

SQLiteは `operations/jobs.sqlite3` に保存。状態遷移とイベントをトランザクションで管理する。同じ工程・パラメータのキュー重複を防ぎ、ワーカーはファイルロックで1つに制限する。ワーカーが異常終了した場合、次のワーカーがロック取得後に残存running状態をinterruptedに変更する。失敗・中断ジョブは新規ジョブとして再実行し、元の履歴を保持する。

実行詳細は開始・終了、終了コード、定型イベント、観測した成果物の出力数を表示する。モデル内部の進捗率は測定していない。失敗時の生stdout/stderrは機密データ漏洩防止のため保存しない。詳細調査はローカルでCLIを実行する。処理完了はCLIの正常終了であり、成果物の言語品質や公開承認を意味しない。タイムアウト・個別ジョブのキャンセル・ワーカーの死活監視・自動再試行は未実装。

SQLiteとファイルロックは信頼できるローカルファイルシステム上で単一ユーザーが利用する前提。ネットワーク共有・外部公開・複数ホスト運用は未対応。既存CLIを別プロセスで並行実行しないこと。


## Human-in-the-Loop（v0.3）

Review Workspace で対象Silver実行とLLM評価を選び、元の英文・訳・モデル判定と候補を比較する。

- 保留：決定を保存しない。未レビューのまま残る。
- 承認：表現、意味、ニュアンス、カテゴリー、register、全対話例をフォームで編集可能。公開権利の確認、担当者ID、判断理由、明示的な確認チェックが必須。
- 却下：担当者ID・理由・確認チェックが必須。公開候補を保存しない。

保存直前にSilver・評価・既存レビューを再読込し、表示時の評価ハッシュと一致することを確認する。承認候補の構造・対話例は既存の pipeline.release.review で検証する。決定は `reviews/<SHA-256>/review.json` に不変の成果物として保存する。既存のCLIと互換性があり、追加メタデータとしてレビュー時刻（UTC）とSilver実行IDを保持する。原文とAI評価は変更しない。SQLiteは引き続き実行管理用であり、レビュー本文の正本はJSON。

専用のファイルロックにより管理画面の同時保存を直列化し、同じ内容の再送は同じ判断を返す。異なる判断による上書きは拒否する。同じ元レコードに対する別モデルの二重承認も拒否する。壊れたレビュー・評価がある場合は保存を停止する。CLIのレビュー書き込みはこのロックを使用しないため、ダッシュボードとの同時実行はしない。承認済み判断の撤回・訂正ワークフロー、デジタル署名による本人認証は未実装。既存CLI由来の競合を検出した場合は公開せず調査する。

承認は言語品質・権利に関する人間の判断の記録であり、法的な権利や本人性の自動保証ではない。Gold生成とGitHubへの公開は別工程で、画面から自動実行しない。

### 未レビュー状態の合成デモ

既存デモは承認済みの例を含む。実際に編集・承認の操作を試すには別の空ディレクトリを作る。

```bash
mkdir ../expression-lab-review-demo
python -m dashboard.demo --workspace ../expression-lab-review-demo --pending-review
python -m dashboard --workspace ../expression-lab-review-demo
```

Review Workspace で「承認」または「却下」を選ぶ。合成デモを実データと混ぜない。承認しても公開されない。実データで利用する際は、出典・権利・個人情報を確認したうえで判断する。
