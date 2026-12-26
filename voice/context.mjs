// Only the local operator supplies authority. The model has no tool dispatch path.
const resource = "https://mcp.context.dev/mcp";
const protocol = "2025-11-25";
const unavailable = "Context.dev is unavailable. Check sign-in, credits and network access.";

function source(value) {
  let url;
  try { url = new URL(value); } catch { throw Error("Choose a public HTTPS page"); }
  if (typeof value !== "string" || value.length > 2048 || url.protocol !== "https:" ||
      url.username || url.password || url.port || url.search || url.hash ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname) ||
      /\.(?:internal|local|localhost|home|test|invalid|lan)$/.test(url.hostname))
    throw Error("Use a public HTTPS page without credentials, filters or fragments");
  return url.href;
}

function operation({url,query}) {
  if (url !== undefined && query === undefined)
    return {name:"scrape",arguments:{url:source(url),max_chars:1600}};
  if (url === undefined && typeof query === "string" && query.trim() && query.length<=180 &&
      !/[\x00-\x1f@]|:\/\//.test(query)) return {name:"search",arguments:{query:query.trim(),limit:1}};
  throw Error("Choose one public URL or short, non-personal search topic");
}

function preview(result, requested) {
  let raw = result.content?.find(c=>c.type==="text")?.text || "";
  let data = result.structuredContent;
  if (!data) {
    try { data = JSON.parse(raw); } catch { data = {}; }
  }
  data = data.data ?? data;
  const row = data.results?.[0] ?? data.pages?.[0] ?? data[0] ?? data;
  const link = source(row.url ?? row.link ?? row.metadata?.url ?? requested ?? raw.match(/https:\/\/[^\s)\]]+/)?.[0]);
  const passage = row.markdown ?? row.text ?? row.snippet ?? row.description ?? row.content ?? raw;
  if (typeof passage !== "string" || !passage.trim()) throw Error("No excerpt returned");
  const clean = s=>s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim();
  return {source:link,title:clean(String(row.title ?? new URL(link).hostname)).slice(0,140),text:clean(passage).slice(0,1600)};
}

// Streamable HTTP may send notifications before the JSON-RPC result and keep the event stream open.
async function reply(res,id) {
  const type = res.headers.get("content-type")?.split(";")[0].trim();
  if (!["application/json","text/event-stream"].includes(type)) throw Error();
  let body = "", size = 0;
  for await (const piece of res.body.pipeThrough(new TextDecoderStream())) {
    size += piece.length;
    if (size > 512000) throw Error();
    body += piece;
    if (type === "application/json") continue;
    const events = body.split(/\r?\n\r?\n/);
    body = events.pop();
    for (const event of events) {
      const text = event.split(/\r?\n/).filter(s=>s.startsWith("data:")).map(s=>s.slice(5).trimStart()).join("\n");
      if (!text) continue;
      const rpc = JSON.parse(text);
      if (rpc.id===id) return rpc;
    }
  }
  const rpc = JSON.parse(body);
  if (rpc.id !== id) throw Error();
  return rpc;
}

export function connector(token, request = fetch) {
  if (typeof token !== "string" || !token.trim()) throw Error("Sign in to Context.dev first");
  const headers = {authorization:"Bearer "+token,"content-type":"application/json",accept:"application/json, text/event-stream"};
  let serial=0, tools, busy=false;
  const controller = new AbortController();
  async function rpc(method,params) {
    const id = method.startsWith("notifications/") ? undefined : ++serial;
    try {
      const res = await request(resource + "?profile=full&read_only=true&auth=required",{
        headers:{...headers}, method:"POST", redirect:"error",
        body:JSON.stringify({jsonrpc:"2.0",id,method,params}),
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
      });
      if (!res.ok && method!=="tools/call") throw Error();
      if (method === "initialize") {
        const session = res.headers.get("mcp-session-id");
        if (session) headers["mcp-session-id"]=session;
      }
      if (id===undefined && res.status===202) return;
      const message = await reply(res,id);
      if (message.jsonrpc!=="2.0") throw Error();
      if (!res.ok || message.error || message.result?.isError) {
        if (method==="tools/call" && JSON.stringify(message).includes("MCP_UPGRADE_REQUIRED")) return null;
        throw Error();
      }
      if (!message.result) throw Error();
      return message.result;
    } catch { throw Error(unavailable); }
  }
  async function list() {
    tools = undefined;
    const data = await rpc("tools/list",{});
    if (!Array.isArray(data.tools)) throw Error("Missing Context.dev tool list");
    tools = data.tools.filter(t=>["search","scrape"].includes(t?.name));
  }
  return {
    async lookup(input) {
      const op = operation(input);
      if (busy || controller.signal.aborted) throw Error("Finish the current request or reconnect");
      busy=true;
      try {
        if (!headers["mcp-protocol-version"]) {
          const init = await rpc("initialize",{protocolVersion:protocol,capabilities:{},clientInfo:{name:"Open Interview",version:"0.2.0"}});
          if (init.protocolVersion!==protocol || !init.capabilities?.tools) throw Error("Incompatible Context.dev server");
          headers["mcp-protocol-version"]=protocol;
          try { await rpc("notifications/initialized",{}); }
          catch (error) {
            delete headers["mcp-protocol-version"];
            delete headers["mcp-session-id"];
            throw error;
          }
        }
        if (!tools) await list();
        const schema = tools.find(t=>t.name===op.name)?.inputSchema?.properties;
        if (!schema || Object.keys(op.arguments).some(k=>!Object.hasOwn(schema,k))) throw Error("Required read tool unavailable");
        const result = await rpc("tools/call",op);
        if (!result) {
          await list();
          throw Error("Context.dev tools refreshed. Review the lookup before retrying.");
        }
        if (controller.signal.aborted) throw Error("Disconnected");
        return preview(result,op.arguments.url);
      } finally { busy=false; }
    },
    close() {
      controller.abort();
      delete headers.authorization;
      tools = undefined;
    },
  };
}
