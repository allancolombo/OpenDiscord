/**
 * Portão suave depois do RNNoise. O RNNoise tira ruído, mas deixa passar qualquer voz,
 * inclusive a de quem está longe (TV, outra pessoa na sala, jogo no alto-falante). Essas vozes
 * chegam bem mais baixas que a de quem fala no microfone; aqui tudo que fica abaixo do limite
 * (relativo ao pico recente da própria voz) é atenuado, com ataque rápido e soltura lenta
 * para não cortar o começo nem o fim das palavras.
 */
class NoiseGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.env = 0; // envelope do sinal (linear)
    this.peak = 0.05; // pico recente da voz
    this.gain = 0;
    this.hold = 0;
  }
  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (!output) return true;
    if (!input) { output.fill(0); return true; }
    const sr = sampleRate;
    const envAttack = Math.exp(-1 / (0.002 * sr));
    const envRelease = Math.exp(-1 / (0.06 * sr));
    const peakDecay = Math.exp(-1 / (4 * sr));
    const gainOpen = 1 - Math.exp(-1 / (0.004 * sr));
    const gainClose = 1 - Math.exp(-1 / (0.12 * sr));
    const holdSamples = 0.2 * sr;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const a = Math.abs(x);
      this.env = a > this.env ? envAttack * this.env + (1 - envAttack) * a : envRelease * this.env + (1 - envRelease) * a;
      this.peak = Math.max(this.env, this.peak * peakDecay, 0.01);
      // Limite: ~22 dB abaixo do pico da própria voz, nunca abaixo de -54 dBFS.
      const threshold = Math.max(this.peak * 0.08, 0.002);
      if (this.env >= threshold) this.hold = holdSamples;
      else if (this.hold > 0) this.hold--;
      // Fechado: atenua ~30 dB (não zera, para não soar "cortado").
      const target = this.hold > 0 ? 1 : 0.03;
      this.gain += (target - this.gain) * (target > this.gain ? gainOpen : gainClose);
      output[i] = x * this.gain;
    }
    return true;
  }
}
registerProcessor('noise-gate', NoiseGate);
