/**
 * Mensagens com festa: "parabéns" solta confete, "feliz aniversário" traz balões, "feliz natal" faz nevar
 * e "feliz ano novo" acende fogos. Cada mensagem faz isso uma vez, quando chega na conversa aberta ou
 * quando a pessoa abre a conversa com ela ainda não lida.
 */
import { balloons, cannons, fireworks, snowfall } from './party';
import type { Message } from './types';

type Effect = (box: DOMRect) => void;

const EFFECTS: [RegExp, Effect][] = [
  [/\bfeliz natal\b/, snowfall],
  [/\bfeliz (ano novo|20\d\d)\b/, fireworks],
  [/\bfeliz (aniversario|niver)\b/, (box) => (balloons(box), cannons(box))],
  [/\bparabens\b/, cannons],
];
/** Quem cola um texto enorme ou manda várias seguidas não transforma a conversa em pisca-pisca. */
const LONGEST = 280;
const PAUSE = 6000;

const played = new Set<number>();
let lastAt = -PAUSE;

export function effectOf(text: string): Effect | undefined {
  if (!text || text.length > LONGEST) return undefined;
  const plain = text
    .replace(/`[^`]*`/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return EFFECTS.find(([words]) => words.test(plain))?.[1];
}

export function playMessageEffect(m: Pick<Message, 'id' | 'content' | 'type'>) {
  if ((m.type ?? 'default') !== 'default' || played.has(m.id)) return;
  const effect = effectOf(m.content);
  if (!effect) return;
  played.add(m.id);
  if (document.hidden || performance.now() - lastAt < PAUSE) return;
  lastAt = performance.now();
  // Espera a mensagem aparecer na conversa antes da festa.
  window.setTimeout(() => {
    const box = document.querySelector('.main .messages')?.getBoundingClientRect();
    if (box?.width) effect(box);
  }, 180);
}
