"""Expression Lab — a local Streamlit control center."""
from pathlib import Path
import os
from collections import Counter
import sys

# Streamlit executes this script directly, not as a package module.
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import streamlit as st
import pandas as pd
from dashboard.catalog import scan, LAYERS

PAGES=("Overview","Sources","Pipeline","Data Quality","Review Workspace","Experiment Lab","Releases")
LABELS={"bronze":"取得・スナップショット","silver":"正規化・検査","embedding":"意味的類似度","alignment":"翻訳アラインメント",
        "evaluations":"LLM評価","reviews":"人手レビュー","benchmarks":"性能評価","gold":"Gold公開候補"}
def short(value):
    return str(value)[:12]

def table(rows):
    if rows: st.dataframe(pd.DataFrame(rows),hide_index=True,width="stretch")
    else: st.info("対象データがありません。")

def select_artifact(items,label,key):
    if not items:
        st.info("該当する検証済み成果物がありません。")
        return None
    return st.selectbox(label,list(items),format_func=short,key=key)

def percent(n,d):
    return f"{n/d:.1%}" if d else "—"

def metric_row(items):
    for col,(label,value,help_text) in zip(st.columns(len(items)),items):
        col.metric(label,value,help=help_text)

def overview(c):
    st.header("Overview")
    st.caption("観測されたローカル成果物の件数。実行中のジョブや公開サイトの状態ではありません。")
    a=c.artifacts
    metric_row([("入力スナップショット",len(a["bronze"]),"有効なBronzeファイル"),
                ("検査結果",len(a["silver"]),"異なるSilver実行IDの数"),
                ("LLM評価ファイル",len(a["evaluations"]),"モデル・設定ごとの成果物数"),
                ("Gold候補",len(a["gold"]),"公開済み件数ではありません")])
    key=select_artifact(a["silver"],"表示する検査実行（ID順・最新順ではない）","overview_run")
    if key:
        run=c.silver(key)
        report=run["report"]
        queue=c.review_queue(key)
        metric_row([("検査対象行",report["records"],"当該Silver実行のみ"),
                    ("指摘のある行",report["issue_records"],"重複のない行数"),
                    ("指摘行率",percent(report["issue_records"],report["records"]),"誤り確定率ではありません"),
                    ("未レビュー評価",sum(q["state"]=="未レビュー" for q in queue),"当該実行と厳密に一致する評価")])
        st.subheader("収集元の行数")
        data=[{"シート":name,"行数":s["nonempty"]-s["excluded"]} for name,s in report["source_counts"].items()]
        if data: st.bar_chart(pd.DataFrame(data).set_index("シート"),horizontal=True)
    st.subheader("成果物の観測状況")
    table([{"工程":LABELS[layer],"有効な成果物":len(a[layer]),"状態":"成果物あり" if a[layer] else "未観測"} for layer in LAYERS])

def collection_panel(c):
    from pipeline.mining import documents,mining_runs,save_mining,promote,known_ids,save_document,collect
    from pipeline.provider_import import json_obj
    st.subheader("Expression Mining")
    st.caption("許可されたRSSの掲載テキストまたは手元の原文・字幕を使用します。記事ページやYouTube動画を自動ダウンロードしません。")
    registry=st.file_uploader("許可済みソース一覧 JSON",type=["json"],key="mining_registry")
    confirmed=st.checkbox("取得対象・利用条件・処理許諾を確認しました。",key="mining_rights")
    if st.button("RSSを取得",disabled=registry is None or not confirmed,key="mining_fetch"):
        try:
            report=collect(c.root,json_obj(registry.getvalue())["sources"])
            table(report)
        except (ValueError,OSError,KeyError,TypeError):
            st.error("ソース一覧または利用条件を確認してください。")
    with st.expander("許可された字幕・記事テキストの取り込み"):
        source=st.file_uploader("ソース定義JSON（1件）",type=["json"],key="document_source")
        location=st.text_input("原文のURL",key="document_url")
        title=st.text_input("タイトル",key="document_title")
        document=st.file_uploader("取得権限のあるUTF-8テキスト",type=["txt"],key="document_text")
        allowed=st.checkbox("原文の処理・保存が許可されていることを確認しました。",key="document_allowed")
        if st.button("原文を取り込む",disabled=not allowed or source is None or document is None or not location,key="document_import"):
            try:
                key=save_document(c.root,json_obj(source.getvalue()),location,title,document.getvalue().decode("utf-8"))
                st.success("保存: "+short(key))
            except (ValueError,OSError,KeyError,TypeError):
                st.error("原文の取り込みに失敗しました。")
    try:
        from dashboard.catalog import HASH,safe_bytes
        from pipeline.__main__ import canonical,digest
        run_dir=c.root/"collection_runs"
        if run_dir.is_dir() and not run_dir.is_symlink():
            history=[]
            for folder in sorted(run_dir.iterdir()):
                if not HASH.fullmatch(folder.name): continue
                try:
                    report=json_obj(safe_bytes(c.root,folder/"report.json"))
                    if digest(canonical(report))==folder.name:
                        for item in report.get("sources",report.get("results",[])):
                            history.append({"日時":report["at"],"ソース":item["source_id"],"状態":item["state"],"取得文書":len(item["documents"])})
                except (ValueError,OSError,KeyError,TypeError): continue
            st.subheader("定期収集履歴")
            table(sorted(history,key=lambda r:r["日時"],reverse=True)[:200])
        docs=documents(c.root)
        st.metric("原文バージョン数",len(docs))
        table([{"ID":short(k),"ソース":v["source"]["id"],"タイトル":v["title"],"URL":v["url"],"権利":v["source"]["rights"]} for k,v in docs.items()])
        if st.button("表現候補を抽出",disabled=not docs,key="mining_execute"):
            save_mining(c.root)
        runs=mining_runs(c.root)
        key=select_artifact(runs,"表現抽出の成果物","mining_run")
        if not key: return
        candidates=runs[key]["candidates"]
        known=known_ids(c.root)
        table([{"表現":x["phrase"],"異なるURL数":x["document_count"],"出現記録数":x["occurrence_count"],
                "パターン一致":x["pattern_match"],"状態":"取り込み済み" if x["id"] in known else "候補"} for x in candidates])
        fresh={x["id"]:x for x in candidates if x["id"] not in known}
        selected=st.multiselect("未取り込み候補",list(fresh),format_func=lambda k:fresh[k]["phrase"],key="mining_select:"+key,max_selections=100)
        if selected:
            cid=st.selectbox("出典の確認",selected,format_func=lambda k:fresh[k]["phrase"],key="mining_evidence:"+key)
            table([{"URL":docs[e["document_id"]]["url"],"文字位置":e["start"],"表現":docs[e["document_id"]]["text"][e["start"]:e["end"]]}
                   for e in fresh[cid]["evidence"]])
        existing=st.file_uploader("既存conversation.json（任意・完全一致の除外用）",type=["json"],key="mining_base:"+key)
        accepted=st.checkbox("選択候補を確認し、未承認データとして処理に追加します。",key="mining_promote:"+key)
        if st.button("Bronzeへ取り込む",disabled=not accepted or not selected,key="mining_promote"):
            path=promote(c.root,key,selected,True,json_obj(existing.getvalue()) if existing is not None else None)
            st.success("Bronzeを作成しました: "+short(path.parent.name)+"。Pipeline画面でクリーニングしてください。")
        st.caption("抽出順位はルールと頻度に基づく候補です。言語品質は未検証。出現記録数には原文の改訂版が含まれます。")
    except (ValueError,OSError,KeyError,TypeError):
        st.error("収集・抽出成果物を読み込めません。整合性を確認してください。")

def gold_panel(c):
    from dashboard.gold_service import prepare
    from pipeline.provider_import import json_obj
    st.subheader("公開候補の生成（ローカルのみ）")
    base=st.file_uploader("現在の公開データ conversation.json",type=["json"],key="gold_base")
    approvals={k:r for k,r in c.artifacts["reviews"].items() if r["decision"]=="approve"}
    selected=st.multiselect("追加する承認済み表現",list(approvals),format_func=lambda k:approvals[k]["candidate"]["phrase"]+" · "+short(k),key="gold_select")
    confirmed=st.checkbox("公開ベースが最新であること、選択した表現の権利・個人情報・承認内容を確認しました。",key="gold_confirm")
    if st.button("Gold候補を生成",disabled=base is None or not selected or not confirmed,key="gold_prepare"):
        try:
            path=prepare(c.root,json_obj(base.getvalue()),selected,True)
            st.success("ローカル候補を保存: "+short(path.parent.name)+"。再読み込みして確認してください。")
        except (ValueError,OSError,KeyError,TypeError):
            st.error("公開候補を生成できません。重複・レビュー競合・ベースの整合性を確認してください。")
    st.caption("公開・GitHubへのpush・マージは実行しません。合成デモを公開しないでください。")

def sources(c):
    st.header("Sources")
    collection_panel(c)
    st.divider()
    st.caption("保存済みスナップショットの一覧。取得済みのスナップショットを確認できます。")
    key=select_artifact(c.artifacts["bronze"],"入力スナップショット","source_snapshot")
    if key:
        payload=c.artifacts["bronze"][key]
        st.code(key,language=None)
        st.text("取得種別: "+str(payload["source"]).split(":")[0])
        table([{"シート":s["name"],"開始行":s["start_row"],"取得行数":len(s["rows"]),
                "非空行":sum(any(v is not None and str(v).strip() for v in row) for row in s["rows"])}
               for s in payload["sheets"]])
        st.caption("取得行数にはヘッダー・途中の空行を含みます。Sheets APIは末尾の空行を省略できます。")

def jobs_panel(c):
    st.subheader("実行管理")
    st.caption("ローカルワーカーが順番に実行します。別ターミナルで python -m dashboard.worker --workspace <専用ディレクトリ> を起動してください。")
    from dashboard.jobs import Store
    import sqlite3
    try:
        store=Store(c.root)
        stages={"クリーニング":"clean","翻訳アラインメント":"align","Embedding + 翻訳対応":"embed","ローカルLLM評価":"evaluate"}
        label=st.selectbox("実行する処理",list(stages),key="job_stage")
        stage=stages[label]
        layer={"clean":"bronze","embed":"bronze","align":"embedding","evaluate":"silver"}[stage]
        keyname={"clean":"snapshot_id","embed":"snapshot_id","align":"score_id","evaluate":"run_id"}[stage]
        selected=select_artifact(c.artifacts[layer],"処理対象","job_input_"+stage)
        params={keyname:selected}
        if stage in ("align","embed"):
            params["threshold"]=st.number_input("類似度閾値",min_value=0.0,max_value=1.0,value=0.65,step=0.05,key="job_threshold_"+stage)
        if stage=="evaluate":
            params["offset"]=st.number_input("開始位置（対象英文の0始まり）",min_value=0,value=0,step=1)
            params["limit"]=st.number_input("処理件数",min_value=1,max_value=100,value=10,step=1)
            st.caption("ワーカー側でローカルOllamaの設定が必要です。")
        if stage=="embed": st.caption("ワーカー側でローカルEmbeddingモデルの設定が必要です。")
        if st.button("ジョブを登録",disabled=selected is None,key="enqueue_job"):
            jid=store.enqueue(stage,params)
            st.success("キュー登録済み: "+short(jid))
        jobs=store.list()
        if not jobs:
            st.info("実行履歴はまだありません。")
            return
        st.caption("最新200件。完了はコマンドの終了コードに基づきます。言語品質の承認を意味しません。")
        from datetime import datetime
        def elapsed(j):
            if not j["started_at"]: return "—"
            end=datetime.fromisoformat(j["finished_at"]) if j["finished_at"] else datetime.now(datetime.fromisoformat(j["started_at"]).tzinfo)
            return f"{max(0,(end-datetime.fromisoformat(j['started_at'])).total_seconds()):.1f}秒"
        table([{"ID":short(j["id"]),"工程":j["stage"],"状態":j["state"],"登録UTC":j["created_at"],
                "所要時間":elapsed(j),"終了コード":j["exit_code"],"エラー":j["error"],"再試行元":short(j["retry_of"]) if j["retry_of"] else "—"} for j in jobs])
        lookup={j["id"]:j for j in jobs}
        jid=st.selectbox("実行詳細",list(lookup),format_func=short,key="job_detail")
        job=lookup[jid]
        st.json(job["params"])
        table(store.events(jid))
        if job["state"] in ("failed","interrupted"):
            if st.button("同じ入力で再実行",key="retry_job"):
                new=store.retry(jid)
                st.success("再試行登録済み: "+short(new))
        st.caption("進捗は観測済み成果物と状態イベントで表示します。実行中の割合は推定しません。上部の再読み込みボタンで更新してください。ログに元の英文・認証情報は保存しません。")
    except (OSError,ValueError,sqlite3.Error):
        st.error("ジョブの登録・読み込みに失敗しました。対象成果物や作業領域を確認してください。")

def pipeline(c):
    st.header("Pipeline")
    st.caption("処理ジョブの登録・状態確認と、成果物の整合性を表示します。")
    jobs_panel(c)
    st.divider()
    st.subheader("保存済み成果物")
    key=select_artifact(c.artifacts["silver"],"Silver実行","pipeline_run")
    if key:
        m=c.silver(key)["manifest"]
        st.code(key,language=None)
        st.text("Bronze参照: "+m["snapshot_id"])
        st.text("Bronzeの存在: "+("確認済み" if m["snapshot_id"] in c.artifacts["bronze"] else "未観測"))
        st.json({k:v for k,v in m.items() if k!="output_sha256"})
        table([{"ファイル":name,"SHA-256":hash_value} for name,hash_value in m["output_sha256"].items()])
    st.subheader("Embedding / alignment")
    table([{"ID":short(k),"入力":short(v["snapshot_id"]),"シート":v["sheet"],"英文":v["english_count"],"日本語":v["japanese_count"],
            "近傍候補":v["neighbors"]} for k,v in c.artifacts["embedding"].items()])
    key=select_artifact(c.artifacts["alignment"],"アラインメント成果物","alignment")
    if key:
        v=c.artifacts["alignment"][key]
        metric_row([("対応候補",len(v["matches"]),"未承認"),("行ずれ候補",sum(x["row_offset"]!=0 for x in v["matches"]),"元の行と異なる候補"),
                    ("未対応英文",len(v["unmatched_english_rows"]),"未対応の行"),("未対応日本語",len(v["unmatched_japanese_rows"]),"未対応の行")])
        st.caption(f"閾値: {v['threshold']} · 類似度は翻訳正解の確率ではありません。")
        table(v["matches"][:500])
        if len(v["matches"])>500: st.caption("先頭500件を表示。全件は元のproposals.jsonを確認してください。")

def quality(c):
    st.header("Data Quality")
    key=select_artifact(c.artifacts["silver"],"検査実行","quality_run")
    if not key: return
    run=c.silver(key)
    report=run["report"]
    metric_row([("対象行",report["records"],"行単位"),("指摘数",len(run["issues"]),"1行に複数の指摘が可能"),
                ("指摘行率",percent(report["issue_records"],report["records"]),"正誤を確定した割合ではありません")])
    st.text("辞書検査: "+report["spelling_check"])
    st.text("言語品質検証: "+report["linguistic_validation"])
    st.subheader("シートごとの完全性")
    table([{"シート":name,**stats} for name,stats in report["source_counts"].items()])
    st.caption("paired = 同一行に英文・日本語の値があること。翻訳の正しさを意味しません。語彙・議論テーマでは訳の欠損は必ずしも異常ではありません。")
    st.subheader("指摘の内訳")
    if report["issues"]:
        st.bar_chart(pd.DataFrame([{"種類":k,"件数":v} for k,v in report["issues"].items()]).set_index("種類"),horizontal=True)
    code=st.selectbox("指摘種別",["すべて"]+sorted(report["issues"]),key="issue_filter")
    record_map={r["record_id"]:r for r in run["records"]}
    selected=[i for i in run["issues"] if code=="すべて" or i["code"]==code]
    st.caption(f"{len(selected)}件の指摘。行を特定するためのIDと出典位置を表示。")
    table([{"ID":short(i["record_id"]),"シート":record_map[i["record_id"]]["source_ref"]["sheet"],
            "行":record_map[i["record_id"]]["source_ref"]["row"],"種類":i["code"],"重大度":i["severity"]} for i in selected[:500]])
    if len(selected)>500: st.caption("先頭500件を表示。種別フィルターまたは元のissues.jsonlで確認してください。")

def review_editor(c,run,key,q):
    from dashboard.review_service import submit,ReviewConflict
    from pipeline.__main__ import canonical,digest
    from pipeline.evaluate import CATEGORIES
    ev=q["evaluation"]
    expected=digest(canonical(ev))
    prefix="review:"+run+":"+expected+":"
    original=ev["result"]["candidate"]
    st.subheader("人間による最終確認")
    st.caption("原本・AI評価は変更しません。編集した候補だけを承認対象として保存します。")
    decision=st.radio("判断",["保留","承認","却下"],key=prefix+"decision",horizontal=True)
    if decision=="保留":
        st.info("保留中は決定を保存しません。未レビューのまま残ります。")
        return
    with st.form(prefix+"form"):
        candidate=None
        rights="not_approved"
        if decision=="承認":
            phrase=st.text_input("英語表現",value=original["phrase"],key=prefix+"phrase")
            meaning=st.text_area("日本語の意味",value=original["meaning"],key=prefix+"meaning")
            usage=st.text_area("使い方・ニュアンス",value=original["usage"],key=prefix+"usage")
            categories=sorted(CATEGORIES)
            category=st.selectbox("カテゴリー",categories,index=categories.index(original["category"]),key=prefix+"category")
            registers=["casual","neutral","polite"]
            register=st.selectbox("Register",registers,index=registers.index(original["register"]),key=prefix+"register")
            examples=[]
            for i,e in enumerate(original["examples"]):
                st.markdown(f"**対話例 {i+1}**")
                question=st.text_area("相手の発言",value=e["question"],key=prefix+f"question{i}")
                answer=st.text_area("応答（英文）",value=e["en"],key=prefix+f"answer{i}")
                ja=st.text_area("応答（日本語訳）",value=e["ja"],key=prefix+f"ja{i}")
                examples.append({"question":question,"en":answer,"ja":ja})
            candidate={"phrase":phrase,"meaning":meaning,"usage":usage,"category":category,"register":register,"examples":examples}
            rights=st.selectbox("公開権利",["not_approved","original","permission_confirmed","public_domain"],
                format_func=lambda x:{"not_approved":"未確認（承認不可）","original":"独自作成・権利確認済み","permission_confirmed":"利用許諾確認済み","public_domain":"パブリックドメイン確認済み"}[x],
                key=prefix+"rights")
            st.caption("出典、第三者の文章の転載、個人情報の有無も確認してください。")
        reviewer=st.text_input("レビュー担当者ID",key=prefix+"reviewer",max_chars=120)
        reason=st.text_area("判断理由・修正内容・権利確認の根拠",key=prefix+"reason",max_chars=4000)
        confirmed=st.checkbox("この判断と対象データを確認しました。",key=prefix+"confirm:"+decision)
        submitted=st.form_submit_button("承認を保存" if decision=="承認" else "却下を保存")
        if submitted:
            try:
                rid=submit(c.root,run,key,expected,"approve" if decision=="承認" else "reject",reviewer,reason,rights,candidate,confirmed)
            except ReviewConflict:
                st.error("既存判断との競合、入力変更、または不整合があります。再読み込みして確認してください。")
            except (ValueError,OSError,TypeError,KeyError):
                st.error("保存できません。必須項目、権利確認、確認チェック、対話例の内容を確認してください。")
            else:
                st.session_state["review_notice"]="レビューを保存しました: "+short(rid)
                st.rerun()

def review(c):
    st.header("Review Workspace")
    st.caption("元のSilverレコードとLLM候補を比較し、編集・承認・却下できます。公開は別工程です。")
    if notice:=st.session_state.pop("review_notice",None): st.success(notice)
    run=select_artifact(c.artifacts["silver"],"評価対象のSilver実行","review_run")
    if not run: return
    queue=c.review_queue(run)
    counts=Counter(q["state"] for q in queue)
    metric_row([(s,counts[s],"当該実行の評価ファイル単位") for s in ("未レビュー","承認済み","却下","判断競合")])
    state=st.selectbox("レビュー状態",["すべて","未レビュー","承認済み","却下","判断競合"],key="review_filter")
    queue=[q for q in queue if state=="すべて" or q["state"]==state]
    if not queue:
        st.info("一致する評価ファイルがありません。LLM評価前、または別の入力を評価した可能性があります。")
        return
    lookup={q["id"]:q for q in queue}
    key=st.selectbox("評価ファイル",list(lookup),format_func=lambda k:short(k)+" · "+lookup[k]["state"],key="review_item")
    q=lookup[key]
    r,e=q["record"],q["evaluation"]
    st.text(f"{r['source_ref']['sheet']} / 行 {r['source_ref']['row']}")
    meta=e["metadata"]
    if meta.get("mode")=="siwc_direct":
        st.text("評価元: ChatGPTプラン / API応答モデル: "+meta["model_label"])
        st.caption("応答ID: "+meta["response_id"])
    elif meta.get("mode")=="manual_import":
        st.text("評価元（申告）: "+meta["provider"]+" / "+meta["model_label"])
        st.caption("モデルの真正性は未検証。入力と出力の整合性のみ確認済み。")
    left,right=st.columns(2)
    with left:
        st.subheader("元データ")
        st.text(r["en"])
        st.text(r["ja"] or "日本語訳なし")
    with right:
        st.subheader("LLM提案")
        cand=e["result"]["candidate"]
        st.text(cand["phrase"])
        st.text(cand["meaning"])
        st.text(cand["usage"])
        st.text(cand["category"]+" / "+cand["register"])
    st.subheader("言語品質のモデル判定")
    table([{"項目":k,"判定":v} for k,v in e["result"]["checks"].items()])
    for note in e["result"]["issues"]: st.text(note)
    st.subheader("新規対話例")
    table(cand["examples"])
    st.caption("モデル判定と新規提案の言語品質は未保証。")
    if not q["reviews"]:
        review_editor(c,run,key,q)
    if q["reviews"]:
        st.subheader("保存済みレビュー")
        st.caption("判断は不変です。競合がある場合は公開せず調査してください。")
        for decision in q["reviews"]:
            st.text(decision["decision"]+" / "+decision["rights"])
            st.text(decision["reason"])
            st.text("担当者: "+decision["reviewer"]+" / UTC: "+decision.get("reviewed_at","未記録（旧形式）"))
            if decision["decision"]=="approve":
                st.text("承認された候補")
                st.json(decision["candidate"])
    st.caption("評価ファイルID: "+key)

def direct_chatgpt(c,preview,allow):
    """No network call until the user explicitly clicks a model refresh or send."""
    from pipeline import siwc_auth as auth,siwc_provider as provider
    from pipeline.provider_import import export_batch
    st.subheader("ChatGPTプランによる直接評価（試験実装）")
    st.caption("公式OAuth認証。対象プラン・利用許可が必要です。有料APIへの自動切替はありません。")
    try:
        directory=auth.config_dir()
        status=auth.active_status(directory)
    except (auth.AuthError,OSError,ValueError,KeyError,TypeError):
        st.error("ローカル認証設定を読み込めません。")
        return
    if not status or not status["connected"]:
        st.info("別ターミナルで python -m pipeline.siwc_auth login を実行し、公式ブラウザ認証後に再読み込みしてください。")
        return
    st.text("アクティブアカウント: "+(status["email"] or status["client_id"]))
    if not status["sharing"]:
        st.warning("ChatGPTプラン利用への同意がありません。直接評価はできません。")
        return
    client=status["client_id"]
    if st.button("利用可能なモデルを取得",key="siwc_models"):
        try:
            st.session_state["siwc_catalog"]={"client":client,"models":provider.models(directory,client)}
        except (auth.AuthError,OSError,ValueError,KeyError,TypeError):
            st.session_state.pop("siwc_catalog",None)
            st.error("モデル一覧を取得できません。再認証・プラン利用権限を確認してください。")
    cached=st.session_state.get("siwc_catalog",{})
    if cached.get("client")!=client or not cached.get("models"):
        st.caption("モデル一覧を取得してから選択してください。")
        return
    choices=cached["models"]
    model=st.selectbox("ChatGPTモデル",list(choices),format_func=lambda s:choices[s],key="siwc_model:"+client)
    bid=preview["batch_id"]
    consent=st.checkbox("このバッチをOpenAIへ送信し、選択したアカウントのChatGPTプラン利用枠を消費することを確認しました。",
                        key="siwc_send:"+client+":"+bid+":"+model)
    if len(preview["records"])>provider.LIMIT:
        st.info("初期版の直接評価は1回5件までです。最大件数を変更してください。")
    if st.button("ChatGPTで評価を実行",disabled=not allow or not consent or len(preview["records"])>provider.LIMIT,key="siwc_execute"):
        try:
            # Freeze exactly the previewed batch; a changed source must not be sent.
            from pipeline.provider_import import put
            from pipeline.__main__ import canonical
            # The request was derived from a verified Silver artifact and explicitly selected.
            receipt={"run_id":st.session_state["external_run"],"offset":st.session_state["external_offset"],
                     "limit":st.session_state["external_limit"],"batch":preview}
            put(c.root,"evaluation_batches",bid,"request.json",canonical(receipt))
            with st.spinner("ChatGPT評価を実行中"):
                paths=provider.evaluate_batch(c.root,directory,bid,model,client,True)
            st.success(f"{len(paths)}件の評価を保存しました。Review Workspaceを確認してください。")
        except auth.RequestError as exc:
            st.error("ChatGPT推論が完了しませんでした: "+str(exc))
            if exc.request_id: st.text("Request ID: "+exc.request_id)
            st.caption("利用枠・再認証・対応モデルを確認してください。自動再試行や別課金経路への切替はしません。")
        except (auth.AuthError,OSError,ValueError,TypeError,KeyError,AttributeError):
            st.error("直接評価を完了できませんでした。入力整合性、認証、応答形式を確認してください。")
    st.caption("アカウントの切替・ログアウトはCLIで行います。認証情報はワークスペースや画面に保存しません。")

def external_evaluation(c):
    from pipeline.provider_import import export_batch,import_results,json_obj,PROVIDERS,make_batch
    from pipeline.__main__ import canonical
    st.subheader("外部AI評価 / ローカルLLM不要")
    st.caption("JSONの手動取り込み、または明示的に許可したChatGPT直接評価を利用できます。")
    run=select_artifact(c.artifacts["silver"],"評価対象Silver実行","external_run")
    if not run: return
    a,b=st.columns(2)
    offset=a.number_input("開始位置",min_value=0,value=0,step=1,key="external_offset")
    limit=b.number_input("最大件数",min_value=1,max_value=50,value=10,step=1,key="external_limit")
    try:
        preview=make_batch(c.root,run,offset,limit)
    except (ValueError,OSError,KeyError):
        st.info("対象となる英文がありません。")
        return
    bid=preview["batch_id"]
    st.text("Batch ID: "+bid)
    st.caption(f"{len(preview['records'])}件。エクスポートには英文・訳・内容ハッシュが含まれます。")
    with st.expander("外部へ渡すデータの確認"):
        table(preview["records"])
    allow=st.checkbox("機密情報・個人情報・利用条件を確認し、この内容を外部サービスに渡してよいと判断しました。",key="transfer:"+bid)
    if st.button("評価依頼JSONを準備",disabled=not allow,key="external_export"):
        try:
            export_batch(c.root,run,offset,limit,True)
            st.session_state["external_batch"]=bid
        except (ValueError,OSError,KeyError):
            st.error("評価依頼を保存できません。")
    if st.session_state.get("external_batch")==bid and allow:
        st.download_button("評価依頼JSONをダウンロード",canonical(preview),file_name="evaluation-request.json",mime="application/json")
        st.caption("ChatGPT等でファイルを添付し、instructionsに従ってresponse JSONのみを返すよう依頼してください。")
    st.subheader("評価結果の取り込み")
    provider=st.selectbox("評価元",PROVIDERS,key="external_provider")
    model=st.text_input("モデル名（確認できない場合は unknown）",key="external_model",max_chars=120)
    uploaded=st.file_uploader("応答JSON",type=["json"],key="response:"+bid)
    confirm=st.checkbox("実際の評価元・モデル名・応答内容を確認しました。",key="provenance:"+bid)
    if st.button("評価結果を取り込む",disabled=uploaded is None or not confirm or not model.strip(),key="external_import"):
        try:
            paths=import_results(c.root,bid,json_obj(uploaded.getvalue()),provider,model,True)
            st.success(f"{len(paths)}件を取り込みました。Review Workspaceで確認してください。")
        except (ValueError,OSError,TypeError,KeyError,AttributeError):
            st.error("取り込みを拒否しました。依頼ID、レコードID、入力ハッシュ、件数、スキーマを確認してください。")
    st.caption("手動取り込みの評価元・モデル名は申告情報です。")
    st.divider()
    if st.checkbox("公式ChatGPT直接評価を利用する",key="enable_siwc"):
        direct_chatgpt(c,preview,allow)

def provider_comparison(c):
    from pipeline.experiment_compare import group_imports,label_template,save_comparison
    from pipeline.provider_import import load_batch,json_obj
    from pipeline.__main__ import canonical
    st.subheader("同一入力・同一人手ラベルでの比較")
    ids=sorted({e["metadata"]["batch_id"] for e in c.artifacts["evaluations"].values()
                if e["metadata"].get("mode") in ("manual_import","siwc_direct")})
    if not ids:
        st.info("外部AI評価の取り込み後に比較できます。")
        return
    bid=st.selectbox("比較対象バッチ",ids,format_func=short,key="compare_batch")
    try:
        batch=load_batch(c.root,bid)
        st.download_button("人手評価ラベルのテンプレート",canonical(label_template(batch)),file_name="human-labels.json",mime="application/json")
        groups=group_imports(c,bid)
        options={f"{p} / {m} / {h[:12]}":v for (p,m,h),v in groups.items()}
        selected=st.multiselect("比較する評価結果",list(options),default=list(options),key="compare_groups:"+bid)
        file=st.file_uploader("人間が確認したラベルJSON",type=["json"],key="labels:"+bid)
        if st.button("比較実験を保存",disabled=not selected or file is None,key="compare_save"):
            path=save_comparison(c.root,bid,json_obj(file.getvalue()),{s:options[s] for s in selected})
            st.session_state["comparison_id"]=path.parent.name
        # Saved reports are selected by exact content hash.
        from dashboard.catalog import safe_bytes,HASH
        from pipeline.__main__ import digest
        directory=c.root/"experiments"
        reports={}
        if directory.is_dir() and not directory.is_symlink():
            for folder in sorted(directory.iterdir()):
                if not HASH.fullmatch(folder.name): continue
                try:
                    report=json_obj(safe_bytes(c.root,folder/"comparison.json"))
                    if (digest(canonical(report))==folder.name and report["batch_id"]==bid and
                        digest(safe_bytes(c.root,folder/"labels.json"))==report["labels_sha256"]):
                        reports[folder.name]=report
                except (ValueError,OSError,KeyError,TypeError): continue
        key=select_artifact(reports,"保存済み比較実験","saved_comparison")
        if key:
            report=reports[key]
            st.caption(f"split: {report['split']} / {report['record_count']}件 / 人手ラベル {short(report['labels_sha256'])}")
            rows=[{"評価元":g["name"],"項目":k,**v} for g in report["groups"] for k,v in g["checks"].items()]
            table(rows)
            metric=st.selectbox("可視化する指標",["f1","precision","recall","coverage","accuracy_when_decided"],key="comparison_metric")
            if rows: st.bar_chart(pd.DataFrame(rows).pivot(index="項目",columns="評価元",values=metric))
            st.subheader("不一致・判断保留の分析")
            table([{"評価元":g["name"],**e} for g in report["groups"] for e in g["errors"]])
    except (ValueError,OSError,KeyError,TypeError,AttributeError):
        st.error("比較できません。バッチ、全件の評価結果、共通人手ラベルを確認してください。")
    st.caption("モデルの正答率ではなく、ソース文の品質問題検出を比較します。unknownは合格扱いしません。モデル名は申告情報です。")

def alignment_experiments(c):
    from pipeline.experiment_alignment import sweep
    from pipeline.provider_import import json_obj
    from pipeline.__main__ import canonical,digest
    from dashboard.catalog import HASH,safe_bytes
    st.subheader("翻訳アラインメントの比較・閾値探索")
    scores=c.artifacts["embedding"]
    if not scores:
        st.info("保存済み類似度行列が必要です。")
        return
    selected=st.multiselect("比較する類似度行列",list(scores),format_func=lambda k:short(k)+" / "+scores[k]["sheet"],key="sweep_matrices",max_selections=10)
    labels=st.file_uploader("翻訳対応の人手ラベルJSON",type=["json"],key="sweep_labels")
    thresholds=st.text_input("閾値（カンマ区切り）","0.50, 0.60, 0.65, 0.70, 0.80",key="sweep_threshold")
    if st.button("閾値比較を保存",disabled=not selected or labels is None,key="sweep_run"):
        try:
            path=sweep(c.root,selected,json_obj(labels.getvalue()),[float(x) for x in thresholds.split(",")])
            st.success("実験保存: "+short(path.parent.name))
        except (ValueError,OSError,KeyError,TypeError):
            st.error("同じ入力・人手ラベル・閾値の形式を確認してください。")
    reports={}
    directory=c.root/"alignment_experiments"
    if directory.is_dir() and not directory.is_symlink():
        for folder in sorted(directory.iterdir()):
            if not HASH.fullmatch(folder.name): continue
            try:
                report=json_obj(safe_bytes(c.root,folder/"report.json"))
                if digest(canonical(report))==folder.name and digest(safe_bytes(c.root,folder/"labels.json"))==report["labels_sha256"]:
                    reports[folder.name]=report
            except (ValueError,OSError,KeyError,TypeError): continue
    key=select_artifact(reports,"保存済み閾値実験","sweep_saved")
    if key:
        report=reports[key]
        st.caption("split: "+report["split"]+" / 共通ラベル "+short(report["labels_sha256"]))
        data=[{"類似度行列":short(r["score_id"]),**v} for r in report["reports"] for v in r["results"]]
        table(data)
        frame=pd.DataFrame([v for v in data if "threshold" in v])
        if not frame.empty:
            st.line_chart(frame.pivot(index="threshold",columns="類似度行列",values="f1"))
        st.caption("validationで閾値を選び、独立testで固定閾値を評価してください。testを見て閾値を選ばないこと。")

def experiments(c):
    st.header("Experiment Lab")
    external_evaluation(c)
    st.divider()
    provider_comparison(c)
    st.divider()
    alignment_experiments(c)
    st.divider()
    st.subheader("既存ベンチマーク")
    st.caption("保存されたベンチマークのみ。実データか合成データかは入力・ラベルの出典を確認してください。異なるsplitやラベルを無条件に比較しません。")
    key=select_artifact(c.artifacts["benchmarks"],"ベンチマーク成果物","benchmark")
    if not key: return
    b=c.artifacts["benchmarks"][key]
    st.text("split: "+b["split"])
    st.text("labels SHA-256: "+b["labels_sha256"])
    if "results" in b:
        st.caption(f"評価英文 {b['english_count']} 行 / 日本語 {b['japanese_count']} 行 / 正解対応 {b['reference_pairs']} 件")
        data=[{**r,"条件":r["method"]+(f" · {r['threshold']}" if "threshold" in r else "")} for r in b["results"]]
        table(data)
        if data:
            df=pd.DataFrame(data).set_index("条件")
            st.bar_chart(df[["precision","recall","f1"]])
    else:
        st.caption(f"評価ファイル数: {b['evaluations']}")
        table([{"項目":k,**v} for k,v in b["checks"].items()])
    st.caption("null / 空欄は分母ゼロなどによる未定義。0とは異なります。")

def releases(c):
    st.header("Releases")
    gold_panel(c)
    st.divider()
    st.caption("ローカルで生成したGold公開候補。GitHubへの公開状態ではありません。")
    key=select_artifact(c.artifacts["gold"],"Gold候補","gold")
    if not key: return
    artifact=c.artifacts["gold"][key]
    m,col=artifact["manifest"],artifact["collection"]
    metric_row([("候補内の表現",len(col["records"]),"ベースを含む総数"),("追加表現",m["added"],"今回の追加分")])
    st.text("公開候補 SHA-256: "+m["public_sha256"])
    st.text("ベース SHA-256: "+m["base_sha256"])
    ids={a["expression_id"] for a in m["audit"]}
    table([{"ID":r["id"],"表現":r["phrase"],"カテゴリー":r["category"]} for r in col["records"] if r["id"] in ids])
    st.warning("公開前に差分・権利・レビュー結果を別途確認してください。この画面から公開は行いません。")

def main():
    st.set_page_config(page_title="Expression Lab",layout="wide")
    st.sidebar.title("Expression Lab")
    st.sidebar.caption("LOCAL / CONTROL CENTER")
    page=st.sidebar.radio("管理画面",PAGES)
    st.sidebar.button("成果物を再読み込み")
    root=os.environ.get("EXPRESSION_LAB_WORKSPACE")
    if not root:
        st.title("Expression Lab")
        st.info("専用の非公開作業ディレクトリを設定して起動してください。docs/dashboard.mdを参照。")
        return
    try:
        catalog=scan(root)
    except (OSError,ValueError):
        st.error("作業ディレクトリを読み込めません。リポジトリ外の既存の専用ディレクトリを指定してください。")
        return
    if any(s["source"]=="synthetic" for s in catalog.artifacts["bronze"].values()):
        st.warning("合成デモを含む作業領域です。モデルの実測性能・実データの収集状況ではありません。")
    if catalog.errors:
        st.warning(f"{len(catalog.errors)} 件の不完全・不整合な成果物を除外しました。")
        with st.expander("除外の概要"):
            table(catalog.errors)
    if not any(catalog.artifacts.values()):
        st.info("検証済み成果物はまだありません。パイプラインを実行すると表示されます。")
    dict(zip(PAGES,(overview,sources,pipeline,quality,review,experiments,releases)))[page](catalog)

main()
