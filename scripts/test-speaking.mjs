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
console.log('Speaking lesson schema, recall, filtering and storage checks passed.');
