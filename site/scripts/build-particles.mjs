import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const local = name => fileURLToPath(new URL(name,import.meta.url));
const out = local("../public/voice/particles.wasm");
execFileSync(process.env.CXX || "clang++",[
  "--target=wasm32","-std=c++17","-O3","-fno-exceptions","-fno-rtti","-nostdlib",
  "-Wl,--no-entry","-Wl,--export-memory","-Wl,--strip-all",local("./particles.cpp"),"-o",out,
],{stdio:"inherit"});
if (!WebAssembly.validate(readFileSync(out))) throw Error("Invalid WebAssembly build");
