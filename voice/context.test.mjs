import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { connector } from "./context.mjs";
import { login } from "./context-login.mjs";
import { agent } from "./agent.mjs";

const url = "https://voice-voice.online/docs/modes/";
const schema = {tools:[
  {name:"scrape",inputSchema:{properties:{url:{},max_chars:{}}}},
  {name:"search",inputSchema:{properties:{query:{},limit:{}}}},
  {name:"manage_batch",inputSchema:{properties:{}}},
]};
function fixture(...results) {
  const calls=[];
  const context=connector("mock",async (endpoint,request)=>{
    assert.match(endpoint,/^https:\/\/mcp.context.dev\/mcp\?profile=full&read_only=true&auth=required$/);
    assert.equal(request.headers.authorization,"Bearer mock");
    const {id,method,params}=JSON.parse(request.body);
    calls.push({method,params});
    const response = result=>Response.json({id,jsonrpc:"2.0",result},{headers:{"mcp-session-id":"test"}});
    if (method==="initialize") return response({protocolVersion:"2025-11-25",capabilities:{tools:{}}});
    assert.equal(request.headers["mcp-session-id"],"test");
    if (method==="notifications/initialized") return new Response(null,{status:202});
    assert.equal(request.headers["mcp-protocol-version"],"2025-11-25");
    if (method==="tools/list") return response(schema);
    const result=results.shift();
    if (result.sse) return new Response("event: message\r\ndata: {}\r\n\r\ndata: "+
      JSON.stringify({id,jsonrpc:"2.0",result})+"\r\n\r\n",{headers:{"content-type":"text/event-stream; charset=utf-8"}});
    return response(result);
  });
  return {context,calls};
}

test("read-only lookup negotiates tools, accepts SSE and bounds the passage",async()=>{
  const {context,calls}=fixture(
    {sse:true,structuredContent:{results:[{url,title:"Modes",snippet:"Interview"}]}},
    {content:[{type:"text",text:"z".repeat(4000)}]});
  const result=await context.lookup({query:"practice guide"});
  assert.deepEqual(result,{source:url,title:"Modes",text:"Interview"});
  assert.equal((await context.lookup({url})).text.length,1600);
  assert.deepEqual(calls.map(x=>x.method),["initialize","notifications/initialized","tools/list","tools/call","tools/call"]);
  assert.deepEqual(calls[3].params,{name:"search",arguments:{query:"practice guide",limit:1}});
  assert.deepEqual(calls[4].params,{name:"scrape",arguments:{url,max_chars:1600}});
  context.close();
  await assert.rejects(context.lookup({url}));
});

test("upgrade refreshes the list before another call and never retries automatically",async()=>{
  const {context,calls}=fixture({isError:true,content:[{type:"text",text:"MCP_UPGRADE_REQUIRED"}]});
  await assert.rejects(context.lookup({url}),/refreshed/);
  assert.deepEqual(calls.map(x=>x.method).slice(-3),["tools/list","tools/call","tools/list"]);
});

test("reject private addresses and refuse results without a source",async()=>{
  const {context,calls}=fixture({structuredContent:{results:[{text:"unsupported claim"}]}});
  for (const input of [{},{urls:[url]},{query:"https://localhost/"},{url:"http://127.0.0.1/"},{url:"https://127.0.0.1/"},
    {url:"https://foo.local/"},{url:"https://example.org/?token=s"},{url:"https://a:b@example.org"},{url,query:"modes"}])
    await assert.rejects(context.lookup(input));
  assert.equal(calls.length,0);
  await assert.rejects(context.lookup({query:"practice guide"}),/public/);
});

test("sign-in pins the redirect, checks state, proves possession and rejects replay",async()=>{
  assert.throws(()=>login("https://example.org"));
  let authorization;
  const auth=login("http://127.0.0.1:4187",async(endpoint,req)=>{
    assert.equal(req.redirect,"error");
    if (endpoint==="https://mcp.context.dev/register") {
      const body=JSON.parse(req.body);
      assert.equal(body.scope,"api.read");
      assert.deepEqual(body.redirect_uris,["http://127.0.0.1:4187/callback"]);
      return Response.json({client_id:"test"});
    }
    assert.equal(endpoint,"https://mcp.context.dev/token");
    assert.equal(req.body.get("resource"),"https://mcp.context.dev/mcp");
    assert.equal(createHash("sha256").update(req.body.get("code_verifier")).digest("base64url"),authorization.get("code_challenge"));
    return Response.json({token_type:"Bearer",access_token:"test-token",scope:"api.read"});
  });
  authorization=new URL(await auth.start()).searchParams;
  assert.equal(authorization.get("scope"),"api.read");
  const params=new URLSearchParams({code:"sample",state:"wrong"});
  await assert.rejects(auth.finish(params));
  params.set("state",authorization.get("state"));
  params.set("iss","https://wrong.example");
  await assert.rejects(auth.finish(params));
  params.set("iss","https://mcp.context.dev");
  assert.equal(await auth.finish(params),"test-token");
  await assert.rejects(auth.finish(params));
});

test("CLI requires per-lookup confirmation and a separate one-room attachment",async()=>{
  const {context,calls}=fixture({content:[{type:"text",text:"Original passage"}]});
  const sent=[];
  const ws={readyState:1,bufferedAmount:0,close(){},send:s=>sent.push(JSON.parse(s))};
  const a=agent(()=>{},{context,key:async()=>"test",socket:()=>ws});
  const start={op:"start",attach:true,consent:true};
  await assert.rejects(a({op:"lookup",url}));
  await assert.rejects(a(start));
  assert.equal(calls.length,0);
  await a({op:"lookup",url,confirm:true});
  await a({op:"set",config:{turns:"manual"}});
  await a(start);
  try {
    ws.onmessage({data:JSON.stringify({type:"session.created"})});
    ws.onmessage({data:JSON.stringify({type:"session.updated",session:sent[0].session})});
    await a({op:"begin"});
    await a({op:"audio",pcm:Buffer.alloc(4800).toString("base64")});
    await a({op:"commit"});
    assert.match(sent.at(-1).response.instructions,/Original passage/);
    assert.ok(!JSON.stringify(await a({op:"profile"})).includes("Original passage"));
    await assert.rejects(a({op:"lookup",url,confirm:true}));
  } finally {await a({op:"stop"});}
  await assert.rejects(a(start));
  await a({op:"disconnect"});
  await assert.rejects(a({op:"lookup",url,confirm:true}));
});
