# Expression Lab — ローカル管理ダッシュボード v0.6

既存のPhase 1〜6が生成した成果物を読み込む、学習者向けWebアプリとは独立した管理画面。成果物閲覧に加え、SQLiteによるジョブ登録・状態管理・専用ワーカーでの実行に対応。レビュー編集・承認・却下、外部AI評価のJSON取り込み、共通人手ラベルでの比較、公式ChatGPTプラン推論の試験実装にも対応。許可済みRSSの収集・候補抽出・定期実行用CLI・ローカルGold候補生成に対応。GitHub公開は別の手動工程。JSONを正本とし、同じデータを重複保存しない。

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
2. 公式Sign in with ChatGPTの実アカウント接続試験、比較条件の拡張、評価用データの作成。
3. 実際の許可済みソース登録とローカル定期実行の設定。Codexの運用指示はAGENTS.mdを参照。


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


## ローカルLLMなしで評価する（v0.4）

Experiment Labの「外部AI評価」を使用する。Ollama・GPU・APIキーは不要。Pythonの前処理・整合性検証は従来どおりローカルで行う。

1. Silver実行と対象範囲（1〜50件）を選択。
2. 出典・利用条件・個人情報・機密情報を確認。明示的な確認後に評価依頼JSONを準備・ダウンロード。
3. ChatGPT等に自分で添付し、次の指示を送る。

> 添付したevaluation-request.jsonのinstructions、result_schema、categoriesを厳守し、各recordsを評価してください。batch_id、record_id、source_sha256を正確にコピーし、指定の応答オブジェクトをJSONファイルとして返してください。追加・省略・公開・ファイルの変更は行わないでください。

4. 戻されたJSONを保存し、評価元と実際に確認できるモデル名（不明ならunknown）を入力して取り込む。
5. Review Workspaceで評価と候補を確認し、人間が承認する。

JSONは原文、訳、種類、入力ハッシュのみを含み、元シート名・行番号・認証情報は自動的に付加しない。ただし英文・訳自体の機密性は自動判定しない。外部サービスへの送信は利用者の操作と判断に委ねる。ChatGPTのサブスクリプションは利用上限があり、無制限のAPIではない。取り込み機能自体にはネットワーク通信もAPI料金もない。

CLIでも利用可能。

```bash
python -m pipeline.provider_import --workspace ../english-data-private export \
  --run-id SILVER_RUN_ID --offset 0 --limit 10 --confirm-transfer \
  > ../evaluation-request.json

python -m pipeline.provider_import --workspace ../english-data-private import \
  --batch-id BATCH_ID --response ../evaluation-response.json \
  --provider chatgpt --model unknown --confirm-provenance
```

出力ファイルはリポジトリの外に置くこと。応答はバッチIDと全レコードID、入力ハッシュ、評価スキーマを検証する。入力が改変された場合や一部の結果がない場合は拒否する。全件検証後に不変の評価成果物を個別保存するため、ディスク障害等で途中まで書かれた場合は同じ応答を再取り込みする。別の応答は別の評価成果物として保存する。プロンプト変更後は新しいバッチを作成する。

### Codexと公式OAuth

Codexへも同じ依頼JSONを手動で渡せる。必要な場合にのみ、非機密の評価依頼だけを置いた専用作業領域でCodexを利用する。元リポジトリや秘密情報へのアクセスを与える必要はない。自動のCodex CLI実行、APIキー課金経路はまだ接続していない。公式Sign in with ChatGPTのOSS向け認証・推論の試験実装は次節を参照。ChatGPTアカウントの認証情報・トークンを転用したり、非公式エンドポイントを利用したりしない。公式仕様 https://developers.openai.com/siwc/quickstart と https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference を参照し、利用権限と対象プランを検証する。有料APIへの自動切替はしない。

従来のOllamaは任意で利用可能。共通のevaluation.json契約に基づき、既存のレビューと公開候補生成を再利用する。外部評価を選んでもローカルの正規化・アラインメント処理は停止しない。自動の利用上限・認証状態管理は未実装。

### Experiment Labの比較

同じ依頼JSONを複数の評価元に渡し、それぞれを取り込む。評価ファイルからバッチ・評価元・モデルラベル・応答ハッシュでグループを構成。テンプレートをダウンロードし、**元の英文・訳・文脈**に対する各検査項目の正解を人間が記入する。生成された候補自体の評価と混同しない。fully_labeledをtrueにするのは全行を確認した場合のみ。splitはvalidationまたはtest。未知のラベルはunknownとする。

比較には全く同じレコード・入力ハッシュ・バッチ・人手ラベルを必要とする。各条件についてprecision、recall、F1、coverage、accuracy_when_decided、誤検出・見逃し・判断保留を出力する。評価元・モデル名は利用者申告で、認証済みモデルIDではない。手動取り込みでは推論時間・トークン・費用は計測しない。直接推論では応答に含まれるトークン数と推論の経過時間をメタデータに保存するが、実費の計測は行わない。比較結果は `experiments/<hash>/comparison.json` に保存する。従来のアラインメントの評価と別に扱い、実測結果がない場合は空状態を表示する。

次の課題は、実データの独立人手ラベル、候補自体の品質評価、閾値探索、実際の公式認証接続試験である。


## 公式Sign in with ChatGPT（v0.5・実接続未検証）

対象となるOSSアプリ・ChatGPT Plus/Proアカウントで、ユーザーがChatGPTプラン利用に同意した場合の試験実装。利用資格や利用上限、モデルの可用性はOpenAI側の判定に従う。ChatGPTの通常契約は一般のAPIキー課金と別。利用枠を消費するため、無制限・常に無料とはいえない。今回は実アカウントでOAuthや推論を実行していない。

### 1. セットアップと認証

```bash
python -m pip install -r requirements-dashboard.txt
python -m pipeline.siwc_auth login
```

システムブラウザで公式の認証・プラン利用許可を行う。初回登録では `dynamic_agent_client` とアプリ名 Expression Lab を使用し、返された登録済みclient IDを保存する。127.0.0.1の一時ポート上のコールバック、state・nonce・PKCE S256、固定issuer/JWKS・PyJWTによるRS256署名検証、audience・期限・subject・nonceを検証する。認証と推論利用許可は別。利用許可がないとモデル取得・推論は拒否する。

認証情報は `~/.config/expression-lab-siwc/` に所有者のみの権限で保存。専用作業領域・GitHub・ログ・Streamlitのセッション状態にはトークンを置かない。ホストIDはUUIDで保持する。アカウント登録ごとのトークンを分離、ファイルロックで更新・refresh・推論・ログアウトを直列化する。期限前にrefreshし、最新のトークンを保存する。

```bash
python -m pipeline.siwc_auth accounts
python -m pipeline.siwc_auth login --new
python -m pipeline.siwc_auth use ISSUED_CLIENT_ID
python -m pipeline.siwc_auth logout
```

ログアウトは公式discoveryのrevocation endpointでrefresh tokenの失効を試み、ローカルトークンを消去する。リモート失効が確認できない場合はChatGPT設定から接続を解除する。アカウント切替・ログアウトはCLIで行い、ダッシュボードを再読み込みする。共有端末・公開サーバー・VMへの転送は対象外。端末自体を信頼する前提で、Keychain等のOS秘密管理への統合は未実装。

### 2. ダッシュボードから評価

```bash
python -m dashboard --workspace ../expression-lab-review-demo
```

Experiment Labで対象のSilver実行を選択し、最大件数を1〜5に変更。「公式ChatGPT直接評価を利用する」を選択し、アカウントを確認。「利用可能なモデルを取得」を押す。公式 `GET https://api.openai.com/v1/models` でvisibility=listのモデルのみ取得する。

対象データの外部送信可否とプラン利用枠消費を明示的に確認して「ChatGPTで評価を実行」を押す。選んだバッチだけを公式 `POST https://api.openai.com/v1/responses` にOAuth bearer tokenで送る。store=false、stream=trueを指定し、response.completedを受信した場合のみ結果を処理する。store=falseはAPI側の応答保存設定であり、あらゆるデータ保持がゼロになるという保証ではない。応答のJSONスキーマ・バッチID・入力ハッシュを既存取り込み機構で検証する。APIエラー・途中切断・不正応答は保存しない。自動再試行・別の課金経路へのfallbackはない。

1回のバッチは5件まで。処理は画面操作による同期実行で、SQLiteワーカーへの接続・長時間ジョブの進捗・自動スケジュールは未実装。初回は合成デモで確認すること。APIの構造化出力オプションを全モデルに仮定せず、最小限のリクエストとローカルJSON検証を利用する。

評価成果物はmode=siwc_direct、要求モデル、API応答が示すモデル、応答ID、リクエストハッシュ、応答のトークン数（存在する項目のみ）、経過時間を保存する。ユーザーのアカウント情報は含めない。手動取り込みの申告情報とは分離し、Experiment Labの同一入力比較とReview Workspaceで利用できる。人間の承認と公開は引き続き別工程。

### 3. 公式仕様・検証の範囲

- https://developers.openai.com/siwc/token-sharing-open-source/sign-in
- https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
- https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions

CIは合成RSA鍵でIDトークンの署名・claimsを検証し、模擬OAuth応答、期限更新、権限不足、SSE完了/失敗/拒否、入力同意、結果取り込みをテストする。実際のOpenAIへの送信・認証・モデル利用は行わない。実接続前に別途動作確認し、エラー時は公式手動取り込み経路を継続利用できる。


## 継続収集・Expression Mining（v0.6）

Sources画面で処理許可を確認したソースを登録用JSONから選び、RSS掲載テキストを取得できる。例は [config/sources.example.json](../config/sources.example.json)。例のapprovedはfalseであり、取得には使えない。実際の情報源、利用条件、権利確認の根拠を専用ワークスペース外または内部の非公開領域で管理する。各sourceの形式:

```json
{
  "id": "my_approved_source",
  "kind": "rss",
  "url": "https://example.org/feed.xml",
  "rights": "permission_confirmed",
  "rights_note": "ここに実際の利用許諾・根拠を記載",
  "approved": false
}
```

approvedをtrueにするのは実際の許諾を確認した場合のみ。rightsはoriginal、permission_confirmed、public_domain、licensed_processingのいずれか。RSSが存在するだけでは処理許可を意味しない。RSS/Atom内に掲載されているテキストだけを処理し、記事本文URLへの追加アクセスはしない。1ソース1回50件まで、2 MiBまで、UTF-8。リダイレクトは拒否、通常の公開HTTPS宛先に限定する。DNS再解決等への完全な隔離はないため、信頼する管理者が登録したURLだけを使用する。

YouTube等は、配信者から許可を得た字幕または自分の動画の文字起こし等をUTF-8テキストとして取り込む。kind=transcriptまたはarticle_textとしたsource定義、原文URL、タイトル、テキストを指定する。自動ダウンロード・非公式字幕API・記事のスクレイピングは実装していない。字幕ファイルをそのまま取り込む場合は事前に字幕時刻・番号を除いた本文へ変換すること。原文は非公開に保持する。

### 差分収集と定期実行

```bash
python -m pipeline.collect_cycle --workspace ../english-data-private \
  --sources ../approved-sources.json --confirm-network
```

同じ文書・同じソース設定は同一SHA-256となり、新規文書を二重保存しない。毎回取得先のfeedを確認し、保存された全原文に対して候補集計を再構築する。原文改訂や許可設定変更は別バージョンとして記録する。同じURLの改訂は異なるURL数では重複計上しないが、出現記録数には含む。コーパス全体の再集計は現規模向けで、大規模差分インデックスは未実装。

Macのlaunchdまたはcronから上記コマンドを実行可能。設定例（cron、毎朝7時、端末が動作している場合のみ）:

```text
0 7 * * * cd /absolute/path/eiken-grade1-speaking && /absolute/path/eiken-grade1-speaking/.venv/bin/python -m pipeline.collect_cycle --workspace /absolute/private/workspace --sources /absolute/private/approved-sources.json --confirm-network
```

実際のパス、時刻、許可済みソースを確認して利用者が登録する。自動設定や外部送信は行わない。収集ログはcollection_runs/<hash>/report.jsonとして保存されSources画面で確認できる。PC停止中の実行は保証しない。ソースの規約変更・許諾撤回があれば定期処理を停止して既存原文の扱いも再確認する。

### 表現抽出と既存パイプラインへの接続

- 固定句・句動詞・コロケーションの正規表現パターンを候補にする。
- 2〜4語の連続n-gramを抽出し、2つ以上の異なるURLに現れたものを候補にする。句読点をまたがず、端がストップワードの候補を除外する。
- パターン一致、異なるURL数、出現数で順位付けする。言語品質や学習価値の実測値ではない。spaCyによる依存構造、PMI/logDice、意味的重複の自動統合は未実装。
- 出典文書SHA、原文文字位置、抽出手法を保存し、候補の原文一致を確認する。
- 候補をSources画面で選択してBronzeへ昇格する。任意の既存conversation.jsonによる完全一致除外、および過去の昇格済み候補IDによる二重登録防止を行う。
- 既存のPipeline画面でCleaning、Experiment Labで評価、Review Workspaceで人間の確認を行う。日本語訳は生成前のため空欄。既存の語彙入力契約を再利用する。元候補ID・抽出成果物IDは非公開raw_cellsに保存する。

### 翻訳対応の比較実験

Experiment Labに同じ人手ラベル・同じ入力スナップショットを使った複数類似度行列と閾値の比較を追加した。ラベルはdata-pipeline.mdの形式を使用。結果とラベルをalignment_experiments/<hash>/に保存。validationで閾値を選び、別のtestで固定条件を評価する。F1の曲線は測定結果がある場合のみ表示する。実モデルの比較・人手ラベル作成は別途必要。

### Gold候補生成

Releases画面で現在の公開用conversation.jsonと承認済み候補を選び、ローカルGoldを生成する。評価・Silverの照合、承認の競合、重複、スキーマを確認する。ベースが最新かは利用者が確認する。GitHubへのpush・PR作成・公開は自動化しない。合成ワークスペースの候補は公開しない。レビューの撤回・複数リリースの競合解消は未実装。

### Codexによる運用支援

AGENTS.mdと.agents/skills/expression-lab-ops/SKILL.mdを追加。Codexに既存成果物の診断、テスト、実験設計、保守を依頼できる。実際のCodex CLIスケジュール実行・ChatGPT Scheduled Tasksの連携は未設定。非公開データの外部送信を自動実行させない。

## 現状の検証境界

合成データ・モックを用いた機能検証を行う。実アカウントでのOAuth、推論、実際のRSSへの接続、第三者字幕の権利確認、実データの科学的な性能評価、公開データのマージはこの実装だけでは完了しない。公式ChatGPT直接推論は同期方式のままで、長時間・無人ジョブへの統合は未実装。有料APIのfallbackはない。
