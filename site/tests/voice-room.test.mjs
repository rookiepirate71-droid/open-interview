import assert from "node:assert/strict";
import test from "node:test";
import { Room, encode, decode, connect } from "../src/voice/room.js";
import { FRAME } from "../src/voice/timing.js";

const samples = new Int16Array(FRAME).fill(900);
const pcm = encode(new Uint8Array(samples.buffer));
async function setup(t, options = {}, profile = {}) {
  const sockets = [], events = [];
  function socket(model, key) {
    const ws = {
      model, key, readyState:1, bufferedAmount:0, sent:[],
      close() { this.readyState = 3; },
      send(data) { this.sent.push(JSON.parse(data)); },
      inbound(e) { this.onmessage?.({data:JSON.stringify(e)}); },
      types(type) { return this.sent.filter(e => e.type === type); },
      answer(n, done = true) {
        const response = {id:"call" + n, metadata:{turn:String(n)}, status:"completed"};
        this.inbound({type:"response.created",response});
        this.inbound({type:"response.output_audio.delta",response_id:response.id,item_id:"msg",delta:pcm});
        this.inbound({type:"response.output_audio_transcript.done",response_id:response.id,transcript:"Hello"});
        if (done) this.inbound({type:"response.done",response});
      },
    };
    sockets.push(ws);
    return ws;
  }
  const room = new Room({turns:"manual", ...options}, e => events.push(e), {socket, profile});
  t.after(() => room.close());
  await room.start(async (_, id) => id, true);
  for (const ws of sockets) {
    assert.equal(room.phase,"connecting");
    ws.inbound({type:"session.created"});
    const session = ws.sent.at(-1).session;
    assert.equal(session.audio.input.turn_detection,null);
    assert.equal(session.audio.input.format.rate,24000);
    assert.deepEqual(session.output_modalities,["audio"]);
    ws.inbound({type:"session.updated",session});
  }
  assert.equal(room.phase,"listening");
  function talk() {
    room.begin();
    for (let i = 0; i < 6; i++) room.frame(samples);
    room.commit();
  }
  return {room, sockets, events, talk};
}

test("one paid response per bot, in play order, with rotating first speaker", async t => {
  const {room, sockets:[a,b,c], events, talk} = await setup(t,{bots:["mira","sol","iris"],captions:true});
  assert.deepEqual([a,b,c].map(s => s.sent[0].session.audio.output.voice),["marin","cedar","coral"]);
  talk();
  for (const ws of [a,b,c]) {
    assert.equal(ws.types("input_audio_buffer.append").length,6);
    assert.equal(ws.types("input_audio_buffer.commit").length,1);
  }
  a.answer(1);
  assert.equal(b.types("response.create").length,0);
  assert.throws(() => room.played(1,FRAME+1));
  room.played(1,FRAME);
  assert.equal(b.types("conversation.item.create")[0].item.content[0].audio,pcm);
  assert.match(b.types("response.create")[0].response.instructions,/Mira/);
  b.answer(2);
  room.played(2,FRAME);
  c.answer(3);
  assert.equal(room.state().speaker,"iris");
  room.played(3,FRAME);
  assert.equal(room.phase,"listening");
  assert.deepEqual(events.filter(e=>e.event==="caption").map(e=>e.bot),["mira","sol","iris"]);
  assert.equal(events.filter(e=>e.event==="drain").length,3);
  for (const ws of [a,b,c]) assert.equal(ws.types("response.create").length,1);
  talk();
  assert.equal(room.state().speaker,"sol");
});

test("barge-in cancels the group and shares only the portion already heard",async t=>{
  const {room,sockets:[a,b],events,talk} = await setup(t,{bots:["mira","sol"]});
  talk();
  a.answer(1,false);
  room.played(1,240);
  room.begin();
  assert.equal(room.phase,"recording");
  assert.equal(a.types("response.cancel").length,1);
  assert.equal(a.types("conversation.item.truncate")[0].audio_end_ms,10);
  assert.equal(decode(b.types("conversation.item.create")[0].item.content[0].audio).length,480);
  a.inbound({type:"response.output_audio.delta",response_id:"call1",item_id:"msg",delta:pcm});
  room.played(1,FRAME);
  assert.equal(b.types("response.create").length,0);
  assert.equal(events.filter(e=>e.event==="audio").length,1);
  assert.ok(!events.some(e=>e.event==="caption"));
  room.mute(true);
  room.frame(samples);
  assert.equal(a.sent.at(-1).type,"input_audio_buffer.clear");
  assert.throws(()=>room.begin());
});

test("muting before commit and stopping during connect discard pending input",async t=>{
  const {room,sockets:[ws],talk} = await setup(t);
  room.begin();
  room.frame(samples);
  room.mute(true);
  assert.equal(ws.types("input_audio_buffer.commit").length,0);
  room.mute(false);
  talk();
  room.interrupt();
  ws.answer(1);
  assert.equal(ws.types("response.cancel").length,1);
  assert.equal(room.phase,"listening");
  const pending = Promise.withResolvers();
  let attempts=0;
  const cold = new Room({},()=>{}, {socket:()=>attempts++});
  await assert.rejects(cold.start(()=>{attempts++;}), /Approve/);
  const p = cold.start(()=>pending.promise,true);
  cold.close();
  pending.resolve("ek_temporary");
  await p;
  assert.equal(attempts,0);
});

test("automatic speech works with session-only learning and cannot write to device",async t=>{
  const saved = {};
  const {room,sockets:[a]} = await setup(t,{turns:"auto",learning:"session"},saved);
  for (let i=0;i<9;i++) room.frame(samples);
  for (let i=0;i<31;i++) room.frame(new Int16Array(FRAME));
  assert.equal(a.types("input_audio_buffer.commit").length,1);
  assert.equal(room.profile.free_conversation.timing.turns,1);
  assert.deepEqual(saved,{});
});

test("reject invalid PCM, standard keys, provider errors and oversized backlogs", async t=>{
  for (const s of ["","123","YQ==","___A",pcm+pcm]) assert.throws(()=>decode(s,FRAME*2));
  assert.throws(()=>connect("gpt-realtime","sk_example"),/short-lived/);
  const {room,sockets:[a],events} = await setup(t);
  a.inbound({type:"error",error:{message:"private material"}});
  assert.equal(room.phase,"closed");
  assert.equal(a.readyState,3);
  assert.ok(!JSON.stringify(events).includes("private material"));
  const b = await setup(t);
  b.sockets[0].bufferedAmount=3e6;
  assert.throws(b.talk);
  assert.equal(b.room.phase,"closed");
});
