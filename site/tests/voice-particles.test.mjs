import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const shipped = new URL("../public/voice/particles.wasm", import.meta.url);
const candidate = process.env.OI_PARTICLE_CANDIDATE;

test("shipped particle physics remain bounded and react to volume", () => checkPhysics(shipped));
if (candidate) {
  test("candidate satisfies the same particle contract", () => checkPhysics(candidate));
}

async function checkPhysics(path) {
  const binary = readFileSync(path);
  const module=await WebAssembly.compile(binary);
  assert.deepEqual(WebAssembly.Module.imports(module),[{module:"math",name:"sin",kind:"function"}]);
  const instance=await WebAssembly.instantiate(module,{math:{sin:Math.sin}});
  const {memory,reset,step}=instance.exports;
  const count=reset();
  assert.equal(count,1440);
  const view=new Float32Array(memory.buffer,step(0,0,4,4),count*5);
  const start=view.slice();
  const radius=()=>{
    let d=0;
    for (let i=0;i<view.length;i+=5) d+=Math.hypot(view[i],view[i+1]);
    return d/count;
  };
  for(let i=0;i<60;i++) step(1/30,1,4,4);
  const loud=radius();
  reset();
  assert.deepEqual(view,start);
  for(let i=0;i<60;i++) step(1/30,0,4,4);
  assert.ok(loud>radius()*1.1);
  for(let i=0;i<900;i++) step(i%2?.02:5,i%5===0?1:0,.2,-.4);
  assert.ok(view.every(Number.isFinite));
  assert.ok(radius()<1);
  assert.equal(view.buffer,memory.buffer);
}
