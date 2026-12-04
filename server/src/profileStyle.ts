/**
 * U9: personalização do perfil, guardada em users.profile_style (JSONB). As listas abaixo são o
 * espelho das opções que o app desenha (web/src/components/ProfileCard.tsx): mude as duas juntas.
 */
import { z } from 'zod';
import { isEventId } from './badgeCalendar.js';
import { isCustomItem, type ItemKind } from './profileItems.js';

export const DECORATIONS = ['aurora', 'brasa', 'gelo', 'ouro', 'neon', 'orbita'] as const;
export const EFFECTS = ['estrelas', 'neve', 'brilho', 'bolhas', 'vagalumes'] as const;
export const NAME_FONTS = ['serifa', 'mono', 'arredondada', 'manuscrita', 'impacto', 'elegante'] as const;
const BADGE_IDS: readonly string[] = ['games', 'online', 'voice', 'age', 'collector', 'beta', 'honor', 'star'];
/** Fixas ou de data comemorativa ("natal-2026"). */
const badgeId = z.string().refine((id) => BADGE_IDS.includes(id) || isEventId(id), 'Insígnia desconhecida');

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
  .transform((c) => c.toLowerCase());

/** Um dos que vêm no código ou um item cadastrado pelo superadmin ("c:<id>"). */
const option = (builtins: readonly string[], kind: ItemKind, what: string) =>
  z.string().refine((v) => builtins.includes(v) || isCustomItem(v, kind), `${what} indisponível`);

export const profileStyleSchema = z.object({
  /** cores do cartão: em cima (primary) e embaixo (accent) */
  theme: z.object({ primary: hex, accent: hex }).nullable().default(null),
  /** moldura animada em volta da foto */
  decoration: option(DECORATIONS, 'decoration', 'Decoração').nullable().default(null),
  /** animação por cima do cartão */
  effect: option(EFFECTS, 'effect', 'Efeito').nullable().default(null),
  /** fonte do nome de exibição no cartão */
  nameFont: option(NAME_FONTS, 'font', 'Fonte').nullable().default(null),
  /** cor do nome (com `to`, um degradê) */
  nameColor: z.object({ from: hex, to: hex.nullable().default(null) }).nullable().default(null),
  /** insígnias que não aparecem para os outros (U8) */
  hiddenBadges: z
    .array(badgeId)
    .max(200)
    .default([])
    .transform((ids) => [...new Set(ids)]),
});

export type ProfileStyle = z.output<typeof profileStyleSchema>;

const EMPTY: ProfileStyle = profileStyleSchema.parse({});

/** O que está no banco, validado (um valor antigo ou estragado vira o padrão). */
export function styleOf(raw: unknown): ProfileStyle {
  const parsed = profileStyleSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : EMPTY;
}
