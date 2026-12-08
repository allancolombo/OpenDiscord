/**
 * U9: personalização do perfil, guardada em users.profile_style (JSONB). As listas abaixo são o
 * espelho das opções que o app desenha (web/src/components/ProfileCard.tsx): mude as duas juntas.
 */
import { z } from 'zod';
import { q } from './db.js';
import { isEventId } from './badgeCalendar.js';
import { isCustomBadgeId } from './customBadges.js';
import { customItemTier, isCustomItem, type ItemKind } from './profileItems.js';
import { canUseTier } from './turbo.js';

export const DECORATIONS = ['aurora', 'brasa', 'gelo', 'ouro', 'neon', 'orbita', 'relampago', 'prisma', 'cometa'] as const;
export const EFFECTS = ['estrelas', 'neve', 'brilho', 'bolhas', 'vagalumes', 'confete', 'petalas', 'boreal', 'faiscas'] as const;
/** Os que vêm no app e só quem tem Turbo usa (espelho de `turbo: true` em web ProfileCard.tsx). */
export const TURBO_BUILTINS: ReadonlySet<string> = new Set(['relampago', 'prisma', 'cometa', 'confete', 'petalas', 'boreal', 'faiscas', 'caligrafia', 'versalete', 'letreiro']);
export const NAME_FONTS = [
  'serifa',
  'mono',
  'arredondada',
  'manuscrita',
  'impacto',
  'elegante',
  'caneta',
  'giz',
  'gibi',
  'moderna',
  'condensada',
  'classica',
  'datilografia',
  'caligrafia',
  'versalete',
  'letreiro',
] as const;
const BADGE_IDS: readonly string[] = ['games', 'online', 'voice', 'age', 'collector', 'beta', 'honor', 'star', 'turbo', 'dev'];
/**
 * Fixas, de data comemorativa ("natal-2026") ou criadas pelo superadmin ("c_..."). Das criadas basta
 * o formato: uma que foi apagada não pode invalidar o estilo inteiro de quem a escondia.
 */
const badgeId = z.string().refine((id) => BADGE_IDS.includes(id) || isEventId(id) || isCustomBadgeId(id), 'Insígnia desconhecida');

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
  /** a moldura também aparece no card da chamada */
  decorationInCall: z.boolean().default(false),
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

/**
 * O que está no banco, validado. Campo a campo: um item que foi excluído ou escondido volta ao padrão
 * só naquele campo (antes, um item apagado zerava o estilo inteiro de quem usava).
 */
export function styleOf(raw: unknown): ProfileStyle {
  const parsed = profileStyleSchema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  if (!raw || typeof raw !== 'object') return EMPTY;
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(profileStyleSchema.shape)) {
    const one = (field as z.ZodType).safeParse((raw as Record<string, unknown>)[key]);
    if (one.success) out[key] = one.data;
  }
  return profileStyleSchema.parse(out);
}

/** Campos que guardam um item cadastrado ("c:<id>"). */
const ITEM_FIELDS = ['decoration', 'effect', 'nameFont'] as const;

/** Nível de uma opção: a do item cadastrado ("c:<id>"), turbo para as fixas do Turbo, ou null (livre). */
const tierOfValue = (value: string | null | undefined) => customItemTier(value) ?? (value && TURBO_BUILTINS.has(value) ? 'turbo' : null);

/** Item que a pessoa não pode usar (nível turbo sem Turbo, ou superadmin): a mensagem; senão null. */
export function styleViolation(style: ProfileStyle, userId: string): string | null {
  for (const key of ITEM_FIELDS) {
    const tier = tierOfValue(style[key]);
    if (tier && !canUseTier(tier, userId)) {
      return tier === 'turbo' ? 'Este item é exclusivo do Turbo.' : 'Este item é exclusivo da administração.';
    }
  }
  return null;
}

/** O estilo como os outros veem: sem os itens que a dona não pode mais usar (perdeu o Turbo, nível mudou). */
export function visibleStyle(style: ProfileStyle, userId: string): ProfileStyle {
  const out = { ...style };
  for (const key of ITEM_FIELDS) {
    const tier = tierOfValue(out[key]);
    if (tier && !canUseTier(tier, userId)) out[key] = null;
  }
  return out;
}

/** Tira do estilo salvo os itens que a pessoa não pode mais usar (ex.: perdeu o Turbo). */
export async function clearLockedStyle(userId: string): Promise<void> {
  const row = await q.one<{ profile_style: unknown }>('SELECT profile_style FROM users WHERE id = $1', userId);
  if (!row) return;
  const style = styleOf(row.profile_style);
  const visible = visibleStyle(style, userId);
  if (ITEM_FIELDS.some((key) => visible[key] !== style[key])) {
    await q.run('UPDATE users SET profile_style = $2 WHERE id = $1', userId, JSON.stringify(visible));
  }
}
