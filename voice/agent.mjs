import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { bots, configure, modes, models, styles, voices } from "../site/src/voice/catalog.js";
import { rate, readProfile, suggest, clearMood } from "../site/src/voice/profile.js";
import { moods } from "../site/src/voice/acoustics.js";
import { Room, decode } from "../site/src/voice/room.js";
import { FRAME, RATE } from "../site/src/voice/timing.js";
import { issueKey } from "./token.mjs";
import { captions } from "./captions.mjs";
import { connector } from "./context.mjs";

export function storage(name, directory = join(homedir(), ".open-interview", "voices")) {
  if (!/^[a-z][a-z0-9_-]{0,30}$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(name))
    throw Error("Choose a short lowercase profile name");
  const file = join(directory,name + ".json");
  function read() {
    try { return readFileSync(file,"utf8"); }
    catch (e) { if (e.code !== "ENOENT") throw Error("Cannot read the selected profile"); }
  }
  let saved = read();
  let data;
  try { data = readProfile(saved === undefined ? {} : JSON.parse(saved)); }
  catch { throw Error("Invalid profile. Check the file before continuing."); }
  return {
    data,
    save(value) {
      const json = JSON.stringify(readProfile(value));
      if (saved !== read()) throw Error("Profile changed in a different process. Reopen it.");
      const tmp = file + "." + process.pid + ".tmp";
      try {
        mkdirSync(directory,{recursive:true,mode:0o700});
        writeFileSync(tmp,json,{mode:0o600,flag:"wx"});
        renameSync(tmp,file);
        saved = json;
      } catch { throw Error("Could not save the local profile"); }
    },
  };
}

export function agent(emit,{store,tiny=false,key=(m,_,s)=>issueKey(m,s),socket,context}={}) {
  let config = configure(), room, worker, controller, preview, lastUsage;
  let device = store?.data ?? {}, session = {};
  function profile() {
    if (config.learning === "session") return session;
    return config.learning === "off" ? {} : device;
  }
  function event(e) {
    if (e.event === "learned" && config.learning === "device") {
      try { store.save(device); }
      catch (err) { emit({event:"warning",message:err.message}); }
    }
    if (e.event === "state" && e.phase === "thinking" && room.queue.length === config.bots.length-1) worker?.flush();
    if (e.event === "closed") {
      lastUsage = e.usage;
      controller?.abort();
      worker = room = null;
      session = {};
    }
    emit(e);
  }
  function describe() {
    return {config, localCaptions:!!worker, ...room?.state(), suggestion:suggest(config,profile())};
  }
  return async command => {
    const op = command?.op;
    if (op === "catalog") return {modes,bots,models,styles,voices,moods,rate:RATE,frame:FRAME};
    if (op === "status") return describe();
    if (op === "usage") return room?.usage() ?? (lastUsage ? {...lastUsage} : null);
    if (op === "stop") {
      preview = undefined;
      room?.close();
      return {stopped:true};
    }
    if (op === "disconnect") {
      context?.close();
      context = preview = undefined;
      return {disconnected:true};
    }
    if (op === "lookup") {
      if (room || !context || command.confirm !== true) throw Error("Enable --context and approve one lookup before starting");
      preview = undefined;
      preview = await context.lookup({url:command.url,query:command.query});
      return preview;
    }
    if (op === "profile") return readProfile(profile());
    if (op === "rate") {
      rate(config,profile(),command.bot,command.liked);
      if (config.learning === "device") store.save(device);
      return describe();
    }
    if (["set","forget","start"].includes(op) && room) throw Error("Stop the room first");
    if (op === "forget") {
      if (command.confirm !== true) throw Error("Confirm reset of this profile");
      if (command.section==="mood") {
        const cleaned=readProfile(device);
        clearMood(cleaned);
        store?.save(cleaned);
        device=cleaned;
        clearMood(session);
        return describe();
      }
      if (command.section!==undefined) throw Error("Unknown profile section");
      store?.save({});
      lastUsage = undefined;
      device = session = {};
      return describe();
    }
    if (op === "set") {
      const c = configure(command.config,config);
      if (!store && ["device","paused"].includes(c.learning)) throw Error("Start with --profile NAME");
      if (config.learning !== c.learning) session = {};
      config = c;
      return describe();
    }
    if (op === "start") {
      if (command.consent !== true) throw Error("Confirm audio sharing and provider charges");
      if (command.attach === true && !preview) throw Error("Review the lookup first");
      controller = new AbortController();
      if (tiny) worker = await captions(controller.signal,emit);
      const brief = command.attach === true ? preview : null;
      preview = undefined;
      room = new Room(config,event,{profile:device,socket,onInput:worker?.input,brief});
      lastUsage = undefined;
      if (config.learning === "session") session = room.profile;
      void room.start(key,true);
      return {connecting:true};
    }
    if (!room) throw Error("No room. Use catalog, set or start.");
    switch (op) {
      case "mood": return room.label(command.turn,command.label,command.own);
      case "begin":
      case "commit":
        if (config.turns !== "manual") throw Error("Enable manual turns first");
        room[op]();
        break;
      case "audio": {
        const bytes = decode(command.pcm);
        if (bytes.length % (FRAME*2)) throw Error("Use whole 20 ms frames");
        if (!["listening","recording","thinking","speaking"].includes(room.phase))
          throw Error("Wait for the listening event");
        const samples = new Int16Array(bytes.buffer);
        for (let i=0;i<samples.length;i+=FRAME) room.frame(samples.subarray(i,i+FRAME));
        break;
      }
      case "mute": room.mute(command.value); break;
      case "interrupt": room.interrupt(); break;
      case "played": room.played(command.response,command.samples); break;
      default: throw Error("Unknown voice command");
    }
    return room?.state();
  };
}

export async function run(args, input = process.stdin, output = process.stdout) {
  let tiny=false, store, context;
  while (args.length) {
    const option = args.shift();
    if (option === "--tiny") tiny = true;
    else if (option === "--context") context = connector(process.env.CONTEXT_DEV_API_KEY);
    else if (option === "--profile" && args.length) store = storage(args.shift());
    else throw Error("Usage: node voice/agent.mjs [--profile NAME] [--tiny] [--context]");
  }
  const emit = e => output.write(JSON.stringify(e)+"\n");
  const dispatch = agent(emit,{store,tiny,context});
  const lines = createInterface({input,crlfDelay:Infinity,terminal:false});
  let n=0;
  try {
    for await (const line of lines) {
      n++;
      let command;
      try {
        if (line.length > 70000) throw Error();
        command = JSON.parse(line);
      } catch { emit({n,ok:false,error:"Expected one JSON command under 70,000 characters"}); continue; }
      try { emit({n,ok:true,result:await dispatch(command)}); }
      catch (e) { emit({n,ok:false,error:e.message}); }
    }
  } finally { await dispatch({op:"stop"}); context?.close(); }
}

if (import.meta.main) run(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
