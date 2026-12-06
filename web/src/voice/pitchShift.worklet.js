/**
 * Modificador de voz: muda o tom (mais grave ou mais aguda) sem mudar a velocidade da fala.
 *
 * Linha de atraso com duas leituras: cada leitura percorre o áudio guardado numa velocidade
 * diferente da gravação (mais rápido = mais agudo, mais devagar = mais grave). Quando uma leitura
 * chega ao fim da janela, ela pula de volta; o pulo acontece com o volume dela em zero, enquanto a
 * outra, meia janela adiante, cobre a voz. É o método clássico dos pedais de efeito: leve e com
 * ~20 ms de atraso, e um pouco metálico, o que combina com efeito de voz.
 *
 * Tom natural (razão 1): a voz passa direto, sem a linha de atraso (com uma transição curta para
 * não estalar ao ligar ou desligar).
 */
class PitchShift extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'ratio', defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.win = Math.round(0.04 * sampleRate); // janela de 40 ms
    let size = 1;
    while (size < this.win + 4) size <<= 1;
    this.buf = new Float32Array(size);
    this.mask = size - 1;
    this.w = 0; // posição da última amostra gravada
    this.phase = 0; // posição da 1ª leitura dentro da janela (0..1)
    this.wet = 0; // quanto do som sai com o tom mudado (0..1)
    this.wetStep = 1 / (0.02 * sampleRate);
  }

  /** Amostra de `delay` amostras atrás (com fração, interpolada). */
  read(delay) {
    const pos = this.w - delay;
    const i = Math.floor(pos);
    const a = this.buf[i & this.mask];
    const b = this.buf[(i + 1) & this.mask];
    return a + (b - a) * (pos - i);
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;
    const ratio = parameters.ratio[0];
    const target = Math.abs(ratio - 1) > 1e-4 ? 1 : 0;
    const win = this.win;
    const step = (1 - ratio) / win;
    const mask = this.mask;

    // Tom natural e já sem transição: só guarda (para ligar sem buraco) e deixa passar.
    if (target === 0 && this.wet === 0) {
      for (let i = 0; i < output.length; i++) {
        const x = input ? input[i] : 0;
        this.w = (this.w + 1) & mask;
        this.buf[this.w] = x;
        output[i] = x;
      }
      return true;
    }

    for (let i = 0; i < output.length; i++) {
      const x = input ? input[i] : 0;
      this.w = (this.w + 1) & mask;
      this.buf[this.w] = x;

      let p2 = this.phase + 0.5;
      if (p2 >= 1) p2 -= 1;
      const s1 = Math.sin(Math.PI * this.phase);
      const s2 = Math.sin(Math.PI * p2);
      // sen² + cos² = 1: as duas leituras somadas mantêm o volume.
      const y = this.read(1 + this.phase * win) * s1 * s1 + this.read(1 + p2 * win) * s2 * s2;

      this.phase += step;
      if (this.phase >= 1) this.phase -= 1;
      else if (this.phase < 0) this.phase += 1;

      if (this.wet !== target) {
        this.wet = target > this.wet ? Math.min(1, this.wet + this.wetStep) : Math.max(0, this.wet - this.wetStep);
      }
      output[i] = x + (y - x) * this.wet;
    }
    return true;
  }
}
registerProcessor('pitch-shift', PitchShift);
