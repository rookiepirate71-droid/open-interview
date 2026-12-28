import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import type { DuplexAsrFactory } from "./experimentalDuplexGateway";

/** Explicit developer-only plugin path; plugin code is fully trusted. */
export async function loadDeveloperDuplexAsr(path: string | undefined): Promise<DuplexAsrFactory> {
  if (!path || !isAbsolute(path)) throw new Error("Configure an absolute path to a trusted local streaming ASR plugin");
  const module = await import(/* @vite-ignore */ pathToFileURL(path).href);
  if (typeof module.createAsr !== "function") throw new Error("ASR plugin must export createAsr");
  return module.createAsr as DuplexAsrFactory;
}
