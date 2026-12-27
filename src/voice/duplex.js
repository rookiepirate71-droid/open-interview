import { FRAME, RATE } from "./timing.js";

// AudioWorklet thread. One uncompressed PCM stream in each direction, no microphone sidetone.
class Duplex extends AudioWorkletProcessor {
  constructor() {
    super();
    if (sampleRate !== RATE) throw Error("Expected 24 kHz audio");
    this.frame=new Int16Array(FRAME);
    this.used=0;
    this.listening=false;
    this.clear();
    this.port.onmessage=({data})=>{
      if (data.op==="listen") {
        this.listening=data.enabled;
        this.used=0;
      } else if (data.op==="cut") {
        if (this.response===data.response) this.clear();
      } else if (data.op==="audio") {
        if (this.response!==data.response) {
          this.clear();
          this.response=data.response;
        }
        this.parts.push(data.samples);
      } else if (data.op==="drain" && this.response===data.response) {
        this.total=data.samples;
        if (this.sent===this.total) this.report();
      }
    };
  }
  clear() {
    this.parts=[];
    this.total=this.response=null;
    this.offset=this.sent=this.last=this.sum=0;
  }
  report() {
    const level=Math.min(1,Math.sqrt(this.sum/Math.max(1,this.sent-this.last))*5);
    this.sum=0;
    this.last=this.sent;
    this.port.postMessage({op:"played",response:this.response,samples:this.sent,level});
    if (this.sent===this.total) this.clear();
  }
  process(inputs,outputs) {
    const input=inputs[0]?.[0], out=outputs[0][0];
    if (this.listening && input) {
      for (let i=0;i<input.length;i++) {
        this.frame[this.used++]=Math.min(32767,Math.max(-32768,input[i]*32768));
        if (this.used===FRAME) {
          this.port.postMessage({op:"frame",samples:this.frame},[this.frame.buffer]);
          this.frame=new Int16Array(FRAME);
          this.used=0;
        }
      }
    }
    let i=0;
    while (this.parts.length && i<out.length) {
      const head=this.parts[0];
      while (i<out.length && this.offset<head.length) out[i++]=head[this.offset++]/32768;
      if (this.offset===head.length) { this.offset=0; this.parts.shift(); }
    }
    for (let j=0;j<i;j++) this.sum+=out[j]*out[j];
    this.sent+=i;
    if (i && (this.sent-this.last>=FRAME || !this.parts.length)) this.report();
    return true;
  }
}
registerProcessor("oi-duplex",Duplex);
