import assert from "node:assert/strict";
import test from "node:test";
import { FRAME, measure, initial, Timing } from "../src/voice/timing.js";
import { TurnSignal, closest, teach, readLabels } from "../src/voice/acoustics.js";
import { configure } from "../src/voice/catalog.js";
import { clearMood, readProfile } from "../src/voice/profile.js";

const tone=level=>Int16Array.from({length:FRAME},(_,i)=>Math.round(level*Math.sin(i*Math.PI/12)));

test("measure clean speech, exclude trailing silence and reject clipped or flat examples",()=>{
  const a=new TurnSignal();
  const feed=(level,count)=>{for(let i=0;i<count;i++) a.add(measure(tone(level)),-50);};
  feed(0,4);
  feed(8000,16);
  feed(0,5);
  feed(4000,13);
  assert.equal(a.features(),null);
  feed(4000,1);
  feed(0,12);
  assert.deepEqual(a.summary(),{frames:51,voicedMs:600,clippedFrames:0,longestPauseMs:100,levelDb:-18});
  const f=a.features();
  assert.ok(f.every(n=>n>=0 && n<=1));
  assert.ok(Math.abs(f[2]-5/35)<1e-8);
  a.add(measure(new Int16Array(FRAME).fill(32767)),-50);
  assert.equal(a.summary().clippedFrames,1);
  assert.equal(a.features(),null);
  const b=new TurnSignal();
  for (let i=0;i<40;i++) b.add(measure(new Int16Array(FRAME).fill(1800)),-50);
  assert.equal(b.summary().levelDb,null);
  assert.equal(b.features(),null);
});

test("clipping cannot shift the learned loudness or turn off transport",()=>{
  let frames=0;
  const gate=new Timing(configure({learning:"session"}));
  for(let i=0;i<40;i++) gate.push(new Int16Array(FRAME).fill(-32768),{
    begin(){},append(){frames++;},commit(){assert.fail("unexpected commit");}
  });
  assert.equal(gate.model.speech,initial().speech);
  assert.equal(frames,40);
});

test("centroids abstain for sparse, ambiguous and distant examples",()=>{
  const data={};
  const a=[.2,.2,.2], b=[.6,.2,.2];
  for (let i=0;i<3;i++) teach(data,"calm",a);
  assert.equal(closest(data,a),null);
  for(let i=0;i<2;i++) teach(data,"focused",b);
  assert.equal(closest(data,a),null);
  teach(data,"focused",b);
  assert.equal(closest(data,a),"calm");
  assert.equal(closest(data,[.6,.2,.24]),"focused");
  assert.equal(closest(data,[.4,.2,.2]),null);
  assert.equal(closest(data,[.99,.8,.5]),null);
  assert.equal(closest(data,null),null);
  teach(data,"calm",[.4,.2,.2]);
  assert.equal(data.calm.center[0],.25);
});

test("only bounded model numbers survive storage and deleting a model leaves ratings intact",()=>{
  assert.throws(()=>configure({mood:"personal"}));
  assert.throws(()=>configure({mood:"guess",learning:"device"}));
  assert.equal(configure().mood,"off");
  const p={pitch:{ratings:{sol:[1,0]},timing:initial(),mood:{
    energized:{count:3,center:[.3,.2,.1],audio:"secret",notes:"secret"}}}};
  const saved=readProfile(p);
  assert.ok(!JSON.stringify(saved).includes("secret"));
  const bad=[{x:{}},{calm:{count:1,center:[0,1,2]}},{calm:{count:-1,center:[0,1,0]}},
    {calm:{count:1,center:[0,1,NaN]}},[],JSON.parse('{"__proto__":{}}')];
  for(const data of bad) assert.throws(()=>readLabels(data));
  clearMood(saved);
  assert.deepEqual(saved.pitch,{ratings:{sol:[1,0]},timing:initial()});
  assert.equal(p.pitch.mood.energized.count,3);
});
