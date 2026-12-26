import { models } from "../site/src/voice/catalog.js";

export async function issueKey(model, signal, request = fetch) {
  const key = process.env.OPENAI_API_KEY;
  if (!key || !models.includes(model)) throw Error("Set OPENAI_API_KEY and select an available Realtime model");
  const res = await request("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST", redirect: "error", signal,
    headers: {authorization:"Bearer " + key, "content-type":"application/json"},
    body: JSON.stringify({expires_after:{anchor:"created_at",seconds:60}, session:{type:"realtime",model}}),
  });
  if (!res.ok) throw Error("Realtime authorization failed");
  const {value} = await res.json();
  if (typeof value !== "string" || !/^ek_[\w.-]+$/.test(value)) throw Error("No short-lived key returned");
  return value;
}
