import test from "node:test";
import assert from "node:assert/strict";
import { configure, modes } from "../src/voice/catalog.js";
import { readProfile, rate, suggest } from "../src/voice/profile.js";
import { Timing, FRAME } from "../src/voice/timing.js";

test("suggestions stay within mode and never change participants, API model or consent", () => {
  const c = configure({mode:"pitch", learning:"device", bots:["mira","sol"]});
  const p = {};
  const before = structuredClone(c);
  assert.equal(suggest(c,p).bot, "sol");
  rate(c,p,"sol",false);
  rate(c,p,"mira",true);
  assert.equal(suggest(c,p).bot, "mira");
  assert.deepEqual(c, before);
  assert.equal(suggest({...c, mode:"interview"},p).bot,"iris");
  assert.equal(suggest({...c, learning:"off"},p).bot,"sol");
  assert.equal(suggest({...c, learning:"paused"},p).bot,"mira");
  assert.throws(() => rate({...c,learning:"paused"},p,"sol",true));
  assert.deepEqual(readProfile({...p,pitch:{...p.pitch,transcript:"secret"}}),p);
  assert.throws(() => readProfile({pitch:{ratings:{sol:[1,-1]}}}));
  assert.throws(() => readProfile(JSON.parse('{"__proto__":{}}')));
});

test("reject unsupported settings and duplicate voices", () => {
  assert.equal(Object.keys(modes).length,8);
  for (const invalid of [{bots:[]}, {bots:["sol","sol"]}, {mode:"constructor"}, {model:"text"},
    {bots:["sol","mira"],voices:{mira:"cedar"}}, {speed:NaN},{threshold:0},{silenceMs:100},{key:"secret"}])
    assert.throws(() => configure(invalid));
});

test("adaptive gate keeps pre-roll, learns a mid-sentence pause and commits once after trailing silence", () => {
  const gate = new Timing(configure({learning:"device"}));
  const actions = [];
  const room = {begin:()=>actions.push("start"), append:()=>actions.push("audio"), commit:()=>actions.push("end")};
  const feed = (amplitude,n) => { for(let i=0;i<n;i++) gate.push(new Int16Array(FRAME).fill(amplitude),room); };
  feed(10,24); feed(6000,2); feed(0,15);
  assert.equal(actions.length,0);
  feed(3000,12); feed(0,20); feed(3200,16);
  assert.ok(gate.pause>600);
  assert.equal(actions[0],"start");
  assert.equal(actions.length,56);
  feed(0,110);
  assert.equal(actions.at(-1),"end");
  assert.equal(actions.filter(a=>a==="end").length,1);
  const frozen = new Timing(configure({learning:"paused"}), gate.model);
  frozen.interrupted();
  frozen.finished();
  assert.deepEqual(frozen.model,gate.model);
  assert.equal(new Timing(configure(),gate.model).pause,600);
});
