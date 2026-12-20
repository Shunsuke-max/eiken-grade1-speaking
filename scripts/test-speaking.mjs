import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import core from '../assets/speaking-core.js';
const data=JSON.parse(readFileSync(new URL('../data/speaking.json',import.meta.url),'utf8'));
assert.equal(core.validate(data),data);
assert(data.lessons.some(l=>l.collection==='authentic'));
assert(data.lessons.some(l=>l.collection==='scientific'));
for(const lesson of data.lessons){
 const masked=core.mask(lesson.script.join(" "),lesson.cloze);
 assert(masked.includes('________'));
 for(const phrase of lesson.cloze)assert(!masked.includes(phrase));
}
const bad=structuredClone(data);bad.lessons[0].source.start=-1;assert.throws(()=>core.validate(bad));
const duplicate=structuredClone(data);duplicate.lessons.push(duplicate.lessons[0]);assert.throws(()=>core.validate(duplicate));
const invalid=structuredClone(data);invalid.lessons[0].source.transcript="javascript:alert(1)";assert.throws(()=>core.validate(invalid));
assert.equal(core.formatTime(2629),'43:49');
assert(core.matches(data.lessons[0],'AlphaFold','authentic','biology'));
assert(!core.matches(data.lessons[0],'AlphaFold','scientific','biology'));
assert.deepEqual(Object.keys(core.restore({'speaking:a001':{due:5,reviews:1,interval:1},'eiken:001':{due:5,reviews:1,interval:1},'speaking:s001':{due:NaN}})),['speaking:a001']);
// Recitation helpers
for(const lesson of data.lessons){
 const parts=lesson.script.flatMap(p=>core.clozeParts(p,lesson.cloze));
 assert(parts.some(p=>p.type==='blank'));
 const reconstructed=parts.map(p=>p.value).join('');
 assert.equal(reconstructed,lesson.script.join(''));
 const sents=core.splitSentences(lesson.script);
 assert(sents.length>=lesson.script.length);
}
const init=core.toInitials("I think it's a starting point, AlphaFold!");
assert(init.startsWith("I t____ i_'s a s_____ p____, A_____!"));
const exact=core.compareScript(data.lessons[0].script.join(" "),data.lessons[0].script.join(" "),data.lessons[0].expressions);
assert.equal(exact.accuracy,100);
assert.equal(exact.matched,exact.total);
assert(exact.expressionHits.every(h=>h.hit));
const partial=core.compareScript(
 "It gives us a starting point rather than a complete picture.",
 "It gives us a very starting point.",
 [{en:"a starting point rather than a complete picture",ja:"x",example:"y"}]
);
assert(partial.accuracy>0&&partial.accuracy<100);
assert(partial.ops.some(o=>o.type==='miss'));
assert(partial.ops.some(o=>o.type==='extra'&&o.word==='very'));
assert.equal(partial.expressionHits[0].hit,false);
const restoredProg=core.restoreProgress({
 a001:{bestAccuracy:88,highestMode:'initials',checks:2},
 bad:{bestAccuracy:50,highestMode:'recall',checks:1},
 s001:{bestAccuracy:150,highestMode:'invalid',checks:-1}
});
assert.deepEqual(Object.keys(restoredProg),['a001']);
assert.deepEqual(restoredProg.a001,{bestAccuracy:88,highestMode:'initials',checks:2});
console.log('Speaking lesson schema, recall, recitation, filtering and storage checks passed.');
