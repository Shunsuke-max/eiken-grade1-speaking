# Expression Lab — ローカル管理ダッシュボード v0.1

既存のPhase 1〜6が生成した成果物を読み込む、学習者向けWebアプリとは独立した管理画面。初期版は閲覧専用。SQLiteによる実行状態・レビュー管理、定期収集、操作による承認・実行・公開は次段階とする。JSONを正本とし、同じデータを重複保存しない。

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
| Review Workspace | 選択したSilver入力と完全一致する評価、原文・提案・対話例、保存済みレビュー |
| Experiment Lab | 評価split・ラベルのハッシュ、Precision/Recall/F1、LLM判定率など |
| Releases | Gold候補、今回の追加件数、ベース・公開候補のハッシュ |

実行IDやハッシュ順は時系列ではない。取得時刻、処理時間、進捗、公開済み件数は既存成果物から確定できないため表示しない。実行ごとに分母を分け、重複するスナップショットの件数を合算しない。LLM評価の件数は表現のユニーク件数ではない。比較可能な同一ベンチマーク内でのみグラフ化する。

## 安全性・データ契約

- 公式起動コマンドは127.0.0.1にbindする。テレメトリ・Agent APIを無効化、CORS/XSRF保護を有効にする。ローカル単一ユーザー向け。外部公開・トンネル・共有端末での利用を想定しない。独自の認証機構は未実装。
- ワークスペースはリポジトリ外の専用ディレクトリ。アクセス権を制限する。シンボリックリンク経由の成果物、壊れたJSON・ハッシュ不一致を除外する。読み取りの並行書き換えを想定した完全なファイルシステム隔離ではない。
- Silverのrun ID、ファイルハッシュ、行数、指摘ID・件数を検証する。評価は選択したSilverレコードの内容ハッシュと照合する。複数の判断は「判断競合」と表示する。Gold候補は公開用JSONのハッシュとスキーマを検証する。
- ハッシュは整合性確認であり、データ提供者の真正性や言語品質を保証しない。別のファイルを一緒に書き換えられる攻撃や権利確認は別の対策が必要。
- ダッシュボードは実行・修正・承認・公開を行わない。既存のCLIのみで操作する。SQLiteは書き込みや履歴管理が必要になってから追加する。
- 個人データは公開リポジトリに置かない。Streamlit Community Cloud / GitHub Pages / 公開サーバーにこの管理画面をデプロイしない。リポジトリにあるデモコードは合成例のみ。

## テスト

```bash
python -m unittest discover -s tests -v
python -m unittest discover -s dashboard_tests -v
```

CIでは合成データのみ使用。実データ・認証情報・モデルは不要。Streamlit AppTestで全7画面と空状態を検証する。実ブラウザの描画品質やネットワーク・権限の完全な安全性を保証するものではない。

## 次のステップ

1. 実データの読み込みとブラウザ上での操作確認。
2. SQLiteで実行イベント（開始・終了・失敗・所要時間）と状態を管理する。
3. CLIを安全なサービス層から起動する。任意コマンドの入力は許可しない。
4. 編集・承認を既存のハッシュ付きレビュー処理に接続する。
5. 許可済みソースの収集とChatGPT/Codex運用支援を追加する。
