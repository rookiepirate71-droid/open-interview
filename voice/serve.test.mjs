import { serve } from "./serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";

async function studio(t,options={}) {
  const {server,origin,url} = await serve({port:0,...options});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  assert.equal(server.address().address,"127.0.0.1");
  const ticket = new URL(url).hash.slice(7);
  const post = (path,body={},headers={})=>fetch(origin+"/local/"+path,{
    method:"POST",headers:{origin,"content-type":"application/json",...headers},body:JSON.stringify(body)});
  const unlocked = await post("unlock",{ticket});
  const cookie = unlocked.headers.get("set-cookie").split(";")[0];
  assert.match(unlocked.headers.get("set-cookie"),/HttpOnly; SameSite=Lax/);
  assert.equal((await post("unlock",{ticket})).status,403);
  return {post,origin,cookie};
}

test("bind keys to one browser, block other origins and cap reconnects",async t=>{
  let calls=0;
  const {post,cookie,origin}=await studio(t,{mint:async m=>{calls++;assert.equal(m,"gpt-realtime-mini");return "ek_one";}});
  const body={model:"gpt-realtime-mini",consent:true};
  assert.equal((await post("key",body)).status,403);
  assert.equal((await post("key",body,{cookie,origin:"https://example.org"})).status,403);
  assert.equal((await post("key",body,{cookie,"content-type":"text/plain"})).status,403);
  assert.equal((await post("key",{...body,consent:false},{cookie})).status,404);
  assert.equal((await post("login",{},{cookie})).status,404);
  assert.equal((await fetch(origin+"/local/key",{headers:{cookie}})).status,403);
  assert.equal(calls,0);
  for(let i=0;i<6;i++) {
    const res=await post("key",body,{cookie});
    assert.equal(res.headers.get("cache-control"),"no-store");
    assert.deepEqual(await res.json(),{value:"ek_one"});
  }
  assert.equal((await post("key",body,{cookie})).status,429);
  assert.equal(calls,6);
});

test("callback and lookup are private to the local operator",async t=>{
  let closed=false;
  const {origin,cookie,post}=await studio(t,{context:true,
    authorize:()=>({start:()=>"https://mcp.context.dev/authorize",finish:()=>"opaque",cancel(){}}),
    connect:token=>{assert.equal(token,"opaque");return {lookup:()=>({text:"brief"}),close(){closed=true;}};}});
  assert.equal((await post("login")).status,403);
  assert.equal((await post("login",{},{cookie})).status,200);
  assert.equal((await fetch(origin+"/callback")).status,404);
  const callback=await fetch(origin+"/callback",{headers:{cookie}});
  assert.equal(callback.status,200);
  assert.ok(!(await callback.text()).includes("opaque"));
  assert.equal((await post("lookup",{},{cookie})).status,404);
  assert.equal((await post("lookup",{confirm:true})).status,403);
  assert.deepEqual(await (await post("lookup",{confirm:true},{cookie})).json(),{text:"brief"});
  await post("disconnect",{},{cookie});
  assert.ok(closed);
  assert.equal((await post("lookup",{confirm:true},{cookie})).status,404);
});

test("static files support playback ranges and exclude host files",async t=>{
  const {origin}=await studio(t);
  const get=(path,range)=>fetch(origin+path,{headers:range?{range}:{}});
  const page=await get("/");
  assert.equal(page.status,200);
  assert.match(page.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  const data=Buffer.from(await page.arrayBuffer());
  const res=await get("/index.html","bytes=1-10");
  assert.equal(res.status,206);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),data.subarray(1,11));
  assert.equal((await get("/","bytes=-20")).headers.get("content-length"),"20");
  assert.equal((await get("/","bytes=120000000-")).status,416);
  for (const path of ["/.env","/.git/config","/voice/serve.mjs","/src/voice/../../package.json","/tests/voice-room.test.mjs"])
    assert.equal((await get(path)).status,404);
});
