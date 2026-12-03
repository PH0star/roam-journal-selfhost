class JournalMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples=new Float32Array(2048);
    this.used=0;
    this.running=true;
    this.port.onmessage=event=>{
      if (event.data!=="finish") return;
      this.running=false;
      if (this.used) this.port.postMessage(this.samples.slice(0,this.used));
      this.port.postMessage("finished");
    };
  }
  process(inputs) {
    const channel=inputs[0]?.[0];
    if (!channel || !this.running) return this.running;
    for(let i=0;i<channel.length;i++) {
      this.samples[this.used++]=channel[i];
      if(this.used===this.samples.length) {
        this.port.postMessage(this.samples,[this.samples.buffer]);
        this.samples=new Float32Array(2048); this.used=0;
      }
    }
    return true;
  }
}
registerProcessor("journal-microphone",JournalMicrophone);
