export const maxVoiceSeconds=30;
const outputRate=16000;

export function encodeVoice(chunks, rate) {
  const length=Math.min(Math.floor(rate*maxVoiceSeconds),chunks.reduce((n,c)=>n+c.length,0));
  if (!length) throw Error("沒有收到錄音，請檢查麥克風後重錄");
  const source=new Float32Array(length);
  let written=0;
  for(const chunk of chunks) {
    const count=Math.min(chunk.length,length-written);
    if(!count) break;
    source.set(chunk.subarray(0,count),written); written+=count;
  }
  const frames=Math.max(1,Math.floor(length*outputRate/rate)), buffer=new ArrayBuffer(44+frames*2);
  const view=new DataView(buffer);
  const tag=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  tag(0,"RIFF");view.setUint32(4,buffer.byteLength-8,true);tag(8,"WAVE");tag(12,"fmt ");
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,outputRate,true);view.setUint32(28,outputRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
  tag(36,"data");view.setUint32(40,frames*2,true);
  for(let i=0;i<frames;i++) {
    const from=Math.floor(i*rate/outputRate), end=Math.min(length,Math.max(from+1,Math.floor((i+1)*rate/outputRate)));
    let sum=0;
    for(let j=from;j<end;j++) sum+=source[j];
    const value=Math.max(-1,Math.min(1,sum/(end-from)));
    view.setInt16(44+i*2,Math.round(value*(value<0?32768:32767)),true);
  }
  return new Blob([buffer],{type:"audio/wav"});
}

export function microphone() {
  let context,stream,input,processor,silent,finishWorklet,finishTimer,disposed=false,received=0;
  const chunks=[];
  function add(samples) {
    const remaining=Math.floor(context.sampleRate*maxVoiceSeconds)-received;
    if(disposed || remaining<=0) return;
    const copy=samples.slice(0,remaining);
    chunks.push(copy); received+=copy.length;
  }
  function dispose() {
    disposed=true;
    for(const track of stream?.getTracks()||[]) track.stop();
    input?.disconnect(); processor?.disconnect(); silent?.disconnect();
    finishWorklet?.(); clearTimeout(finishTimer);
    if(context && context.state!=="closed") context.close().catch(()=>{});
  }
  async function start() {
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio||!navigator.mediaDevices?.getUserMedia) throw Error("請使用支援麥克風的瀏覽器，以 HTTPS 開啟旅途手帳");
    context=new Audio();
    try {
      const resumed=context.resume(); resumed.catch(()=>{});
      stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true},video:false});
      if(disposed) { dispose(); return false; }
      await resumed;
      if(disposed) return false;
      input=context.createMediaStreamSource(stream);
      silent=context.createGain(); silent.gain.value=0;
      if(context.audioWorklet && typeof AudioWorkletNode==="function") {
        try {
          await context.audioWorklet.addModule("/js/voice-processor.js");
          if(disposed) return false;
          processor=new AudioWorkletNode(context,"journal-microphone");
          processor.port.onmessage=({data})=>{if(data==="finished")finishWorklet?.();else add(data);};
        } catch { if(disposed)return false; }
      }
      if(!processor) {
        processor=context.createScriptProcessor(2048,1,1);
        processor.onaudioprocess=e=>add(e.inputBuffer.getChannelData(0));
      }
      input.connect(processor); processor.connect(silent); silent.connect(context.destination);
      return true;
    } catch(e) {
      dispose();
      if(e.name==="NotAllowedError") throw Error("麥克風權限尚未開啟，可在瀏覽器的網站權限中允許錄音");
      if(e.name==="NotFoundError") throw Error("找不到麥克風，請連接裝置後重試");
      throw e;
    }
  }
  async function stop() {
    if(processor?.port&&!disposed) await new Promise(resolve=>{
      finishWorklet=resolve;
      finishTimer=setTimeout(resolve,350);
      processor.port.postMessage("finish");
    });
    const rate=context.sampleRate; dispose();
    return encodeVoice(chunks,rate);
  }
  return {start,stop,dispose};
}
export function audioData(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(",")[1]);
    reader.onerror=()=>reject(Error("無法讀取錄音，請重新錄製"));
    reader.readAsDataURL(blob);
  });
}
