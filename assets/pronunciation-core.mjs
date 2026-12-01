export const PHONES = new Set("AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH".split(" "));
export function decode(data, frames, labels, blank) {
  const result=[];let previous=-1;
  for(let t=0;t<frames;t++){
    let best=0;for(let j=1;j<labels.length;j++)if(data[t*labels.length+j]>data[t*labels.length+best])best=j;
    if(best!==previous && best!==blank && PHONES.has(labels[best]))result.push(labels[best]);
    previous=best;
  }
  return result;
}
export function align(expected, actual) {
  const n=expected.length,m=actual.length,d=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=0;i<=n;i++)d[i][0]=i;for(let j=0;j<=m;j++)d[0][j]=j;
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++)d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+Number(expected[i-1]!==actual[j-1]));
  const matches=Array(n).fill(null);let i=n,j=m,insertions=0;
  while(i||j){
    if(i&&j&&d[i][j]===d[i-1][j-1]+Number(expected[i-1]!==actual[j-1])){matches[--i]=actual[--j];}
    else if(i&&d[i][j]===d[i-1][j]+1){i--;}
    else{j--;insertions++;}
  }
  return {matches,insertions,distance:d[n][m],agreement:Math.max(0,Math.round(100*(1-d[n][m]/Math.max(1,n))))};
}
export function reference(text, dictionary){
  if(/[0-9]/.test(text))throw Error("数字を含む英文は未対応です。");
  const words=text.toLowerCase().replace(/[’‘]/g,"'").match(/[a-z]+(?:'[a-z]+)*/g)||[];
  if(!words.length)throw Error("評価できる英文がありません。");
  return words.map(word=>{
    const value=Object.hasOwn(dictionary,word)?dictionary[word]:null;
    if(typeof value!=="string")throw Error("発音辞書にない単語: "+word);
    const phones=value.trim().split(/\s+/).map(p=>p.replace(/[012]$/,""));
    if(!phones.length||phones.some(p=>!PHONES.has(p)))throw Error("未対応の音素: "+word);
    return {word,phones};
  });
}
export function prepare(samples){
  if(samples.length<4800||samples.length>480000)throw Error("0.3〜30秒の音声を録音してください。");
  let sum=0,sq=0,clipped=0;for(const x of samples){if(!Number.isFinite(x))throw Error("音声データが不正です。");sum+=x;sq+=x*x;if(Math.abs(x)>=.99)clipped++;}
  const mean=sum/samples.length,sd=Math.sqrt(Math.max(0,sq/samples.length-mean*mean));
  if(sd<.003)throw Error("音声が小さすぎます。マイクを確認してください。");
  if(clipped/samples.length>.05)throw Error("音割れしています。マイクから少し離れてください。");
  return Float32Array.from(samples,x=>(x-mean)/Math.max(sd,1e-7));
}
