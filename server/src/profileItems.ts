/**
 * Itens de personalização do perfil cadastrados pelo superadmin (tabela profile_items), além dos
 * que vêm no código (server/src/profileStyle.ts e web/src/components/ProfileCard.tsx):
 * - font: arquivo de fonte (WOFF2, WOFF, TTF, OTF) para o nome;
 * - theme: cores do cartão (primary/accent);
 * - gradient: degradê do nome (from/to);
 * - decoration: imagem (PNG/GIF/WEBP, de preferência quadrada e transparente) por cima da foto;
 * - effect: imagem (PNG/GIF/WEBP) por cima do cartão inteiro.
 * Decoração e efeito também aceitam SVG (o Claude desenha, inclusive animado): ver svg.ts.
 * O perfil guarda "c:<id>" no campo correspondente (nameFont, decoration, effect).
 *
 * Nível (tier): normal (todo mundo), turbo (só quem tem Turbo usa; os outros veem bloqueado) e
 * superadmin (só a administração vê e usa). Ver turbo.ts.
 */
import { z } from 'zod';
import { newId, q, type Queries } from './db.js';
import { HttpError } from './http.js';
import { detectImage } from './media.js';
import { mediaUrl } from './repo.js';
import { isSuperadmin } from './superadmin.js';
import { checkSvg, looksLikeSvg } from './svg.js';
import { TIERS, type Tier } from './turbo.js';

export const ITEM_KINDS = ['font', 'theme', 'gradient', 'decoration', 'effect'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** Os que precisam de arquivo. */
export const FILE_KINDS: readonly ItemKind[] = ['font', 'decoration', 'effect'];

type Row = {
  id: string;
  kind: ItemKind;
  label: string;
  data: Record<string, unknown>;
  media_id: string | null;
  position: number;
  enabled: boolean;
  tier: Tier;
};

export type ProfileItem = {
  id: string;
  kind: ItemKind;
  label: string;
  data: Record<string, unknown>;
  url: string | null;
  position: number;
  enabled: boolean;
  tier: Tier;
};

const toItem = (r: Row): ProfileItem => ({
  id: r.id,
  kind: r.kind,
  label: r.label,
  data: r.data ?? {},
  url: mediaUrl(r.media_id),
  position: r.position,
  enabled: r.enabled,
  tier: r.tier ?? 'normal',
});

/** id → tipo e nível dos itens ativos (para validar o perfil sem ir ao banco). */
const active = new Map<string, { kind: ItemKind; tier: Tier }>();

export async function loadProfileItems() {
  active.clear();
  for (const r of await q.all<Row>('SELECT * FROM profile_items WHERE enabled AND (media_id IS NOT NULL OR kind = ANY($1))', ['theme', 'gradient'])) {
    active.set(r.id, { kind: r.kind, tier: r.tier ?? 'normal' });
  }
}

/** "c:<id>" de um item ativo deste tipo? */
export function isCustomItem(value: string, kind: ItemKind): boolean {
  return value.startsWith('c:') && active.get(value.slice(2))?.kind === kind;
}

/** Nível de um item ativo ("c:<id>"); null se não for item cadastrado ou não estiver ativo. */
export function customItemTier(value: string | null | undefined): Tier | null {
  return value?.startsWith('c:') ? (active.get(value.slice(2))?.tier ?? null) : null;
}

/**
 * Catálogo: com `all`, tudo (painel do superadmin); sem, só os ativos, e os de nível superadmin só
 * para quem é superadmin (`viewer`). Os de nível turbo vão para todo mundo (aparecem bloqueados).
 */
export async function listProfileItems(all = false, viewer: string | null = null): Promise<ProfileItem[]> {
  const rows = await q.all<Row>(
    `SELECT * FROM profile_items ${all ? '' : 'WHERE enabled AND (media_id IS NOT NULL OR kind = ANY($1))'} ORDER BY kind, position, created_at`,
    ...(all ? [] : [['theme', 'gradient']]),
  );
  const items = rows.map(toItem);
  return all || (viewer && isSuperadmin(viewer)) ? items : items.filter((i) => i.tier !== 'superadmin');
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida').transform((c) => c.toLowerCase());
const dataFor: Record<ItemKind, z.ZodType<Record<string, unknown>>> = {
  font: z.object({}).passthrough().transform(() => ({})),
  decoration: z.object({}).passthrough().transform(() => ({})),
  effect: z.object({}).passthrough().transform(() => ({})),
  theme: z.object({ primary: hex, accent: hex }),
  gradient: z.object({ from: hex, to: hex }),
};

export const createSchema = z.object({
  kind: z.enum(ITEM_KINDS),
  label: z.string().trim().min(1, 'Dê um nome ao item').max(40, 'Nome muito longo'),
  data: z.record(z.string(), z.unknown()).default({}),
  tier: z.enum(TIERS).default('normal'),
});

export const changeSchema = z.object({
  label: z.string().trim().min(1).max(40).optional(),
  tier: z.enum(TIERS).optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export async function createItem(body: z.output<typeof createSchema>, userId: string): Promise<ProfileItem> {
  const data = dataFor[body.kind].safeParse(body.data);
  if (!data.success) throw new HttpError(400, data.error.issues[0]?.message ?? 'Dados inválidos.');
  const pos = await q.one<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM profile_items WHERE kind = $1', body.kind);
  const row = await q.one<Row>(
    `INSERT INTO profile_items (id, kind, label, data, position, enabled, created_by, created_at, tier)
     VALUES ($1, $2, $3, $4, $5, TRUE, $6, $7, $8) RETURNING *`,
    newId(),
    body.kind,
    body.label,
    JSON.stringify(data.data),
    pos?.n ?? 0,
    userId,
    Date.now(),
    body.tier,
  );
  await loadProfileItems();
  return toItem(row!);
}

export async function changeItem(id: string, body: z.output<typeof changeSchema>): Promise<ProfileItem | null> {
  const old = await q.one<Row>('SELECT * FROM profile_items WHERE id = $1', id);
  if (!old) return null;
  let data = old.data;
  if (body.data) {
    const parsed = dataFor[old.kind].safeParse(body.data);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Dados inválidos.');
    data = parsed.data;
  }
  const row = await q.one<Row>(
    'UPDATE profile_items SET label = $2, enabled = $3, position = $4, data = $5, tier = $6 WHERE id = $1 RETURNING *',
    id,
    body.label ?? old.label,
    body.enabled ?? old.enabled,
    body.position ?? old.position,
    JSON.stringify(data),
    body.tier ?? old.tier ?? 'normal',
  );
  await loadProfileItems();
  return row ? toItem(row) : null;
}

export async function deleteItem(t: Queries, id: string): Promise<string | null | undefined> {
  const row = await t.one<{ media_id: string | null }>('DELETE FROM profile_items WHERE id = $1 RETURNING media_id', id);
  return row ? row.media_id : undefined;
}

/** Formato de fonte pelos primeiros bytes. */
export function detectFont(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  const sig = buf.subarray(0, 4).toString('latin1');
  if (sig === 'wOF2') return 'font/woff2';
  if (sig === 'wOFF') return 'font/woff';
  if (sig === 'OTTO') return 'font/otf';
  if (sig === 'true' || (buf[0] === 0 && buf[1] === 1 && buf[2] === 0 && buf[3] === 0)) return 'font/ttf';
  return null;
}

/** Grava o arquivo do item (fonte ou imagem) e devolve o id da mídia antiga (para apagar). */
export async function setItemFile(t: Queries, id: string, body: unknown, userId: string): Promise<{ item: ProfileItem; old: string | null }> {
  const row = await t.one<Row>('SELECT * FROM profile_items WHERE id = $1 FOR UPDATE', id);
  if (!row) throw new HttpError(404, 'Item não encontrado.');
  if (!FILE_KINDS.includes(row.kind)) throw new HttpError(400, 'Este tipo de item não usa arquivo.');
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie o arquivo.');
  let data: Buffer = body;
  let mime = row.kind === 'font' ? detectFont(body) : detectImage(body);
  // Decoração e efeito também podem ser SVG (conferido e normalizado em svg.ts).
  if (!mime && row.kind !== 'font' && looksLikeSvg(body)) {
    const svg = checkSvg(body);
    if (!svg.ok) throw new HttpError(400, svg.error);
    data = svg.data;
    mime = 'image/svg+xml';
  }
  if (!mime) {
    throw new HttpError(400, row.kind === 'font' ? 'Fonte não suportada. Use WOFF2, WOFF, TTF ou OTF.' : 'Imagem não suportada. Use PNG, GIF, WEBP ou SVG.');
  }
  const mediaId = newId();
  await t.run('INSERT INTO media (id, owner_id, mime, size, data, created_at) VALUES ($1, $2, $3, $4, $5, $6)', mediaId, userId, mime, data.length, data, Date.now());
  const updated = await t.one<Row>('UPDATE profile_items SET media_id = $2 WHERE id = $1 RETURNING *', id, mediaId);
  return { item: toItem(updated!), old: row.media_id };
}
