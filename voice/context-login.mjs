import { randomBytes, createHash } from "node:crypto";

const issuer = "https://mcp.context.dev";
const resource = issuer + "/mcp";
const nonce = () => randomBytes(32).toString("base64url");

// Pin the issuer, redirect and resource. No credential is stored on disk or returned to page JS.
export function login(origin, request=fetch) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error("Require a loopback origin");
  const redirect_uri = origin + "/callback";
  let client_id, pending;
  async function post(path, data) {
    try {
      const register = path === "/register";
      const res = await request(issuer+path,{
        method:"POST", redirect:"error",signal:AbortSignal.timeout(12000),
        headers:{"content-type":register?"application/json":"application/x-www-form-urlencoded"},
        body:register?JSON.stringify(data):new URLSearchParams(data),
      });
      if (!res.ok) throw Error();
      return await res.json();
    } catch { throw Error("Context.dev sign-in unavailable"); }
  }
  return {
    async start() {
      if (!client_id) {
        const result = await post("/register",{
          client_name:"Open Interview local",redirect_uris:[redirect_uri],
          grant_types:["authorization_code"],response_types:["code"],token_endpoint_auth_method:"none",scope:"api.read",
        });
        if (typeof result.client_id!=="string" || !result.client_id) throw Error("Could not register with Context.dev");
        client_id=result.client_id;
      }
      const verifier = nonce(), state = nonce();
      pending = {verifier,state,expires:Date.now()+300000};
      return issuer+"/authorize?"+new URLSearchParams({
        response_type:"code",client_id,redirect_uri,scope:"api.read",resource,state,
        code_challenge_method:"S256",code_challenge:createHash("sha256").update(verifier).digest("base64url"),
      });
    },
    cancel() { pending=undefined; },
    async finish(params) {
      const code=params.get("code");
      if (!pending || pending.expires<Date.now() || params.get("state")!==pending.state ||
          params.getAll("state").length!==1 || params.getAll("code").length!==1 ||
          !code || params.has("error") || (params.has("iss") && params.get("iss")!==issuer))
        throw Error("Expired or invalid Context.dev callback");
      const code_verifier=pending.verifier;
      pending=undefined;
      const result=await post("/token",{grant_type:"authorization_code",client_id,redirect_uri,code,code_verifier,resource});
      if (result.token_type?.toLowerCase()!=="bearer" || typeof result.access_token!=="string" ||
          !result.access_token || (result.scope && result.scope!=="api.read")) throw Error("Expected read-only Context.dev access");
      return result.access_token;
    },
  };
}
