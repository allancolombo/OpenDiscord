// V4: mede o nível do microfone no próprio processo de áudio e manda para a
// página a cada ~20 ms. Funciona mesmo com a aba em segundo plano, onde os
// timers da página ficam lentos.
class LevelProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.count = 0;
    this.every = Math.round(sampleRate * 0.02);
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) this.sum += ch[i] * ch[i];
      this.count += ch.length;
    } else {
      this.count += 128;
    }
    if (this.count >= this.every) {
      const rms = Math.sqrt(this.sum / this.count);
      this.port.postMessage(20 * Math.log10(Math.max(rms, 1e-6)));
      this.sum = 0;
      this.count = 0;
    }
    return true;
  }
}
registerProcessor('od-level', LevelProcessor);
