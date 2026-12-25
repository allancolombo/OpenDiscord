/**
 * Cartão de mensagem: o visual das respostas dos bots (capa, foto, barra de progresso, ranking...).
 * Só bots mandam. O texto da mensagem continua obrigatório: é ele que vale na notificação, na busca e
 * em quem ainda está com o app antigo. O app desenha em web/src/components/BotCard.tsx.
 */
import { z } from 'zod';

const line = (max: number) => z.string().trim().min(1).max(max);
const userId = z.string().regex(/^[\w-]{1,64}$/);
/** Capa: só vídeos do YouTube, pelo id (nenhum endereço de fora entra no cartão). */
const videoId = z.string().regex(/^[\w-]{11}$/);
const ratio = z.number().min(0).max(1);

export const cardSchema = z.object({
  title: line(200),
  subtitle: line(200).optional(),
  /** emoji do cartão */
  icon: line(16).optional(),
  /** foto desta pessoa no lugar do emoji */
  user: userId.optional(),
  /** a foto (ou o emoji) grande, no meio */
  big: z.boolean().optional(),
  video: videoId.optional(),
  /** barrinhas de som por alguns segundos */
  playing: z.boolean().optional(),
  /** etiqueta à direita do título */
  badge: line(24).optional(),
  tone: z.enum(['ok', 'bad', 'party']).optional(),
  /** estilo anime, com o bot nesta expressão: as do Lorito e as do Groove (botArt/loritoAnime.ts e grooveAnime.ts) */
  anime: z.enum(['feliz', 'brilho', 'pisca', 'choro', 'sono', 'amor', 'mistico', 'campeao', 'susto', 'poder', 'groove-toca', 'groove-danca', 'groove-dorme', 'groove-busca', 'groove-gira', 'groove-erro', 'groove-amor', 'groove-dj', 'groove-vazio', 'groove-mestre']).optional(),
  /** com a formatação do chat */
  text: line(1500).optional(),
  progress: z.object({ value: ratio, label: line(80).optional() }).optional(),
  fields: z.array(z.object({ name: line(80), value: line(500), wide: z.boolean().optional() })).max(25).optional(),
  rows: z
    .array(
      z.object({
        name: line(200),
        value: line(60).optional(),
        icon: line(16).optional(),
        user: userId.optional(),
        video: videoId.optional(),
        ratio: ratio.optional(),
      }),
    )
    .max(15)
    .optional(),
  footer: line(300).optional(),
});

export type MessageCard = z.infer<typeof cardSchema>;

/** Todo o texto do cartão, para o filtro automático do servidor também ler. */
export const cardText = (card: MessageCard) =>
  [
    card.title,
    card.subtitle,
    card.badge,
    card.text,
    card.progress?.label,
    ...(card.fields ?? []).flatMap((f) => [f.name, f.value]),
    ...(card.rows ?? []).flatMap((r) => [r.name, r.value]),
    card.footer,
  ]
    .filter(Boolean)
    .join('\n');
