import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const isText=s=>typeof s==='string'&&s.trim().length>0;
for(const name of ['eiken','conversation']){
 const data=JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
 assert.equal(data.schemaVersion,1);assert.equal(data.collection,name);
 const cats=new Set(data.categories.map(c=>c.id)),ids=new Set();
 assert.equal(cats.size,data.categories.length);assert(data.categories.every(c=>isText(c.id)&&isText(c.label)));
 let examples=0;
 for(const r of data.records){
  assert(isText(r.id)&&!ids.has(r.id));ids.add(r.id);assert(cats.has(r.category));assert(isText(r.phrase)&&isText(r.meaning));
  assert(Array.isArray(r.examples)&&r.examples.length>0);
  for(const e of r.examples){assert(isText(e.en)&&isText(e.ja));if(e.question!==undefined)assert(isText(e.question));if(e.highlights)assert(e.highlights.every(h=>isText(h)&&e.en.includes(h)));examples++;}
  if(name==='conversation'){assert(['casual','neutral','polite'].includes(r.register));assert(isText(r.usage));assert(r.practice&&['cue','partner','answer'].every(k=>isText(r.practice[k])));assert(r.examples.some(e=>e.question===r.practice.partner&&e.en===r.practice.answer));}
 }
 if(name==='eiken'){assert.equal(ids.size,300);assert.equal(examples,900);assert.equal(cats.size,30);assert.equal(data.records.filter(r=>r.priority).length,30);assert(data.records.every(r=>r.examples.length===3));}
 else {assert(ids.size>=48);assert(cats.size>=8);}
 console.log(name+': '+ids.size+' expressions, '+examples+' examples, '+cats.size+' categories');
}
