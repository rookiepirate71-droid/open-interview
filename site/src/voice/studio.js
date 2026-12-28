import { bots, configure, modes, models, styles, voices } from "./catalog.js";
import { rate, readProfile, suggest, clearMood } from "./profile.js";
import { moods } from "./acoustics.js";
import { Room } from "./room.js";
import { microphone } from "./audio.js";
import { energy, RATE } from "./timing.js";
import { particles } from "./particles.js";

const $ = id => document.getElementById(id);
const ids = Object.keys(bots);
const form = $("settings-form");
const storageKey = "oi.room.v1";
const starts = {
  free_conversation:"What’s on your mind? Start anywhere and let the conversation wander.",
  interview:"Name the role you want. Try an answer and hear a follow-up based on what you said.",
  language:"Choose a language and a situation. Practice the conversation at your own pace.",
  social_skills:"Try opening a conversation, saying no or asking for something that matters.",
  study:"Recall an idea from memory. Get one question at a time and a hint if you need it.",
  speech_practice:"Say the opening of your talk. Listen for one way to make it clearer, then try it again.",
  debate:"Take a position and test it against a counterargument. You can change your mind.",
  pitch:"Explain your idea in one breath. Find the detail that makes someone lean in.",
};
const colors = ["#3945ef","#d34b2d","#6e3ab9","#087355","#1269a8","#ad376e"];
let config = configure(), device = {}, active, preview, local = {}, amplitude = 0;
const notice = text=>{
  $("status").textContent=text;
  $("status").toggleAttribute("data-ended",text==="Room ended.");
};
const pressed = (el,on)=>el.setAttribute("aria-pressed",String(on));
function openDialog(id) { if (!$(id).open) $(id).showModal(); }
function element(tag,text) {
  const node=document.createElement(tag);
  if (text) node.textContent=text;
  return node;
}
document.querySelectorAll("[data-close]").forEach(el=>el.onclick=()=>el.closest("dialog").close());

function loadPreferences() {
  try {
    const record=JSON.parse(localStorage.getItem(storageKey)??"null");
    if (record) {
      device=readProfile(record.data);
      if (["device","paused"].includes(record.learning)) config=configure({learning:record.learning},config);
    }
  } catch { notice("Could not read preferences. Reset them in Voice settings to start again."); }
}
function savePreferences(profile=device) {
  try {
    localStorage.setItem(storageKey,JSON.stringify({learning:["device","paused"].includes(config.learning)?config.learning:"off",data:readProfile(profile)}));
    return true;
  } catch { notice("Preferences could not be saved in this browser."); return false; }
}
function avatar(index) {
  const ns="http://www.w3.org/2000/svg", svg=document.createElementNS(ns,"svg");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("viewBox","-24 -24 48 48");
  for (let i=0;i<12;i++) {
    const petal=document.createElementNS(ns,"path");
    petal.setAttribute("d",[
      "M-2 0L0-21 5-16Z","M0-1L-6-19 2-17 4-5Z","M-1-3Q-7-23 0-21Q6-20 1-3Z",
      "M-3 0L-3-20H2V0Z","M1-1L-5-14 3-21 1-7Z","M-2-3Q-13-16 4-20L0-4Z",
    ][index]);
    petal.setAttribute("fill",colors[index]);
    petal.setAttribute("opacity",String(.58+.21*(i%3)));
    petal.setAttribute("transform","rotate("+i*30+")");
    svg.append(petal);
  }
  return svg;
}

for (const [i,[id,[name]]] of Object.entries(modes).entries()) {
  const button=element("button");
  button.dataset.mode=id;
  button.append(element("small","0"+(i+1)),name);
  button.onclick=()=>update({mode:id});
  $("modes").append(button);
}
for (const [i,id] of ids.entries()) {
  const button=element("button"), text=element("span");
  button.dataset.bot=id;
  text.append(element("strong",bots[id].name),element("small",bots[id].role));
  button.append(avatar(i),text);
  button.onclick=()=>choose(id);
  $("bots").append(button);
}
function choose(id) {
  const group=config.bots.length>1;
  let selected=[id];
  if (group) {
    const others=config.bots.filter(b=>b!==id);
    if (others.length!==config.bots.length) {
      if (others.length===1) return notice("Groups need at least two voices. Select One to one to keep a single partner.");
      selected=others;
    } else if (others.length===3) return notice("Choose up to three partners. Deselect one to swap.");
    else selected=[...others,id];
  }
  update({bots:selected});
}
$("solo").onclick=()=>update({bots:[config.bots[0]]});
$("group").onclick=()=>{
  if (config.bots.length===1) update({bots:[config.bots[0],config.bots[0]==="sol"?"mira":"sol"]});
};
for (const [id,step] of [["prev",-1],["next",1]]) {
  $(id).onclick=()=>update({bots:[ids[(ids.indexOf(config.bots[0])+step+ids.length)%ids.length]]});
}
function update(changes) {
  try {
    config=configure(changes,config);
    notice("");
    $("consent").checked=false;
    $("tokens").replaceChildren();
    render();
  } catch (error) { notice(error.message); }
}
function render() {
  const {mode,bots:selected,learning}=config, first=selected[0], solo=selected.length===1;
  $("dial-name").textContent=bots[first].name;
  $("dial-role").textContent=bots[first].role;
  $("dial-count").textContent="0"+(ids.indexOf(first)+1)+" / 06";
  pressed($("solo"),solo);
  pressed($("group"),!solo);
  for (const el of $("modes").children) pressed(el,el.dataset.mode===mode);
  for (const el of $("bots").children) pressed(el,selected.includes(el.dataset.bot));
  $("lineup").textContent=selected.map(k=>bots[k].name).join(" + ");
  $("mode-title").textContent=modes[mode][0];
  $("prompt").textContent=starts[mode];
  const offer=suggest(config,learning==="session"?{}:device);
  $("reason").textContent=(solo?"":"Choose two or three voices. ")+"Suggested for this mode — "+bots[offer.bot].name+". "+offer.reason;
  $("suggest").hidden=selected.includes(offer.bot) || selected.length===3;
  $("suggest").textContent=(solo?"Choose ":"Add ")+bots[offer.bot].name;
  $("suggest").onclick=()=>choose(offer.bot);
  $("cost").textContent=config.model+" · "+selected.length+" billed session"+(solo?"":"s")+". Each AI partner receives your audio"+(solo?".":" and hears the others.");
  $("access").textContent=local.voice?"Connected locally":$("tokens").children.length?"Voice keys":"Connect voice";
  $("context").hidden=!local.context;
  $("source-name").textContent=preview && $("attach").checked?" · Attached for one room":"";
  $("source").textContent=preview?"Review source":"Add a source";
}

function options(select,list,selected) {
  select.replaceChildren(...list.map(id=>new Option(id,id,false,id===selected)));
}
function readSliders() {
  for(const [name,unit] of [["speed","×"],["threshold"," dB"],["silenceMs"," ms"]])
    $(name+"-out").textContent=form.elements[name].value+unit;
}
$("tune").onclick=()=>{
  $("settings-notice").textContent="";
  const fields=form.elements;
  options(fields.style,styles,config.style);
  options(fields.model,models,config.model);
  for (const name of ["length","speed","silenceMs","threshold","turns","learning","mood"]) fields.namedItem(name).value=config[name];
  for (const name of ["bargeIn","captions"]) fields.namedItem(name).checked=config[name];
  $("voice-fields").replaceChildren(...config.bots.map(id=>{
    const label=element("label",bots[id].name+"’s voice");
    const select=element("select");
    select.name="voice-"+id;
    options(select,voices,config.voices[id]??bots[id].voice);
    label.append(select);
    return label;
  }));
  $("data-view").textContent=Object.keys(device).length?JSON.stringify(device,null,2):"No saved preferences.";
  $("forget-mood").hidden=!Object.values(device).some(mode=>mode.mood);
  readSliders();
  openDialog("settings");
};
form.oninput=readSliders;
form.onsubmit=e=>{
  e.preventDefault();
  const fields=form.elements, change={voices:{...config.voices}};
  for (const name of ["model","style","length","turns","learning","mood"]) change[name]=fields.namedItem(name).value;
  for (const name of ["speed","threshold","silenceMs"]) change[name]=fields.namedItem(name).valueAsNumber;
  for (const name of ["bargeIn","captions"]) change[name]=fields.namedItem(name).checked;
  for (const id of config.bots) change.voices[id]=fields.namedItem("voice-"+id).value;
  try { configure(change,config); }
  catch (error) { $("settings-notice").textContent=error.message;return; }
  const wasSaved=["device","paused"].includes(config.learning);
  update(change);
  if (wasSaved || ["device","paused"].includes(config.learning)) savePreferences();
  $("settings").close();
};
$("forget-mood").onclick=()=>{
  if (!confirm("Delete all mood examples on this browser and keep other preferences?")) return;
  const cleaned=readProfile(device);
  clearMood(cleaned);
  if (!savePreferences(cleaned)) {
    $("settings-notice").textContent="Could not delete mood examples on this browser.";
    return;
  }
  device=cleaned;
  $("forget-mood").hidden=true;
  $("data-view").textContent=JSON.stringify(device,null,2);
  $("settings-notice").textContent="Mood examples deleted.";
};
$("forget").onclick=()=>{
  if (!confirm("Delete every saved pause estimate, partner rating and mood example on this browser?")) return;
  try {
    localStorage.removeItem(storageKey);
    $("room-usage").hidden=true;
    device={};
    $("data-view").textContent="No saved preferences.";
    form.elements.learning.value="off";
    form.elements.mood.value="off";
    $("forget-mood").hidden=true;
    update({learning:"off",mood:"off"});
  } catch { $("settings-notice").textContent="Could not remove local preferences."; }
};

const companion = location.protocol==="http:" && location.hostname==="127.0.0.1";
async function post(path,body={},signal) {
  if (!companion) throw Error("Use the private link from the local companion.");
  const res=await fetch("/local/"+path,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal,
    mode:"same-origin",cache:"no-store",redirect:"error",
  });
  if (!res.ok) {
    const info=await res.json().catch(()=>null);
    throw Error(info?.error || "Cannot reach this account. Reopen the local companion.");
  }
  return res.json();
}
async function connectLocal() {
  if (!companion) return;
  const ticket=new URLSearchParams(location.hash.slice(1)).get("owner");
  if (ticket) history.replaceState(null,"",location.pathname);
  try {
    if (ticket) await post("unlock",{ticket});
    local=await post("status");
    $("sign-in").hidden=local.connected;
    $("research").hidden=!local.connected;
    render();
  } catch (e) {
    if (ticket) notice(e.message);
  }
}
$("access").onclick=()=>{
  $("local-guide").hidden=!!local.voice;
  $("connected").hidden=!local.voice;
  if (!local.voice && !$("tokens").children.length) {
    for (const id of config.bots) {
      const label=element("label",bots[id].name);
      const input=element("input");
      input.id="secret-"+id;
      input.type="password";
      input.placeholder="ek_…";
      input.maxLength=2048;
      input.autocomplete="off";
      label.append(input);
      $("tokens").append(label);
    }
  }
  openDialog("keys");
};
$("keys").onclose=()=>{
  if ([...$("tokens").querySelectorAll("input")].some(input=>input.value && !/^ek_[\w.-]+$/.test(input.value))) {
    $("tokens").replaceChildren();
    notice("Use only short-lived keys starting with ek_. Other entries were discarded.");
  }
  render();
};
function clearBrief() {
  preview=null;
  $("evidence").hidden=true;
  $("attach").checked=false;
  $("topic").value=$("passage").textContent=$("citation").textContent=$("source-notice").textContent="";
  $("citation").removeAttribute("href");
  render();
}
$("source").onclick=()=>openDialog("sources");
$("sources").onclose=()=>{ $("consent").checked=false;render(); };
$("sign-in").onclick=async()=>{
  const popup=window.open("about:blank","_blank");
  if (!popup) { $("source-notice").textContent="Allow this window to open and try again.";return; }
  popup.opener=null;
  try {
    const {url}=await post("login");
    if (new URL(url).origin!=="https://mcp.context.dev") throw Error("Unexpected authorization host");
    popup.location.replace(url);
    $("source-notice").textContent="Return here when you’ve finished signing in.";
  } catch(e) { popup.close(); $("source-notice").textContent=e.message; }
};
window.addEventListener("focus",async()=>{
  if (!local.context || !$("sources").open) return;
  await connectLocal();
  if (local.connected) $("source-notice").textContent="Connected for this local session.";
});
$("lookup").onclick=async()=>{
  const topic=$("topic").value.trim();
  if (!topic) { $("source-notice").textContent="Enter a public page or a short topic.";return; }
  clearBrief();
  $("topic").value=topic;
  $("lookup").disabled=true;
  $("source-notice").textContent="Reading one result…";
  try {
    preview=await post("lookup",{confirm:true,[$("kind").value]:topic});
    $("citation").href=preview.source;
    $("citation").textContent=preview.title+" · "+new URL(preview.source).hostname+" ↗";
    $("passage").textContent=preview.text;
    $("evidence").hidden=false;
    $("source-notice").textContent="Check the source before sharing it.";
  } catch(e) { $("source-notice").textContent=e.message; }
  finally { $("lookup").disabled=false;render(); }
};
$("disconnect").onclick=async()=>{
  clearBrief();
  try { await post("disconnect"); await connectLocal(); }
  catch(e) { $("source-notice").textContent=e.message; }
};

function level(value) {
  amplitude=Math.min(1,Math.max(0,value));
  $("meter").value=amplitude;
}
function turnCounts(u) {
  return `${u.turns} ${u.turns===1?"turn":"turns"} · ${u.replies} ${u.replies===1?"reply":"replies"} played · ${u.interruptions} interrupted`;
}
function showUsage(u) {
  const seconds=n=>(n/RATE).toFixed(2)+" s";
  $("usage-turns").textContent=turnCounts(u);
  $("usage-audio").textContent=`${seconds(u.committedSamples)} in sent turns · ${seconds(u.playedSamples)} played. Across all partners, ${seconds(u.sentSamples)} of mic audio sent and ${seconds(u.sharedSamples)} of replies shared.`;
  const tokens=u.reports ? `${u.totalTokens} tokens reported (${u.inputTokens} in, ${u.outputTokens} out).` : "No token usage reported.";
  $("usage-tokens").textContent=`${tokens} Usage received for ${u.reports} of ${u.requests} requests.`;
  $("room-usage").hidden=false;
}
function reviewTurn(last) {
  $("turn-review").hidden=!last;
  $("turn-review").open=false;
  $("quality").textContent="";
  $("mood-note").textContent="";
  $("mood-form").hidden=true;
  $("mood-label").replaceChildren();
  if (!last) return;
  const level=last.levelDb===null?"No clear speech":`${last.levelDb} dBFS average`;
  const warning=last.clippedFrames?" Clipping detected. Try moving back from the microphone.":"";
  $("quality").textContent=`${level} · ${last.voicedMs} ms voiced · longest pause ${last.longestPauseMs} ms.${warning}`;
  if (config.mood==="off") return;
  if (last.label) {
    $("mood-note").textContent=`You chose ${last.label}. ${last.trained?"Example added.":"Self-report only."}`;
    return;
  }
  $("mood-form").hidden=false;
  $("mood-form").dataset.turn=String(last.turn);
  $("mood-label").replaceChildren(new Option("Choose a mood",""),...moods.map(x=>new Option(x,x)));
  if (config.mood==="personal") {
    $("mood-note").textContent=last.match?`Closest to your “${last.match}” examples.`:
      last.eligible?"No clear match yet.":"This turn is too short or noisy for training.";
    if (config.learning==="paused") $("mood-note").textContent+=" Learning is paused.";
  }
}
$("mood-form").onsubmit=e=>{
  e.preventDefault();
  if (!active?.room) return;
  try {
    const last=active.room.label(Number(e.currentTarget.dataset.turn),$("mood-label").value,true);
    reviewTurn(last);
    $("turn-review").open=true;
  } catch (error) { $("mood-note").textContent=error.message; }
};
function finish(message="") {
  const old=active;
  if (!old) return;
  active=undefined;
  clearTimeout(old.timeout);
  old.controller.abort();
  old.room?.close();
  reviewTurn(null);
  if (old.room) showUsage(old.room.usage());
  level(0);
  document.querySelector(".specimen").append($("art"));
  $("caption").textContent="";
  $("live").close();
  if (!old.check) {
    $("consent").checked=false;
    clearBrief();
  }
  render();
  if (message) notice(message);
}
function state(e) {
  if (active.reviewed!==e.lastTurn?.turn) {
    active.reviewed=e.lastTurn?.turn;
    reviewTurn(e.lastTurn);
  }
  $("live-counts").textContent=e.usage.turns?turnCounts(e.usage):"";
  const manual=config.turns==="manual", recording=e.phase==="recording";
  const ready=e.phase!=="connecting", reply=!!e.speaker;
  const canTalk=ready && !e.muted && (!reply || config.bargeIn);
  active.mic.listen(canTalk && (!manual || recording));
  $("live-title").textContent=({
    connecting:"Connecting…", listening:e.muted?"Muted":manual?"Your turn":"Listening",
    recording:"Listening",thinking:bots[e.speaker]?.name+" is thinking",
    speaking:bots[e.speaker]?.name+" is speaking",
  })[e.phase];
  $("live-info").textContent=!ready?"Opening a voice session for each partner.":
    reply?(e.muted?"Your microphone is muted.":config.bargeIn && !manual?"Speak or press Interrupt to take your turn.":"Press Interrupt to take your turn."):
    e.muted?"Unmute when you’re ready.":manual?(recording?"Press Send when you’ve finished.":"Press Start turn to speak."):"Start speaking. Pause for "+e.waitMs+" ms to send.";
  $("turn").hidden=!manual || !ready;
  $("turn").disabled=!canTalk;
  $("turn").textContent=recording?"Send":"Start turn";
  $("mute").hidden=!ready;
  $("mute").textContent=e.muted?"Unmute":"Mute";
  $("cut").hidden=!reply;
  if (recording || e.phase==="thinking") $("caption").textContent="";
  if (!canTalk && !reply) level(0);
}
function receive(call,e) {
  if (active!==call) return;
  if (e.event==="closed") { finish(e.error||"Room ended."); return; }
  if (e.event==="state") state(e);
  if (e.event==="caption") $("caption").textContent=e.text;
  if (e.event==="learned" && config.learning==="device") savePreferences();
  if (["audio","drain","cut"].includes(e.event)) call.mic.output(e);
  if (e.event==="cut") { $("caption").textContent="";level(0); }
  if (e.event==="audio" && call.response!==e.response) {
    call.response=e.response;
    call.bot=e.bot;
    $("vote").open=false;
    $("rate-label").textContent="Rate "+bots[e.bot].name+"’s reply";
    $("vote").hidden=!["device","session"].includes(config.learning);
  }
}
function input(call,data) {
  if (active!==call) return;
  try {
    const room=call.room;
    if (data.op==="frame") {
      if (room?.phase!=="speaking") level((energy(data.samples)+58)/48);
      room?.frame(data.samples);
    } else if (data.op==="played" && room?.reply?.n===data.response) {
      level(data.level);
      room.played(data.response,data.samples);
    }
  } catch(error) { finish(error.message); }
}
async function start(check=false) {
  if (active) return;
  notice("");
  const keys=new Map();
  if (!check) {
    if (!local.voice) {
      for (const id of config.bots) {
        const key=$("secret-"+id)?.value;
        if (!key || !/^ek_[\w.-]+$/.test(key)) { $("access").click();return; }
        keys.set(id,key);
      }
    }
    if (!$("consent").checked) { notice("Approve audio sharing and usage charges before joining.");$("consent").focus();return; }
    $("tokens").replaceChildren();
  }
  const call=active={check,controller:new AbortController()};
  const {signal}=call.controller;
  $("live-art").append($("art"));
  $("live-title").textContent="Allow microphone access";
  $("live-counts").textContent="";
  reviewTurn(null);
  $("live-info").textContent=check?"This check stays on your device.":"You can leave at any time.";
  $("live-mode").textContent=check?"Mic check":modes[config.mode][0]+" · "+$("lineup").textContent;
  for (const id of ["vote","mute","cut","turn"]) $(id).hidden=true;
  $("end").textContent=check?"Done":"End room";
  openDialog("live");
  try {
    call.mic=await microphone(signal,data=>input(call,data),message=>{if (active===call) finish(message);});
    if (signal.aborted) return;
    if (check) {
      call.mic.listen(true);
      $("live-title").textContent="Say something";
      $("live-info").textContent="Watch the level move. Audio stays here and stops after 20 seconds.";
      call.timeout=setTimeout(()=>finish(),20000);
      return;
    }
    call.room=new Room(config,e=>receive(call,e),{profile:device,brief:$("attach").checked?preview:null});
    await call.room.start(async(model,id,abort)=>local.voice?
      (await post("key",{model,consent:true},abort)).value:keys.get(id),true);
  } catch(e) {
    if (!signal.aborted) finish(e.message || "Could not open your microphone.");
  } finally { keys.clear(); }
}
for(const id of ["check","quick-mic"]) $(id).onclick=()=>start(true);
$("join").onclick=()=>start();
$("end").onclick=()=>finish(active.check?"":"Room ended.");
$("live").oncancel=e=>{e.preventDefault();finish();};
window.addEventListener("pagehide",()=>{finish();$("tokens").replaceChildren();clearBrief();});
function control(action) {
  if (!active?.room) return;
  try { action(active.room); }
  catch (error) { finish(error.message); }
}
$("mute").onclick=()=>control(room=>room.mute(!room.muted));
$("turn").onclick=()=>control(room=>room.phase==="recording"?room.commit():room.begin());
$("cut").onclick=()=>control(room=>room.interrupt());
for (const id of ["yes","no"]) $(id).onclick=()=>{
  rate(config,active.room.profile,active.bot,id==="yes");
  if (config.learning==="device") savePreferences();
  $("vote").hidden=true;
};

loadPreferences();
render();
void connectLocal();
void particles($("particles"),()=>amplitude).catch(()=>{ $("particles").hidden=true; });
