import { randomInt } from 'node:crypto';

/** Um dado rolado; `drop`: não conta (vantagem e desvantagem guardam só o maior ou o menor). */
export interface Die {
  v: number;
  f: number;
  drop?: boolean;
}
export interface Roll {
  formula: string;
  total: number;
  dice: Die[];
  /** o que foi testado, quando veio de uma ficha: "Força (Lira)" */
  label?: string;
  /** o que o resultado quer dizer, quando o sistema de regras diz (Sombras do Deserto) */
  outcome?: { good: boolean; text: string };
}

const TERM = String.raw`(?:\d*d\d+(?:k[hl]\d+)?|\d+)`;
const FORMULA = new RegExp(`^[+-]?${TERM}(?:[+-]${TERM})*$`);
const MAX_DICE = 60;

/**
 * Rola uma fórmula como "2d6+3", "d20-1" ou "2d20kh1" (kh/kl: guarda os N maiores ou menores).
 * Quem sorteia é sempre o servidor. null = fórmula que não dá para entender ou grande demais.
 */
export function rollDice(input: string, roll: (faces: number) => number = (f) => randomInt(1, f + 1)): Roll | null {
  const formula = input.toLowerCase().replace(/\s+/g, '');
  if (formula.length > 60 || !FORMULA.test(formula)) return null;
  const dice: Die[] = [];
  let total = 0;
  for (const m of formula.matchAll(/([+-]?)(?:(\d*)d(\d+)(?:k([hl])(\d+))?|(\d+))/g)) {
    const sign = m[1] === '-' ? -1 : 1;
    if (m[6] !== undefined) {
      const n = Number(m[6]);
      if (n > 9999) return null;
      total += sign * n;
      continue;
    }
    const count = m[2] ? Number(m[2]) : 1;
    const faces = Number(m[3]);
    if (count < 1 || dice.length + count > MAX_DICE || faces < 2 || faces > 1000) return null;
    const group: Die[] = Array.from({ length: count }, () => ({ v: roll(faces), f: faces }));
    if (m[4]) {
      const keep = Number(m[5]);
      if (keep < 1 || keep > count) return null;
      const sorted = [...group].sort((a, b) => (m[4] === 'h' ? b.v - a.v : a.v - b.v));
      for (const d of sorted.slice(keep)) d.drop = true;
    }
    for (const d of group) if (!d.drop) total += sign * d.v;
    dice.push(...group);
  }
  return { formula, total, dice };
}
