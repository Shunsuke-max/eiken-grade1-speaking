import assert from "node:assert/strict";
import {features,decodeWav,GROUPS} from "./pronunciation-benchmark-features.mjs";
const wav=Buffer.alloc(48);wav.write("RIFF",0);wav.writeUInt32LE(40,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(4,40);wav.writeInt16LE(-32768,44);wav.writeInt16LE(16384,46);
assert.deepEqual([...decodeWav(wav)],[-1,.5]);assert.throws(()=>decodeWav(wav.subarray(0,47)));
const a=features({agreement:80,expectedCount:5,observedCount:4,substitutions:1,deletions:0,insertions:0});
assert.equal(a.agreement,.8);assert.equal(a.substitutionRate,.2);assert.equal(a.marginMean,null);assert.equal(a.pitchRangeSemitones,null);assert.deepEqual(Object.keys(a),Object.values(GROUPS).flat());
console.log("Benchmark feature and WAV fixture tests passed");
