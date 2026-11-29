/* All records are invented solely for the public demo. */
window.EXPRESSION_DEMO=Object.freeze({
  documents:[
    {title:"A project discussion",type:"Article (synthetic)",source:"Demo A",text:"We need to figure out the cause. One possibility is that the input changed."},
    {title:"A team conversation",type:"Transcript (synthetic)",source:"Demo B",text:"Good point. Let's figure out the next step and reach a consensus."},
    {title:"A research meeting",type:"Transcript (synthetic)",source:"Demo C",text:"We should draw a conclusion only after checking the evidence."}
  ],
  candidates:[
    {id:"demo-001",phrase:"figure out",meaning:"理解する・解明する",usage:"原因や解決策を見つける。",source:"Demo A / Demo B",frequency:2,category:"句動詞",original:"figure out",originalJa:"",issue:"日本語訳なし"},
    {id:"demo-002",phrase:"good point",meaning:"いい指摘ですね",usage:"相手の指摘を肯定する。",source:"Demo B",frequency:1,category:"相づち",original:"Good point.",originalJa:"いい点。",issue:"訳の自然さ"},
    {id:"demo-003",phrase:"draw a conclusion",meaning:"結論を導く",usage:"証拠や観察に基づき結論を述べる。",source:"Demo C",frequency:1,category:"コロケーション",original:"draw a conclusion",originalJa:"結論を描く",issue:"翻訳の不一致"},
    {id:"demo-004",phrase:"continuum",meaning:"連続体",usage:"連続的に変化するものを表す。",source:"Demo vocabulary",frequency:1,category:"語彙",original:"continnum",originalJa:"連続体",issue:"スペルミス（合成例）"}
  ],
  steps:[["Acquisition","原文の取得"],["Mining","表現候補の抽出"],["Bronze / Silver","保存・正規化"],["Evaluation","品質評価"],["Human Review","人間による判断"],["Gold","公開候補"]],
  thresholds:[{t:0.5,p:0.67,r:1,f:0.8,b:0.67},{t:0.6,p:0.75,r:0.9,f:0.818,b:0.74},{t:0.65,p:0.9,r:0.9,f:0.9,b:0.8},{t:0.7,p:0.9,r:0.8,f:0.847,b:0.77},{t:0.8,p:1,r:0.6,f:0.75,b:0.65}]
});
