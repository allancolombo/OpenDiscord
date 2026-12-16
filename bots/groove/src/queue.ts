/**
 * Fila de um servidor: a música atual, as próximas, as que já tocaram (para "voltar") e o modo de
 * repetição. Só a ordem das coisas: quem toca o áudio é o player. Sem dependências (os testes
 * importam este arquivo direto).
 */

export type LoopMode = 'off' | 'track' | 'queue';

/** Quantas já tocadas a fila lembra (para "voltar"). */
const PREVIOUS_MAX = 50;

export class Queue<T extends { key: string }> {
  current: T | null = null;
  /** próximas, na ordem em que vão tocar */
  upcoming: T[] = [];
  /** já tocadas, a mais recente por último */
  previous: T[] = [];
  loop: LoopMode = 'off';
  readonly max: number;

  constructor(max = 500) {
    this.max = max;
  }

  get length(): number {
    return this.upcoming.length;
  }

  /** Põe no fim (ou logo depois da atual, com `top`). Devolve quantas couberam. */
  add(items: T[], top = false): number {
    const room = Math.max(0, this.max - this.upcoming.length);
    const fit = items.slice(0, room);
    if (top) this.upcoming.unshift(...fit);
    else this.upcoming.push(...fit);
    return fit.length;
  }

  /**
   * Vai para a próxima e devolve a que vai tocar (null = acabou a fila).
   * Repetir a música só vale quando ela acaba sozinha: quem pula, pula mesmo.
   */
  advance(skipped = false): T | null {
    const done = this.current;
    if (done && this.loop === 'track' && !skipped) return done;
    if (done) {
      this.previous.push(done);
      if (this.previous.length > PREVIOUS_MAX) this.previous.shift();
      if (this.loop === 'queue') this.upcoming.push(done);
    }
    this.current = this.upcoming.shift() ?? null;
    return this.current;
  }

  /** Volta para a anterior (a atual vira a próxima). null = não há anterior. */
  back(): T | null {
    const prev = this.previous.pop();
    if (!prev) return null;
    // Repetindo a fila, a anterior também tinha ido para o fim: tira de lá para não tocar duas vezes.
    if (this.loop === 'queue') {
      const i = this.upcoming.lastIndexOf(prev);
      if (i >= 0) this.upcoming.splice(i, 1);
    }
    if (this.current) this.upcoming.unshift(this.current);
    this.current = prev;
    return prev;
  }

  /** Pula direto para a posição `n` (1 = a próxima). As do meio saem da fila. */
  skipTo(n: number): T | null {
    if (!Number.isInteger(n) || n < 1 || n > this.upcoming.length) return null;
    const skipped = this.upcoming.splice(0, n - 1);
    if (this.loop === 'queue') this.upcoming.push(...skipped);
    return this.advance(true);
  }

  /** Tira a da posição `n` (1 = a próxima). */
  remove(n: number): T | null {
    if (!Number.isInteger(n) || n < 1 || n > this.upcoming.length) return null;
    return this.upcoming.splice(n - 1, 1)[0] ?? null;
  }

  /** Move da posição `from` para `to` (1 = a próxima). */
  move(from: number, to: number): T | null {
    const size = this.upcoming.length;
    if (![from, to].every((n) => Number.isInteger(n) && n >= 1 && n <= size)) return null;
    const [item] = this.upcoming.splice(from - 1, 1);
    this.upcoming.splice(to - 1, 0, item!);
    return item ?? null;
  }

  /** Embaralha as próximas (a atual continua tocando). */
  shuffle(random: () => number = Math.random): void {
    const a = this.upcoming;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
  }

  /** Esvazia as próximas. Devolve quantas saíram. */
  clear(): number {
    const n = this.upcoming.length;
    this.upcoming = [];
    return n;
  }

  /** Tira as repetidas (e as iguais à atual). Devolve quantas saíram. */
  removeDupes(): number {
    const seen = new Set<string>(this.current ? [this.current.key] : []);
    const before = this.upcoming.length;
    this.upcoming = this.upcoming.filter((t) => (seen.has(t.key) ? false : (seen.add(t.key), true)));
    return before - this.upcoming.length;
  }

  /** Para tudo: sem atual, sem próximas (as já tocadas continuam lembradas). */
  reset(): void {
    if (this.current) this.previous.push(this.current);
    this.current = null;
    this.upcoming = [];
  }
}
