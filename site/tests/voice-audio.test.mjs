import test from "node:test";
import assert from "node:assert/strict";
import { microphone } from "../src/voice/audio.js";

let Duplex;
globalThis.sampleRate=24000;
globalThis.AudioWorkletProcessor=class {
  constructor(){
    this.events=[];
    this.port={postMessage:(value,transfer)=>this.events.push(structuredClone(value,{transfer}))};
  }
  send(data){this.port.onmessage({data});}
  tick(sample=0){
    const out=new Float32Array(128);
    assert.ok(this.process([[new Float32Array(128).fill(sample)]],[[out]]));
    return out;
  }
};
globalThis.registerProcessor=(name,type)=>{assert.equal(name,"oi-duplex");Duplex=type;};
await import("../src/voice/duplex.js");

test("worklet sends 20 ms microphone frames only when enabled and never loops the mic back",()=>{
  const node=new Duplex();
  for(let i=0;i<5;i++) node.tick(.5);
  assert.deepEqual(node.events,[]);
  node.send({op:"listen",enabled:true});
  for(let i=0;i<4;i++) assert.ok(node.tick(1.3).every(v=>v===0));
  assert.equal(node.events[0].samples.length,480);
  assert.ok(node.events[0].samples.every(v=>v===32767));
  node.send({op:"listen",enabled:false});
  node.tick(.4);
  node.send({op:"listen",enabled:true});
  for(let i=0;i<4;i++) node.tick(-2);
  assert.ok(node.events[1].samples.every(v=>v===-32768));
});

test("playback crosses packet boundaries, reports rendered positions and discards queued audio on cut",()=>{
  const node=new Duplex();
  const queue=(response,n)=>node.send({op:"audio",response,samples:new Int16Array(n).fill(16384)});
  queue(1,20);queue(1,140);
  assert.ok(node.tick().every(v=>v===.5));
  const out=node.tick();
  assert.ok(out.slice(0,32).every(v=>v===.5) && out.slice(32).every(v=>v===0));
  node.send({op:"drain",response:1,samples:160});
  assert.deepEqual(node.events.at(-1),{op:"played",response:1,samples:160,level:0});
  assert.equal(node.events[0].level,1);
  queue(2,600);
  node.send({op:"drain",response:2,samples:600});
  for(let i=0;i<4;i++) node.tick();
  assert.equal(node.events.at(-1).samples,512);
  node.send({op:"cut",response:2});
  assert.ok(node.tick().every(v=>v===0));
  assert.equal(node.events.at(-1).samples,512);
});

test("cancelling a pending permission request still releases a late microphone stream", async t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const stream=Promise.withResolvers(), ready=Promise.withResolvers();
  let stopped=false;
  globalThis.window={AudioWorkletNode:true};
  globalThis.AudioContext=class {
    sampleRate=24000;
    audioWorklet={addModule:async()=>{}};
    resume(){}
    async close(){this.state="closed";}
  };
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{mediaDevices:{
    getUserMedia:()=>{ready.resolve();return stream.promise;},
  }}});
  t.after(()=>{
    Object.defineProperty(globalThis,"navigator",saved);
    delete globalThis.AudioContext;
    delete globalThis.window;
  });
  const controller=new AbortController();
  const start=microphone(controller.signal,()=>{},()=>{});
  await ready.promise;
  controller.abort();
  stream.resolve({getTracks:()=>[{stop(){stopped=true;}}]});
  await assert.rejects(start,{name:"AbortError"});
  assert.equal(stopped,true);
});
