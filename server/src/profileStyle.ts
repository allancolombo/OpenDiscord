/**
 * U9: personalização do perfil, guardada em users.profile_style (JSONB). As listas abaixo são o
 * espelho das opções que o app desenha (web/src/components/ProfileCard.tsx): mude as duas juntas.
 */
import { z } from 'zod';

export const DECORATIONS = ['aurora', 'brasa', 'gelo', 'ouro', 'neon', 'orbita'] as const;
export const EFFECTS = ['estrelas', 'neve', 'brilho', 'bolhas', 'vagalumes'] as const;
export const NAME_FONTS = ['serifa', 'mono', 'arredondada', 'manuscrita', 'impacto', 'elegante'] as const;
const BADGE_IDS = ['games', 'online', 'voice', 'age', 'beta', 'honor', 'star'] as const;

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
  .transform((c) => c.toLowerCase());

export const profileStyleSchema = z.object({
  /** cores do cartão: em cima (primary) e embaixo (accent) */
  theme: z.object({ primary: hex, accent: hex }).nullable().default(null),
  /** moldura animada em volta da foto */
  decoration: z.enum(DECORATIONS).nullable().default(null),
  /** animação por cima do cartão */
  effect: z.enum(EFFECTS).nullable().default(null),
  /** fonte do nome de exibição no cartão */
  nameFont: z.enum(NAME_FONTS).nullable().default(null),
  /** cor do nome (com `to`, um degradê) */
  nameColor: z.object({ from: hex, to: hex.nullable().default(null) }).nullable().default(null),
  /** insígnias que não aparecem para os outros (U8) */
  hiddenBadges: z.array(z.enum(BADGE_IDS)).max(BADGE_IDS.length).default([]),
});

export type ProfileStyle = z.output<typeof profileStyleSchema>;

const EMPTY: ProfileStyle = profileStyleSchema.parse({});

/** O que está no banco, validado (um valor antigo ou estragado vira o padrão). */
export function styleOf(raw: unknown): ProfileStyle {
  const parsed = profileStyleSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : EMPTY;
}
