import { createServer } from "node:http";
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { models } from "../site/src/voice/catalog.js";
import { connector } from "./context.mjs";
import { login } from "./context-login.mjs";
import { issueKey } from "./token.mjs";

const root = fileURLToPath(new URL("../site/",import.meta.url));
const mime = {
  ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8",
  ".svg":"image/svg+xml", ".woff2":"font/woff2", ".wasm":"application/wasm", ".txt":"text/plain; charset=utf-8",
  ".jpg":"image/jpeg", ".webp":"image/webp", ".png":"image/png", ".mp4":"video/mp4", ".vtt":"text/vtt",
};

// Only the distributable room assets are addressable. Never map a URL to an arbitrary local path.
export function assets(directory=root) {
  const files=new Map([["/","index.html"],["/index.html","index.html"]]);
  for (const folder of ["src/voice","public/voice"]) {
    let entries;
    try { entries=readdirSync(join(directory,folder),{withFileTypes:true}); }
    catch (e) { if (e.code==="ENOENT") continue; throw e; }
    for (const entry of entries) if (entry.isFile() && mime[extname(entry.name)] && !entry.name.startsWith("."))
      files.set("/"+folder+"/"+entry.name,folder+"/"+entry.name);
  }
  return files;
}

export function staticSite(directory=root) {
  const table=new Map();
  for (const [url,file] of assets(directory)) {
    const path=join(directory,file);
    const size=statSync(path).size;
    table.set(url,{path,size,type:mime[extname(file)],data:size<=1024*1024?readFileSync(path):null});
  }
  return (req,res,path)=>{
    const file=table.get(path);
    if (!file) { res.writeHead(404).end(); return; }
    const {size,type,data}=file;
    let start=0,end=size-1;
    res.setHeader("Content-Type",type);
    res.setHeader("Accept-Ranges","bytes");
    res.setHeader("Cache-Control","no-cache");
    if (req.headers.range) {
      const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (match) {
        start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
        if (match[1] && match[2]) end=Math.min(end,Number(match[2]));
      }
      if (!match || start>end) { res.writeHead(416,{"Content-Range":"bytes */"+size}).end(); return; }
      res.statusCode=206;
      res.setHeader("Content-Range",`bytes ${start}-${end}/${size}`);
    }
    res.setHeader("Content-Length",end-start+1);
    if (req.method==="HEAD") return res.end();
    if (data) return res.end(data.subarray(start,end+1));
    const stream=createReadStream(file.path,{start,end});
    stream.on("error",()=>res.destroy());
    res.on("close",()=>stream.destroy());
    stream.pipe(res);
  };
}

function json(res,value,status=200) {
  res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});
  res.end(JSON.stringify(value));
}

async function read(req) {
  let bytes=0;
  const chunks=[];
  for await (const chunk of req) {
    if ((bytes+=chunk.length)>4096) throw Error();
    chunks.push(chunk);
  }
  const body=JSON.parse(Buffer.concat(chunks));
  if (!body || typeof body!=="object" || Array.isArray(body)) throw Error();
  return body;
}

export async function serve({port=4187,context=false,mint=issueKey,authorize=login,connect=connector,directory=root}={}) {
  if (!Number.isInteger(port) || port<0 || port>65535) throw Error("Invalid local port");
  const send=staticSite(directory);
  const owner=randomBytes(32).toString("base64url");
  let ticket=randomBytes(32).toString("base64url");
  let auth, client, epoch=0;
  const recent=[];
  const server=createServer({requestTimeout:15000,headersTimeout:8000},async (req,res)=>{
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Permissions-Policy","microphone=(self), camera=(), geolocation=()");
    res.setHeader("Content-Security-Policy","default-src 'self'; connect-src 'self' wss://api.openai.com; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      if (req.headers.host!==host) return res.writeHead(403).end();
      const url=new URL(req.url,origin);
      if (url.origin!==origin) return res.writeHead(403).end();
      const path=url.pathname;
      const unlocked=req.headers.cookie?.split(/;\s*/).includes("oi_voice="+owner);
      if (path==="/callback" && req.method==="GET" && auth && unlocked) {
        const old=epoch;
        res.setHeader("Cache-Control","no-store");
        res.setHeader("Content-Type","text/plain; charset=utf-8");
        try {
          const token=await auth.finish(url.searchParams);
          if (epoch!==old) throw Error();
          client?.close();
          client=connect(token);
          return res.end("Context.dev connected. Close this window and return to the studio.");
        } catch { return res.writeHead(400).end("Sign-in expired or declined. Return to the studio to try again."); }
      }
      if (!path.startsWith("/local/")) {
        if (!["GET","HEAD"].includes(req.method)) return res.writeHead(405).end();
        return send(req,res,path);
      }
      if (req.method!=="POST" || req.headers.origin!==origin ||
          req.headers["content-type"]?.split(";")[0]!=="application/json")
        return res.writeHead(403).end();
      const body=await read(req);
      if (path==="/local/unlock" && ticket && body.ticket===ticket) {
        ticket=null;
        res.setHeader("Set-Cookie","oi_voice="+owner+"; HttpOnly; SameSite=Lax; Path=/");
        return json(res,{ok:true});
      }
      if (!unlocked) return json(res,{error:"Open the private link printed by your local server."},403);
      if (path==="/local/status") return json(res,{voice:!!process.env.OPENAI_API_KEY,context,connected:!!client});
      if (path==="/local/key" && body.consent===true && models.includes(body.model)) {
        while (recent.length && Date.now()-recent[0]>=60000) recent.shift();
        if (recent.length>=6) return json(res,{error:"Wait a minute before reconnecting."},429);
        recent.push(Date.now());
        const value=await mint(body.model,AbortSignal.timeout(12000));
        return json(res,{value});
      }
      if (context) {
        if (path==="/local/login") return json(res,{url:await auth.start()});
        if (path==="/local/disconnect") {
          epoch++;
          auth.cancel();
          client?.close();
          client=null;
          return json(res,{ok:true});
        }
        if (path==="/local/lookup" && client && body.confirm===true) {
          const current=client;
          const result=await current.lookup({url:body.url,query:body.query});
          if (current!==client) throw Error();
          return json(res,result);
        }
      }
      return res.writeHead(404).end();
    } catch (e) {
      if (res.headersSent) return res.destroy();
      const upgraded=e.message?.startsWith("Context.dev tools refreshed");
      return json(res,{error:upgraded?"Tools refreshed. Review and retry the lookup.":"Local request failed. Check account access and input."},400);
    }
  });
  await new Promise((resolve,reject)=>server.once("error",reject).listen(port,"127.0.0.1",resolve));
  const host="127.0.0.1:"+server.address().port, origin="http://"+host;
  if (context) auth=authorize(origin);
  server.on("close",()=>{epoch++;auth?.cancel();client?.close();});
  return {server,origin,url:origin+"/#owner="+ticket};
}

if (import.meta.main) {
  const args=process.argv.slice(2);
  const options={};
  while (args.length) {
    const arg=args.shift();
    if (arg==="--context") options.context=true;
    else if (arg==="--port" && /^\d+$/.test(args[0])) options.port=Number(args.shift());
    else throw Error("Usage: node voice/serve.mjs [--port 4187] [--context]");
  }
  const {url}=await serve(options);
  console.log("Open this single-use private link in your browser. Keep the link to yourself.\n"+url);
}
