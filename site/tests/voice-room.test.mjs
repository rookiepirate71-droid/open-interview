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
  const u=room.state().usage;
  assert.equal(u.inputSamples,40*FRAME);
  assert.equal(u.committedSamples,39*FRAME);
  assert.equal(u.sentSamples,u.committedSamples);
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

test("only successful sends count when one socket stalls",async t=>{
  const {room,sockets:[,b],events}=await setup(t,{bots:["mira","iris"]});
  b.bufferedAmount=3e6;
  room.begin();
  assert.throws(()=>room.frame(samples));
  const u=events.at(-1).usage;
  assert.equal(u.inputSamples,FRAME);
  assert.equal(u.sentSamples,FRAME);
  assert.equal(u.turns,0);
  assert.equal(u.requests,0);
});

test("count input once, transport per peer and playback by acknowledged deltas", async t=>{
  const {room,sockets:[a,b,c],talk,events}=await setup(t,{bots:["mira","sol","iris"]});
  room.begin();
  room.frame(samples);
  room.commit(); // too short
  room.begin();
  room.frame(samples);
  room.mute(true);
  room.frame(samples);
  room.mute(false);
  talk();
  a.answer(1,false);
  room.played(1,120);
  room.played(1,120);
  assert.throws(()=>room.played(1,119));
  room.played(1,FRAME);
  const done={type:"response.done",response:{id:"call1",status:"completed",
    usage:{input_tokens:40,output_tokens:10,total_tokens:50,input_token_details:{cached_tokens:20}}}};
  a.inbound(done); // all playback acknowledged before the drain event
  a.inbound(done);
  assert.equal(room.state().speaker,"sol");
  b.answer(2);
  room.played(2,FRAME);
  c.answer(3);
  room.played(3,FRAME);
  const usage=room.state().usage;
  assert.deepEqual(usage,{
    turns:1, replies:3, interruptions:0, requests:3,
    inputSamples:FRAME*8, committedSamples:FRAME*6, sentSamples:FRAME*8*3, sharedSamples:FRAME*6,
    outputSamples:FRAME*3, playedSamples:FRAME*3,
    reports:1, missingReports:2, inputTokens:40, outputTokens:10, totalTokens:50,
  });
  usage.turns=900;
  room.close();
  assert.equal(events.at(-1).usage.turns,1);
  assert.equal(events.at(-1).usage.totalTokens,50);
});

test("a cut saves immediately and late cancellation usage counts once without replaying audio",async t=>{
  const saved={};
  const {room,sockets:[a,b],talk,events}=await setup(t,{bots:["mira","sol"],learning:"device"},saved);
  talk();
  a.answer(1,false);
  room.played(1,240);
  room.interrupt();
  room.interrupt();
  assert.equal(saved.free_conversation.timing.interruptions,1);
  assert.equal(events.filter(e=>e.event==="learned").at(-1).interruptions,1);
  assert.equal(room.state().usage.totalTokens,null);
  const late = {type:"response.done",response:{id:"call1",status:"cancelled",
    usage:{input_tokens:5,output_tokens:2,total_tokens:7}}};
  b.inbound(late);
  assert.equal(room.state().usage.reports,0);
  a.inbound(late);
  a.inbound(late);
  room.played(1,FRAME);
  const u=room.state().usage;
  assert.equal(u.turns,1);
  assert.equal(u.replies,0);
  assert.equal(u.sharedSamples,240);
  assert.equal(u.playedSamples,240);
  assert.equal(u.interruptions,1);
  assert.equal(u.requests,1);
  assert.equal(u.reports,1);
  assert.equal(u.totalTokens,7);
  assert.equal(b.types("response.create").length,0);
});

test("usage survives a failed response and ignores invalid totals and unknown IDs",async t=>{
  const {room,sockets:[a],talk,events}=await setup(t);
  talk();
  a.answer(1,false);
  a.inbound({type:"response.done",response:{id:"other",status:"completed",
    usage:{input_tokens:6,output_tokens:8,total_tokens:14}}});
  a.inbound({type:"response.done",response:{id:"call1",status:"failed",
    usage:{input_tokens:6,output_tokens:1,total_tokens:7}}});
  assert.equal(room.phase,"closed");
  assert.equal(events.at(-1).usage.totalTokens,7);
  const bad=await setup(t);
  bad.talk();
  bad.sockets[0].answer(1,false);
  bad.sockets[0].inbound({type:"response.done",response:{id:"call1",status:"completed",
    usage:{input_tokens:-1,output_tokens:1,total_tokens:0}}});
  assert.equal(bad.room.state().usage.missingReports,1);
  assert.equal(bad.room.state().usage.inputTokens,null);
  assert.equal(bad.room.state().usage.totalTokens,null);
});

test("learn only once from the latest speaker-confirmed turn, never from bot audio",async t=>{
  const saved={};
  const {room,sockets:[ws]}=await setup(t,{mood:"personal",learning:"device"},saved);
  function talk(level) {
    const frame=Int16Array.from({length:FRAME},(_,i)=>Math.round(level*Math.sin(i*Math.PI/12)));
    room.begin();
    for(let i=0;i<32;i++) room.frame(frame);
    room.commit();
    const n=room.turn;
    ws.answer(n);
    room.played(n,FRAME);
    return n;
  }
  for(const [level,label] of [[800,"calm"],[18000,"energized"]]) {
    for(let i=0;i<3;i++) {
      const n=talk(level);
      assert.throws(()=>room.label(n,label,false));
      assert.throws(()=>room.label(n-1,label,true));
      assert.throws(()=>room.label(n,"unknown",true));
      assert.equal(room.label(n,label,true).trained,true);
      assert.throws(()=>room.label(n,label,true));
    }
  }
  talk(800);
  const last=room.state().lastTurn;
  assert.equal(last.match,"calm");
  assert.equal(last.voicedMs,640);
  assert.equal(saved.free_conversation.mood.calm.count,3);
  assert.doesNotMatch(JSON.stringify(ws.sent),/energized|calm|mood|clippedFrames/);
  room.begin();
  assert.equal(room.state().lastTurn,null);
  assert.throws(()=>room.label(last.turn,"calm",true));
  room.close();
  assert.equal(room.state().lastTurn,null);
  assert.equal(room.example,null);
  const original=structuredClone(saved);
  const paused=await setup(t,{mood:"personal",learning:"paused"},saved);
  paused.talk();
  assert.equal(paused.room.label(1,"tense",true).trained,false);
  assert.deepEqual(saved,original);
});

test("reporting is separate from learning and unavailable when switched off",async t=>{
  const off=await setup(t);
  off.talk();
  assert.throws(()=>off.room.label(1,"focused",true));
  const report=await setup(t,{mood:"report"});
  report.talk();
  const answer=report.room.label(1,"focused",true);
  assert.equal(answer.trained,false);
  assert.equal(answer.label,"focused");
  assert.deepEqual(report.room.profile,{});
  assert.equal(report.room.example,null);
  report.room.close();
  assert.equal(report.room.state().lastTurn,null);
});
