import { bots, configure, instructions } from "./catalog.js";
import { FRAME, RATE, Timing, measure } from "./timing.js";
import { TurnSignal, moods, closest, teach } from "./acoustics.js";

export function encode(bytes) {
  let raw = "";
  for (let i=0; i<bytes.length; i+=16384) raw += String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(raw);
}

export function decode(s, max = RATE * 2) {
  if (typeof s !== "string" || !s.length || s.length > 4*Math.ceil(max/3) || s.length%4 ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(s)) throw Error("Expected base64 PCM16");
  const raw = atob(s);
  if (raw.length % 2 || raw.length > max) throw Error("Invalid PCM16 size");
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export function sessionConfig(c, id) {
  const format = {type:"audio/pcm", rate:RATE};
  return {
    type:"realtime", output_modalities:["audio"], max_output_tokens:512,
    audio: {
      input: {format, turn_detection:null},
      output: {format, voice:c.voices[id] ?? bots[id].voice, speed:c.speed},
    },
    instructions: instructions(c,id,null,[]),
  };
}

export function connect(model, token) {
  if (typeof token !== "string" || !/^ek_[\w.-]+$/.test(token)) throw Error("A short-lived Realtime key is required");
  return new WebSocket("wss://api.openai.com/v1/realtime?model=" + encodeURIComponent(model),
    ["realtime", "openai-insecure-api-key." + token]);
}

// The player acknowledges what was actually heard. The next bot never speaks over buffered audio.
export class Room {
  constructor(config, emit, { profile = {}, brief = null, socket = connect, onInput } = {}) {
    this.c = configure(config);
    this.emit = emit;
    this.socket = socket;
    this.profile = ["device", "paused"].includes(this.c.learning) ? profile : {};
    this.onInput = onInput;
    this.brief = brief;
    this.timing = new Timing(this.c,this.profile[this.c.mode]?.timing);
    this.peers = new Map();
    this.queue = [];
    this.phase = "idle";
    this.muted = false;
    this.serial = this.turn = this.samples = 0;
    this.counts = {replies:0, interruptions:0, requests:0, inputSamples:0, committedSamples:0,
      sentSamples:0, sharedSamples:0, outputSamples:0, playedSamples:0,
      reports:0, inputTokens:null, outputTokens:null, totalTokens:null};
    this.pending = new Map();
  }
  usage() {
    return {...this.counts,turns:this.turn,missingReports:this.counts.requests-this.counts.reports};
  }
  // A cancelled response can report usage after a new partner has started.
  // Match the issuing socket and the remote response, independently of playback.
  recordUsage(id,response) {
    if (!response?.id) return;
    for (const [turn,request] of this.pending) {
      if (request.id !== id || request.remote !== response.id) continue;
      this.pending.delete(turn);
      const {input_tokens:input,output_tokens:output,total_tokens:total} = response.usage ?? {};
      const c = this.counts;
      if (![input,output,total].every(n=>Number.isSafeInteger(n) && n>=0) ||
          input+output!==total || !Number.isSafeInteger((c.totalTokens??0)+total)) return;
      c.inputTokens = (c.inputTokens??0) + input;
      c.outputTokens = (c.outputTokens??0) + output;
      c.totalTokens = (c.totalTokens??0) + total;
      c.reports++;
      return;
    }
  }
  state() {
    return {phase:this.phase, speaker:this.reply?.id ?? null, response:this.reply?.n ?? null,
      lastTurn:this.lastTurn?{...this.lastTurn}:null,
      turn:this.turn, usage:this.usage(), muted:this.muted, waitMs:this.timing.pause, threshold:Math.round(this.timing.cutoff)};
  }
  transition(phase) {
    this.phase = phase;
    this.emit({event:"state", ...this.state()});
  }
  async start(key, consent) {
    if (consent !== true) throw Error("Approve sending audio and the selected brief to OpenAI first");
    if (this.phase !== "idle") throw Error("Start a new room");
    this.abort = new AbortController();
    this.watch(18000, "Timed out connecting to Realtime");
    this.transition("connecting");
    try {
      await Promise.all(this.c.bots.map(async id => {
        const token = await key(this.c.model,id,this.abort.signal);
        if (this.phase !== "connecting") return;
        const ws = this.socket(this.c.model,token);
        this.peers.set(id,{ws,ready:false});
        ws.onmessage = e => {
          if (this.phase === "closed") return;
          try {
            if (typeof e.data !== "string" || e.data.length > 2_000_000) throw Error();
            this.receive(id,JSON.parse(e.data));
          } catch { this.close("Invalid or excessive audio from Realtime"); }
        };
        ws.onclose = ws.onerror = () => this.close("Realtime disconnected. Check model access and the connection.");
      }));
    } catch {
      this.close("Could not open Realtime. Check your local key, model access and quota.");
    }
  }
  watch(ms, message) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(message),ms);
  }
  close(error) {
    if (this.phase === "closed") return;
    this.phase = "closed";
    clearTimeout(this.timer);
    clearTimeout(this.limit);
    this.abort?.abort();
    for (const {ws} of this.peers.values()) {
      ws.onmessage = ws.onclose = ws.onerror = null;
      ws.close();
    }
    this.peers.clear();
    this.pending.clear();
    this.signal = this.example = this.lastTurn = null;
    this.timing.clear();
    this.queue.length = 0;
    this.brief = this.reply = null;
    this.emit({event:"closed", usage:this.usage(), ...(error ? {error} : {})});
  }
  send(id, message) {
    const ws = this.peers.get(id)?.ws;
    if (ws?.readyState !== 1 || ws.bufferedAmount > 2_000_000) {
      this.close("Realtime connection stalled");
      throw Error("Audio transport unavailable");
    }
    try { ws.send(JSON.stringify(message)); }
    catch { this.close("Realtime connection lost"); throw Error("Audio transport unavailable"); }
  }
  all(message) {
    for (const id of this.c.bots) this.send(id,message);
  }
  receive(id,e) {
    const peer = this.peers.get(id);
    if (e.type === "error") {
      if (e.error?.code === "response_cancel_not_active") return;
      this.close("Realtime rejected a request. Check voice, access and quota.");
      return;
    }
    if (e.type === "session.created") {
      this.send(id,{type:"session.update",session:sessionConfig(this.c,id)});
      return;
    }
    if (e.type === "session.updated" && this.phase === "connecting") {
      if (e.session?.audio?.input?.turn_detection !== null) return this.close("Provider turn control mismatch");
      peer.ready = true;
      if (this.c.bots.every(k => this.peers.get(k)?.ready)) {
        clearTimeout(this.timer);
        this.limit = setTimeout(() => this.close("Room time limit reached"), 15*60*1000);
        this.transition("listening");
      }
      return;
    }
    const r = this.reply;
    if (e.type === "response.created") {
      const request = this.pending.get(e.response.metadata?.turn);
      if (request?.id===id && !request.remote && typeof e.response.id==="string" && e.response.id.length<=512)
        request.remote=e.response.id;
      if (!r || r.id !== id || e.response.metadata?.turn !== String(r.n) || request?.remote!==e.response.id) {
        this.send(id,{type:"response.cancel",response_id:e.response.id});
        return;
      }
      r.remote = e.response.id;
      return;
    }
    if (e.type === "response.done") this.recordUsage(id,e.response);
    if (!r || r.done || r.id !== id || !r.remote || (e.response_id ?? e.response?.id) !== r.remote) return;
    if (e.type === "response.output_audio.delta") {
      const bytes = decode(e.delta, RATE*10);
      if (r.size + bytes.length > RATE*2*40 || !e.item_id || (r.item && r.item !== e.item_id)) throw Error();
      r.item = e.item_id;
      r.size += bytes.length;
      this.counts.outputSamples += bytes.length/2;
      if (this.c.bots.length > 1) r.audio.push(bytes);
      if (this.phase !== "speaking") this.transition("speaking");
      this.emit({event:"audio",bot:id,response:r.n,pcm:e.delta});
    } else if (e.type === "response.output_audio_transcript.done" && this.c.captions) {
      this.emit({event:"caption",bot:id,response:r.n,text:e.transcript.slice(0,3000)});
    } else if (e.type === "response.done") {
      if (e.response.status !== "completed" || !r.size) return this.close("The model did not complete a spoken reply");
      r.done = true;
      this.watch(45000,"Playback did not finish");
      this.emit({event:"drain",response:r.n,samples:r.size/2});
      if (r.heard===r.size/2) this.played(r.n,r.heard);
    }
  }
  next() {
    if (!this.queue.length) {
      clearTimeout(this.timer);
      this.transition("listening");
      return;
    }
    const id = this.queue.shift();
    this.reply = {id, n:++this.serial, size:0, heard:0, audio:[]};
    this.transition("thinking");
    this.watch(45000,"The voice model stopped responding");
    this.send(id,{type:"response.create",response:{
      output_modalities:["audio"], metadata:{turn:String(this.serial)},
      instructions:instructions(this.c,id,this.brief,this.spoken),
    }});
    this.pending.set(String(this.serial),{id});
    this.counts.requests++;
  }
  played(n,samples) {
    const r = this.reply;
    if (!r || r.n !== n) return;
    if (!Number.isInteger(samples) || samples<r.heard || samples>r.size/2) throw Error("Invalid playback position");
    this.counts.playedSamples += samples-r.heard;
    r.heard = samples;
    if (r.done && r.heard === r.size/2) {
      this.counts.replies++;
      this.share(r);
      this.spoken.push(bots[r.id].name);
      this.reply = null;
      this.next();
    }
  }
  share(r) {
    if (!r.heard || this.c.bots.length === 1) return;
    const data = new Uint8Array(r.heard*2);
    let offset = 0;
    for (const chunk of r.audio) {
      const piece = chunk.subarray(0, data.length-offset);
      data.set(piece,offset);
      offset += piece.length;
      if (offset === data.length) break;
    }
    const item = {type:"message",role:"user",content:[{type:"input_audio",audio:encode(data)}]};
    for (const other of this.c.bots) if (other !== r.id) {
      this.send(other,{type:"conversation.item.create",item});
      this.counts.sharedSamples += r.heard;
    }
  }
  interrupt() {
    const r = this.reply;
    if (!r) return;
    this.reply = null;
    this.queue.length = 0;
    clearTimeout(this.timer);
    if (r.remote && !r.done) this.send(r.id,{type:"response.cancel",response_id:r.remote});
    if (r.item) this.send(r.id,{type:"conversation.item.truncate",item_id:r.item,content_index:0,
      audio_end_ms:Math.floor(1000*r.heard/RATE)});
    this.share(r);
    this.timing.interrupted();
    this.counts.interruptions++;
    this.saveTiming();
    this.emit({event:"cut",response:r.n});
    this.transition("listening");
  }
  mute(value) {
    if (typeof value !== "boolean") throw Error("Mute requires a boolean");
    this.muted = value;
    this.timing.clear();
    if (value && this.phase === "recording") {
      this.signal = null;
      this.samples = 0;
      this.all({type:"input_audio_buffer.clear"});
      this.transition("listening");
    } else this.transition(this.phase);
  }
  begin() {
    if (this.muted || !["listening","thinking","speaking"].includes(this.phase)) throw Error("Microphone unavailable");
    if (this.reply && !this.c.bargeIn) throw Error("Wait or press interrupt");
    this.interrupt();
    this.example = this.lastTurn = null;
    this.signal = new TurnSignal();
    this.samples = 0;
    this.transition("recording");
  }
  frame(block) {
    if (this.muted || this.phase === "closed" || this.phase === "connecting" || this.phase === "idle" ||
        (this.reply && !this.c.bargeIn)) return;
    if (this.c.turns === "manual" && this.phase !== "recording") return;
    if (!(block instanceof Int16Array) || block.length !== FRAME) throw Error("Expected 20 ms PCM16 frames");
    this.counts.inputSamples += block.length;
    if (this.c.turns === "manual") this.append(block);
    else this.timing.push(block,this);
  }
  append(block,signal=measure(block)) {
    if (this.phase !== "recording" || this.muted || !(block instanceof Int16Array) || !block.length)
      throw Error("No active audio input");
    if (this.samples + block.length > RATE*30) {
      this.mute(true);
      throw Error("Turn exceeded 30 seconds. Unmute to try again.");
    }
    this.samples += block.length;
    this.signal.add(signal,this.timing.cutoff);
    const message={type:"input_audio_buffer.append",audio:encode(new Uint8Array(block.buffer,block.byteOffset,block.byteLength))};
    for (const id of this.c.bots) {
      this.send(id,message);
      this.counts.sentSamples += block.length;
    }
    this.onInput?.(block);
  }
  label(turn,label,own) {
    const last=this.lastTurn;
    if (!last || last.turn!==turn || last.label || this.c.mood==="off" || own!==true || !moods.includes(label))
      throw Error("Confirm your own latest turn and choose one mood");
    const train=this.c.mood==="personal" && this.timing.learn && !!this.example;
    if (train) {
      const p=this.profile[this.c.mode];
      teach(p.mood ??= {},label,this.example);
      this.saveTiming();
    }
    this.example=null;
    last.label=label;
    last.trained=train;
    return {...last};
  }
  saveTiming() {
    if (!this.timing.learn) return;
    const p = this.profile[this.c.mode] ??= {ratings:{}};
    p.timing = {...this.timing.model};
    this.emit({event:"learned",turns:p.timing.turns,interruptions:p.timing.interruptions});
  }
  commit() {
    if (this.phase !== "recording") throw Error("No active turn");
    this.timing.clear();
    if (this.samples < RATE/10) {
      this.signal = null;
      this.all({type:"input_audio_buffer.clear"});
      this.transition("listening");
      return;
    }
    this.all({type:"input_audio_buffer.commit"});
    this.counts.committedSamples += this.samples;
    this.timing.finished();
    this.lastTurn={turn:this.turn+1,...this.signal.summary()};
    if (this.c.mood==="personal") {
      const features=this.signal.features();
      this.lastTurn.match=closest(this.profile[this.c.mode]?.mood??{},features);
      this.lastTurn.eligible=!!features;
      if (this.timing.learn) this.example=features;
    }
    this.signal=null;
    this.saveTiming();
    this.spoken = [];
    this.queue = this.c.bots.map((_,i,a) => a[(i+this.turn)%a.length]);
    this.turn++;
    this.next();
  }
}
