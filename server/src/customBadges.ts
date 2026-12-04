/**
 * Insígnias criadas pelo superadmin (tabela custom_badges), além das que vêm no código (badges.ts).
 * São especiais e dadas à mão: a administração dá e tira pelas mesmas rotas da Honraria. Com um
 * período de resgate (claim), quem entra no Concord dentro dele também ganha sozinho. O ícone é
 * uma imagem (PNG, GIF, WEBP ou JPG) ou um símbolo da lista abaixo com duas cores; a lista é o
 * espelho de web/src/components/Badges.tsx (CUSTOM_GLYPHS): mude as duas juntas.
 */
import { z } from 'zod';
import type { BadgeDef } from './badges.js';
import { newId, q, tx, type Queries } from './db.js';
import { HttpError } from './http.js';
import { deleteMedia, detectImage } from './media.js';
import { checkSvg, looksLikeSvg } from './svg.js';
import { mediaUrl } from './repo.js';

export const BADGE_GLYPHS = [
  'award', 'trophy', 'medal', 'crown', 'gem', 'star', 'sparkles', 'heart', 'flame', 'zap', 'rocket', 'shield',
  'sword', 'swords', 'target', 'crosshair', 'flag', 'gift', 'cake', 'party-popper', 'music', 'headphones', 'mic',
  'gamepad-2', 'joystick', 'dice-5', 'puzzle', 'ghost', 'skull', 'bot', 'brain', 'code', 'terminal', 'bug', 'cat',
  'dog', 'bird', 'fish', 'leaf', 'flower', 'tree-pine', 'sprout', 'sun', 'moon', 'snowflake', 'cloud-lightning',
  'mountain', 'waves', 'coffee', 'pizza', 'beer', 'camera', 'palette', 'book-open', 'hammer', 'key', 'bell',
  'thumbs-up', 'smile', 'handshake', 'infinity', 'anchor', 'compass', 'globe', 'egg', 'drama', 'glasses', 'clock',
  'calendar-heart', 'wifi', 'flask-conical',
] as const;

/** Ícone de imagem: até 2 MB (GIF animado continua animado; SVG desenhado também vale). */
export const MAX_BADGE_IMAGE_BYTES = 2 * 1024 * 1024;

/** "c_" + letras minúsculas, números e hífens. Nunca termina como as datas ("natal-2026"). */
export const isCustomBadgeId = (id: string) => /^c_[a-z0-9-]{1,40}$/.test(id);

type Row = {
  id: string;
  name: string;
  description: string;
  how: string;
  glyph: string | null;
  color1: string;
  color2: string;
  media_id: string | null;
  enabled: boolean;
  position: number;
  claim_start: number | null;
  claim_end: number | null;
  created_at: number;
  symbol_media_id: string | null;
  symbol_ref: string | null;
  credit: string | null;
};

/** Símbolo em SVG (do catálogo de ícones ou desenhado): o app pinta de branco por cima das cores. */
export interface BadgeSymbol {
  svg: Buffer | string;
  /** "colecao:nome" quando veio do catálogo */
  ref: string | null;
}

export interface CustomBadge {
  id: string;
  name: string;
  description: string;
  how: string;
  glyph: string | null;
  colors: [string, string];
  image: string | null;
  /** símbolo em SVG (endereço da mídia): vale mais que `glyph`; a imagem vale mais que os dois */
  symbol: string | null;
  symbolRef: string | null;
  /** crédito que a licença do ícone pede */
  credit: string | null;
  enabled: boolean;
  position: number;
  /** resgate automático: quem entra no Concord nesse período (fim exclusivo) ganha */
  claim: { start: number; end: number } | null;
  createdAt: number;
}

const toBadge = (r: Row): CustomBadge => ({
  id: r.id,
  name: r.name,
  description: r.description,
  how: r.how,
  glyph: r.glyph,
  colors: [r.color1, r.color2],
  image: mediaUrl(r.media_id),
  symbol: mediaUrl(r.symbol_media_id),
  symbolRef: r.symbol_ref,
  credit: r.credit,
  enabled: r.enabled,
  position: r.position,
  claim: r.claim_start !== null && r.claim_end !== null ? { start: Number(r.claim_start), end: Number(r.claim_end) } : null,
  createdAt: Number(r.created_at),
});

/** As ativas, em memória (o catálogo e o perfil não vão ao banco por causa delas). */
let active: CustomBadge[] = [];

export async function loadCustomBadges() {
  active = (await listCustomBadges()).filter((b) => b.enabled);
  // Período mudou, insígnia apagada ou recriada: confere todo mundo de novo.
  claimed.clear();
}

const toDef = (b: CustomBadge): BadgeDef => ({
  id: b.id,
  name: b.name,
  description: b.description,
  kind: 'special',
  how: b.how,
  grantable: true,
  icon: { glyph: b.glyph, colors: b.colors, image: b.image, symbol: b.symbol, credit: b.credit },
  ...(b.claim ? { claim: b.claim } : {}),
});

export const customBadgeDefs = (): BadgeDef[] => active.map(toDef);
export function customBadgeDef(id: string): BadgeDef | undefined {
  const b = isCustomBadgeId(id) ? active.find((x) => x.id === id) : undefined;
  return b ? toDef(b) : undefined;
}

export async function listCustomBadges(): Promise<CustomBadge[]> {
  return (await q.all<Row>('SELECT * FROM custom_badges ORDER BY position, created_at')).map(toBadge);
}

const hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida: use #rrggbb')
  .transform((c) => c.toLowerCase());
const text = (max: number, what: string) => z.string().trim().min(1, `Informe ${what}`).max(max, `${what} muito longo(a): até ${max} caracteres`);

/** Período de resgate: até um ano, fim depois do início. */
const MAX_CLAIM_MS = 366 * 24 * 3_600_000;
const claimSchema = z
  .object({ start: z.number().int().min(0), end: z.number().int().min(0) })
  .refine((c) => c.end > c.start, 'O fim do período precisa ser depois do início.')
  .refine((c) => c.end - c.start <= MAX_CLAIM_MS, 'O período de resgate vai até um ano.');

const credit = z.string().trim().min(1, 'Crédito vazio').max(160, 'Crédito muito longo: até 160 caracteres');

export const badgeInput = z.object({
  name: text(40, 'o nome'),
  description: text(120, 'a descrição'),
  how: text(240, 'como se ganha'),
  glyph: z.enum(BADGE_GLYPHS).nullable().default(null),
  colors: z.tuple([hex, hex]).default(['#ffe38a', '#c4472f']),
  enabled: z.boolean().default(true),
  claim: claimSchema.nullable().default(null),
  credit: credit.nullable().default(null),
});
/** Sem valores padrão: o que não veio fica como está (`.partial()` manteria os `.default()`). */
export const badgeChange = z.object({
  name: text(40, 'o nome').optional(),
  description: text(120, 'a descrição').optional(),
  how: text(240, 'como se ganha').optional(),
  glyph: z.enum(BADGE_GLYPHS).nullable().optional(),
  colors: z.tuple([hex, hex]).optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  /** null tira o período (volta a ser só dada à mão) */
  claim: claimSchema.nullable().optional(),
  /** null tira o crédito */
  credit: credit.nullable().optional(),
});

/** "Campeão do Torneio" → "c_campeao-do-torneio" (com -2, -3… se já existir). */
async function freeId(t: Queries, name: string): Promise<string> {
  const slug =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 34)
      .replace(/-+$/, '') || 'insignia';
  for (let n = 1; n < 1000; n++) {
    const id = `c_${slug}${n === 1 ? '' : `-${n}`}`;
    if (!(await t.one('SELECT 1 FROM custom_badges WHERE id = $1', id))) return id;
  }
  return `c_${newId().slice(0, 12)}`;
}

/** Grava a imagem do ícone (PNG, GIF, WEBP, JPG ou SVG desenhado) e devolve o id da mídia. */
async function saveImage(t: Queries, image: Buffer, userId: string): Promise<string> {
  if (image.length > MAX_BADGE_IMAGE_BYTES) throw new HttpError(400, 'Imagem grande demais para insígnia (máximo de 2 MB).');
  if (looksLikeSvg(image)) return saveSvg(t, image, userId);
  const mime = detectImage(image);
  if (!mime) throw new HttpError(400, 'Imagem não suportada. Use PNG, GIF, WEBP, JPG ou SVG.');
  return insertMedia(t, mime, image, userId);
}

/** SVG conferido (svg.ts: sem script, eventos nem nada externo). */
async function saveSvg(t: Queries, svg: Buffer | string, userId: string): Promise<string> {
  const checked = checkSvg(svg);
  if (!checked.ok) throw new HttpError(400, checked.error);
  return insertMedia(t, 'image/svg+xml', checked.data, userId);
}

async function insertMedia(t: Queries, mime: string, data: Buffer, userId: string): Promise<string> {
  const id = newId();
  await t.run('INSERT INTO media (id, owner_id, mime, size, data, created_at) VALUES ($1, $2, $3, $4, $5, $6)', id, userId, mime, data.length, data, Date.now());
  return id;
}

/**
 * Cria a insígnia. O ícone é a imagem (se vier), senão o símbolo em SVG, senão o símbolo da lista
 * fixa; precisa de pelo menos um dos três.
 */
export async function createCustomBadge(
  input: z.input<typeof badgeInput>,
  userId: string,
  image: Buffer | null,
  symbol: BadgeSymbol | null = null,
): Promise<CustomBadge> {
  const body = badgeInput.safeParse(input);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? 'Dados inválidos.');
  const b = body.data;
  if (!b.glyph && !image && !symbol) throw new HttpError(400, 'Escolha um símbolo, um ícone do catálogo ou envie uma imagem para o ícone.');
  const row = await tx(async (t) => {
    const id = await freeId(t, b.name);
    const mediaId = image ? await saveImage(t, image, userId) : null;
    const symbolId = symbol ? await saveSvg(t, symbol.svg, userId) : null;
    const pos = await t.one<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM custom_badges');
    return t.one<Row>(
      `INSERT INTO custom_badges (id, name, description, how, glyph, color1, color2, media_id, enabled, position, created_by, created_at, claim_start, claim_end,
         symbol_media_id, symbol_ref, credit)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING *`,
      id,
      b.name,
      b.description,
      b.how,
      b.glyph,
      b.colors[0],
      b.colors[1],
      mediaId,
      b.enabled,
      pos?.n ?? 0,
      userId,
      Date.now(),
      b.claim?.start ?? null,
      b.claim?.end ?? null,
      symbolId,
      symbol?.ref ?? null,
      b.credit,
    );
  });
  await loadCustomBadges();
  return toBadge(row!);
}

/**
 * Muda uma insígnia criada aqui. `image` e `symbol`: novo; `null`: tira; sem passar: fica como está.
 */
export async function changeCustomBadge(
  id: string,
  input: z.input<typeof badgeChange>,
  userId: string,
  image?: Buffer | null,
  symbol?: BadgeSymbol | null,
): Promise<CustomBadge | null> {
  const body = badgeChange.safeParse(input);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? 'Dados inválidos.');
  const c = body.data;
  const row = await tx(async (t) => {
    const old = await t.one<Row>('SELECT * FROM custom_badges WHERE id = $1 FOR UPDATE', id);
    if (!old) return null;
    let mediaId = old.media_id;
    if (image !== undefined) {
      mediaId = image ? await saveImage(t, image, userId) : null;
    }
    let symbolId = old.symbol_media_id;
    let symbolRef = old.symbol_ref;
    if (symbol !== undefined) {
      symbolId = symbol ? await saveSvg(t, symbol.svg, userId) : null;
      symbolRef = symbol?.ref ?? null;
    }
    const glyph = c.glyph !== undefined ? c.glyph : old.glyph;
    if (!glyph && !mediaId && !symbolId) throw new HttpError(400, 'A insígnia precisa de um símbolo, de um ícone do catálogo ou de uma imagem.');
    const updated = await t.one<Row>(
      `UPDATE custom_badges SET name = $2, description = $3, how = $4, glyph = $5, color1 = $6, color2 = $7,
         media_id = $8, enabled = $9, position = $10, claim_start = $11, claim_end = $12,
         symbol_media_id = $13, symbol_ref = $14, credit = $15 WHERE id = $1 RETURNING *`,
      id,
      c.name ?? old.name,
      c.description ?? old.description,
      c.how ?? old.how,
      glyph,
      c.colors?.[0] ?? old.color1,
      c.colors?.[1] ?? old.color2,
      mediaId,
      c.enabled ?? old.enabled,
      c.position ?? old.position,
      c.claim === undefined ? old.claim_start : (c.claim?.start ?? null),
      c.claim === undefined ? old.claim_end : (c.claim?.end ?? null),
      symbolId,
      symbolRef,
      c.credit !== undefined ? c.credit : old.credit,
    );
    if (mediaId !== old.media_id) await deleteMedia(t, old.media_id);
    if (symbolId !== old.symbol_media_id) await deleteMedia(t, old.symbol_media_id);
    return updated;
  });
  await loadCustomBadges();
  return row ? toBadge(row) : null;
}

/** Apaga a insígnia, quem tinha deixa de ter e a imagem sai do banco. Devolve quantas pessoas tinham. */
export async function deleteCustomBadge(id: string): Promise<number | null> {
  const result = await tx(async (t) => {
    const row = await t.one<{ media_id: string | null; symbol_media_id: string | null }>(
      'DELETE FROM custom_badges WHERE id = $1 RETURNING media_id, symbol_media_id',
      id,
    );
    if (!row) return null;
    const holders = await t.run('DELETE FROM user_badges WHERE badge = $1 AND tier > 0', id);
    await t.run('DELETE FROM user_badges WHERE badge = $1', id);
    await deleteMedia(t, row.media_id);
    await deleteMedia(t, row.symbol_media_id);
    return holders;
  });
  await loadCustomBadges();
  return result;
}

// --- Resgate automático ------------------------------------------------------------

/** insígnia → quem já foi conferido (ganhou agora ou já tinha a linha, mesmo tirada): não olha mais. */
const claimed = new Map<string, Set<string>>();

/** As criadas com o período de resgate aberto agora. */
export const openClaims = (now = Date.now()) => active.filter((b) => b.claim && b.claim.start <= now && now < b.claim.end);

/**
 * Dá as insígnias com período aberto a quem está conectado. Quem a administração tirou (a linha
 * fica com nível 0) não ganha de novo. Devolve pessoa → insígnias ganhas agora.
 */
export async function checkClaimBadges(userIds: string[]): Promise<Map<string, string[]>> {
  const now = Date.now();
  const open = openClaims(now);
  const live = new Set(open.map((b) => b.id));
  for (const id of [...claimed.keys()]) if (!live.has(id)) claimed.delete(id);
  const won = new Map<string, string[]>();
  if (!userIds.length) return won;
  for (const b of open) {
    let done = claimed.get(b.id);
    if (!done) claimed.set(b.id, (done = new Set()));
    const pending = userIds.filter((u) => !done.has(u));
    if (!pending.length) continue;
    const rows = await q.all<{ user_id: string }>(
      `INSERT INTO user_badges (user_id, badge, tier, granted_at)
       SELECT id, $2, 1, $3 FROM users WHERE id = ANY($1) AND deleted_at IS NULL AND NOT is_bot
       ON CONFLICT (user_id, badge) DO NOTHING RETURNING user_id`,
      pending,
      b.id,
      now,
    );
    for (const u of pending) done.add(u);
    for (const r of rows) won.set(r.user_id, [...(won.get(r.user_id) ?? []), b.id]);
    if (rows.length) console.log(`[insígnias] ${b.name}: ${rows.length} pessoa(s) resgataram`);
  }
  return won;
}
