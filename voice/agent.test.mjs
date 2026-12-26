import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { agent, storage, run } from "./agent.mjs";
import { issueKey } from "./token.mjs";

test("JSON lines report indexed errors and still support the next command",async()=>{
  let data = "";
  const input = Readable.from(['{"op":"catalog"}\nprivate material\n{"op":"status"}\n']);
  await run([],input,{write:s=>data+=s});
  const lines = data.trim().split("\n").map(JSON.parse);
  assert.equal(Object.keys(lines[0].result.modes).length,8);
  assert.deepEqual(lines[1],{n:2,ok:false,error:"Expected one JSON command under 70,000 characters"});
  assert.equal(lines[2].result.config.learning,"off");
  assert.ok(!data.includes("private material"));
});

test("local ratings survive restart under the selected name, pause and reset",async t=>{
  const directory = mkdtempSync(join(tmpdir(),"oi-profile-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  assert.throws(()=>storage("../other",directory));
  const file = join(directory,"practice.json");
  const open = ()=>storage("practice",directory);
  const a = agent(()=>{}, {store:open()});
  const stale = open();
  await a({op:"set",config:{mode:"interview",learning:"device"}});
  await a({op:"rate",bot:"mira",liked:true});
  assert.equal((await a({op:"status"})).suggestion.bot,"mira");
  assert.throws(()=>stale.save({}),/different process/);
  const b = agent(()=>{}, {store:open()});
  assert.deepEqual(await b({op:"profile"}),{});
  const status = await b({op:"set",config:{mode:"interview",learning:"paused"}});
  assert.equal(status.suggestion.bot,"mira");
  await assert.rejects(b({op:"rate",bot:"mira",liked:false}));
  await assert.rejects(b({op:"forget"}));
  assert.deepEqual(JSON.parse(readFileSync(file,"utf8")).interview.ratings,{mira:[1,0]});
  await b({op:"forget",confirm:true});
  assert.deepEqual(open().data,{});
});

test("agent streams a complete manual exchange and requires fresh approval",async t=>{
  let calls=0;
  const events = [], sent = [];
  const ws = {readyState:1,bufferedAmount:0,send:s=>sent.push(JSON.parse(s)),close:()=>ws.readyState=3};
  const inbound = e=>ws.onmessage({data:JSON.stringify(e)});
  const a = agent(e=>events.push(e), {key:async()=>++calls,socket:()=>ws});
  t.after(()=>a({op:"stop"}));
  await assert.rejects(a({op:"set",config:{learning:"device"}}));
  await assert.rejects(a({op:"start"}));
  assert.equal(calls,0);
  await a({op:"set",config:{turns:"manual",learning:"session",bots:["iris"]}});
  await a({op:"start",consent:true});
  assert.equal(calls,1);
  await assert.rejects(a({op:"set",config:{speed:1.1}}));
  inbound({type:"session.created"});
  inbound({type:"session.updated",session:sent.at(-1).session});
  await a({op:"begin"});
  await assert.rejects(a({op:"audio",pcm:"AAAA"}));
  const pcm = Buffer.alloc(5760).toString("base64");
  await a({op:"audio",pcm});
  await a({op:"commit"});
  assert.equal(sent.filter(e=>e.type==="input_audio_buffer.append").length,6);
  const response = {id:"r",metadata:{turn:"1"},status:"completed"};
  inbound({type:"response.created",response});
  inbound({type:"response.output_audio.delta",response_id:"r",item_id:"answer",delta:pcm});
  inbound({type:"response.done",response});
  assert.equal(events.at(-1).event,"drain");
  assert.equal((await a({op:"played",response:1,samples:2880})).phase,"listening");
  assert.equal((await a({op:"profile"})).free_conversation.timing.turns,1);
  await a({op:"stop"});
  assert.equal(ws.readyState,3);
  assert.deepEqual(await a({op:"profile"}),{});
  await assert.rejects(a({op:"start"}));
});

test("only a short-lived key crosses the local exchange",async t=>{
  const key = process.env.OPENAI_API_KEY;
  t.after(()=>{ if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });
  process.env.OPENAI_API_KEY = "synthetic-local";
  const mint = async (url,req)=>{
    assert.equal(url,"https://api.openai.com/v1/realtime/client_secrets");
    assert.equal(req.headers.authorization,"Bearer synthetic-local");
    assert.deepEqual(JSON.parse(req.body),{expires_after:{anchor:"created_at",seconds:60},session:{type:"realtime",model:"gpt-realtime-mini"}});
    return Response.json({value:"ek_once",other:"private"});
  };
  assert.equal(await issueKey("gpt-realtime-mini",undefined,mint),"ek_once");
  await assert.rejects(issueKey("other",undefined,mint));
  await assert.rejects(issueKey("gpt-realtime",undefined,async()=>Response.json({value:"long-key"})));
});
