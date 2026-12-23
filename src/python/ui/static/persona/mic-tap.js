/* Hands the microphone's samples to the page, for the live transcript. */
registerProcessor('mic-tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(2048); this.at = 0; }
  process([input]) {
    const x = input[0];
    if (!x) return true;
    this.block.set(x, this.at);
    this.at += x.length;
    if (this.at >= this.block.length) { this.port.postMessage(this.block.slice()); this.at = 0; }
    return true;
  }
});
