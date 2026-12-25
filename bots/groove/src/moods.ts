/**
 * O Groove anime nas respostas de uma linha: "⏩ **Pulada** 👍" vira um cartãozinho com ele na expressão
 * certa. O texto da mensagem não muda (é ele que vai na notificação e no "copiar texto").
 */
import type { Card } from './sdk/types.js';

type Pose = NonNullable<Card['anime']>;

/** Emoji do começo da resposta → expressão e o título de quando o negrito é uma frase inteira. */
const MOODS: Record<string, [Pose, string]> = {
  '❌': ['groove-erro', 'Não rolou!'],
  '⚠': ['groove-erro', 'Quase!'],
  '✅': ['groove-danca', 'Feito!'],
  '👍': ['groove-amor', 'Cheguei!'],
  '👌': ['groove-dj', 'Beleza!'],
  '📭': ['groove-vazio', 'Silêncio...'],
  '🔕': ['groove-dorme', 'Sem avisos'],
  '⏩': ['groove-dj', 'Pulando!'],
  '⏪': ['groove-dj', 'Voltando!'],
  '⏮': ['groove-dj', 'Voltando!'],
  '⏭': ['groove-dj', 'Pulando!'],
  '⏯': ['groove-toca', 'Continuando'],
  '⏸': ['groove-dorme', 'Pausada'],
  '⏹': ['groove-dorme', 'Parei!'],
  '💥': ['groove-gira', 'Tudo limpo!'],
  '🔀': ['groove-gira', 'Embaralhei!'],
  '🔁': ['groove-gira', 'De novo!'],
  '🔂': ['groove-gira', 'De novo!'],
  '🔄': ['groove-gira', 'De novo!'],
  '🔊': ['groove-dj', 'Volume'],
  '🎚': ['groove-dj', 'Transição'],
  '📻': ['groove-amor', 'Autoplay'],
  '📣': ['groove-mestre', 'Pode deixar!'],
  '🏓': ['groove-toca', 'Pong!'],
  '👋': ['groove-mestre', 'E aí!'],
  '🗳': ['groove-busca', 'Votação'],
};

/** Título mais comprido que isto não cabe bem na tarja. */
const TITLE_MAX = 32;

/** O cartão de uma resposta curta; undefined quando ela fica como texto (ex.: "🔎 Procurando"). */
export function moodCard(content: string): Card | undefined {
  const m = /^(\p{Extended_Pictographic})\uFE0F?\s*([\s\S]+)$/u.exec(content);
  const mood = m && MOODS[m[1]!];
  if (!m || !mood) return undefined;
  const [anime, fallback] = mood;
  const message = m[2]!.trim();
  const bold = /^\*\*(.+?)\*\*\s*([\s\S]*)$/.exec(message);
  if (!bold) return { anime, title: fallback, text: message };
  const title = bold[1]!.replace(/[:.]$/, '');
  if (title === 'Use') return { anime, title: 'Assim, ó!', text: bold[2]! };
  // Comprido demais, ou cortado no meio da frase ("**Volume em** `80%`"): vai inteiro na caixa.
  if (title.length > TITLE_MAX || /\s(?:em|é|de|para|com)$/i.test(title)) return { anime, title: fallback, text: message };
  // O que sobra depois do título; só um 👍 ou um ponto não vale uma caixa.
  const rest = bold[2]!.replace(/^[.:]\s*/, '');
  return { anime, title, ...(/[\p{L}\p{N}]/u.test(rest) ? { text: rest } : {}) };
}
