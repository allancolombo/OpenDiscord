// A bounded stereo queue keeps capture timing independent of WebSocket delivery bursts.
class ScreenAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 24000; // 250 ms of interleaved stereo at 48 kHz.
    this.samples = new Float32Array(this.capacity);
    this.read = 0;
    this.size = 0;
    this.started = false;
    this.port.onmessage = ({ data }) => {
      const input = new Float32Array(data);
      if (input.length % 2) return;
      // Keep the latest audio if the page was suspended or delivery stalled.
      const from = Math.max(0, input.length - this.capacity);
      const discard = Math.max(0, this.size + input.length - from - this.capacity);
      this.read = (this.read + discard) % this.capacity;
      this.size -= discard;
      for (let i = from; i < input.length; i++) {
        this.samples[(this.read + this.size++) % this.capacity] = input[i];
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output?.length) return true;
    // Buffer 40 ms to absorb scheduling jitter; refill after an underrun.
    if (!this.started && this.size >= 3840) this.started = true;
    for (let frame = 0; frame < output[0].length; frame++) {
      const available = this.started && this.size >= 2;
      for (let channel = 0; channel < output.length; channel++) {
        output[channel][frame] = available ? this.samples[(this.read + channel % 2) % this.capacity] : 0;
      }
      if (available) {
        this.read = (this.read + 2) % this.capacity;
        this.size -= 2;
      } else {
        this.started = false;
      }
    }
    return true;
  }
}

registerProcessor('screen-audio', ScreenAudioProcessor);
