import { RATE } from "./timing.js";
import { decode } from "./room.js";

// Start only in the user's click handler. An abandoned getUserMedia prompt can still resolve later.
export async function microphone(signal,onMessage,onError) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode)
    throw Error("Open this app on HTTPS or localhost with microphone support.");
  const context=new AudioContext({sampleRate:RATE,latencyHint:"interactive"});
  let stream, node;
  function close() {
    if (node) {
      node.port.onmessage=node.onprocessorerror=null;
      node.port.close();
      node.disconnect();
    }
    stream?.getTracks().forEach(track=>track.stop());
    if (context.state!=="closed") void context.close().catch(()=>{});
    signal.removeEventListener("abort",close);
  }
  signal.addEventListener("abort",close,{once:true});
  try {
    signal.throwIfAborted();
    await context.resume();
    if (context.sampleRate!==RATE) throw Error("Your browser needs 24 kHz audio support");
    await context.audioWorklet.addModule(new URL("./duplex.js",import.meta.url));
    signal.throwIfAborted();
    stream=await navigator.mediaDevices.getUserMedia({audio:{
      channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true,
    }});
    signal.throwIfAborted();
    const track=stream.getAudioTracks()[0];
    track.enabled=false;
    track.onended=()=>onError("The microphone disconnected.");
    node=new AudioWorkletNode(context,"oi-duplex",{outputChannelCount:[1],channelCount:1,channelCountMode:"explicit"});
    node.onprocessorerror=()=>onError("The audio device stopped. Rejoin to try again.");
    node.port.onmessage=({data})=>onMessage(data);
    context.createMediaStreamSource(stream).connect(node).connect(context.destination);
    let enabled=false;
    return {
      listen(value) {
        if (enabled===value) return;
        enabled=track.enabled=value;
        node.port.postMessage({op:"listen",enabled});
      },
      output(e) {
        const response=e.response;
        if (e.event==="audio") {
          const samples=new Int16Array(decode(e.pcm,RATE*10).buffer);
          node.port.postMessage({op:"audio",response,samples},[samples.buffer]);
        } else if (e.event==="drain" || e.event==="cut")
          node.port.postMessage({op:e.event,response,samples:e.samples});
      },
    };
  } catch (error) {
    close();
    if (error.name==="NotAllowedError") throw Error("Microphone permission is off. Allow access and try again.");
    throw error;
  }
}
