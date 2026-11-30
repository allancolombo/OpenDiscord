/**
 * Busca de mensagens num servidor (M9). Só procura nos canais que a pessoa pode ver
 * agora (com as exceções de permissão por canal aplicadas).
 */
import { Router } from 'express';
import { z } from 'zod';
import { loadSnapshot, visibleChannelIds } from '../channel-perms.js';
import { q, type Param } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { requireMember } from '../permissions.js';
import { getMessagesByIds } from '../repo.js';

export const searchRouter = Router();

const PAGE = 25;
/** Contagem exata até este número; acima disso mostra "mais de". */
const COUNT_CAP = 1000;

/** Mesmo tratamento do od_unaccent do banco, para os termos digitados. */
export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** "bolo de cenoura" → bolo:* & de:* & cenoura:* (cada palavra também casa como prefixo). */
function toTsQuery(text: string): string | null {
  const words = normalize(text)
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .slice(0, 12);
  return words.length ? words.map((w) => `${w}:*`).join(' & ') : null;
}

const schema = z.object({
  q: z.string().max(200).optional(),
  authorId: z.string().max(64).optional(),
  channelId: z.string().max(64).optional(),
  mentions: z.string().max(64).optional(),
  has: z.enum(['file', 'image', 'link']).optional(),
  before: z.coerce.number().int().positive().optional(),
  after: z.coerce.number().int().positive().optional(),
  sort: z.enum(['new', 'old']).optional(),
  page: z.coerce.number().int().min(0).max(200).optional(),
});

searchRouter.get('/servers/:id/search', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requireMember(serverId, me);
  const f = parse(schema, req.query);
  const ts = f.q ? toTsQuery(f.q) : null;
  if (!ts && !f.authorId && !f.channelId && !f.mentions && !f.has && !f.before && !f.after) {
    throw new HttpError(400, 'Digite algo para buscar ou escolha um filtro.');
  }

  const snap = await loadSnapshot(serverId, [me]);
  let visible = snap ? [...visibleChannelIds(snap, me)] : [];
  if (f.channelId) visible = visible.filter((id) => id === f.channelId);
  if (!visible.length) {
    res.json({ total: 0, capped: false, pageSize: PAGE, results: [] });
    return;
  }

  const where: string[] = ['m.channel_id = ANY($1::text[])', "m.type = 'default'"];
  const args: Param[] = [visible];
  const arg = (v: Param) => {
    args.push(v);
    return `$${args.length}`;
  };
  if (ts) where.push(`to_tsvector('simple', od_unaccent(m.content)) @@ to_tsquery('simple', ${arg(ts)})`);
  if (f.authorId) where.push(`m.author_id = ${arg(f.authorId)}`);
  if (f.mentions) where.push(`${arg(f.mentions)} = ANY(m.mention_users)`);
  if (f.before) where.push(`m.created_at < ${arg(f.before)}`);
  if (f.after) where.push(`m.created_at >= ${arg(f.after)}`);
  if (f.has === 'file') where.push('EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id)');
  if (f.has === 'image') {
    where.push(
      `(EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND a.mime LIKE 'image/%') OR m.content ~* ${arg('https?://\\S+\\.(png|jpe?g|gif|webp|avif)')})`,
    );
  }
  if (f.has === 'link') where.push(`m.content ~* ${arg('https?://')}`);
  const cond = where.join(' AND ');

  const order = f.sort === 'old' ? 'ASC' : 'DESC';
  const page = f.page ?? 0;
  const [rows, count] = await Promise.all([
    q.all<{ id: string; prev_id: string | null; next_id: string | null }>(
      `SELECT m.id,
              (SELECT p.id FROM messages p WHERE p.channel_id = m.channel_id AND p.id < m.id AND p.type = 'default' ORDER BY p.id DESC LIMIT 1) AS prev_id,
              (SELECT n.id FROM messages n WHERE n.channel_id = m.channel_id AND n.id > m.id AND n.type = 'default' ORDER BY n.id ASC LIMIT 1) AS next_id
         FROM messages m
        WHERE ${cond}
        ORDER BY m.id ${order}
        LIMIT ${PAGE} OFFSET ${page * PAGE}`,
      ...args,
    ),
    q.one<{ n: number }>(`SELECT count(*)::int AS n FROM (SELECT 1 FROM messages m WHERE ${cond} LIMIT ${COUNT_CAP + 1}) x`, ...args),
  ]);
  const ids = new Set<number>();
  for (const r of rows) {
    ids.add(Number(r.id));
    if (r.prev_id) ids.add(Number(r.prev_id));
    if (r.next_id) ids.add(Number(r.next_id));
  }
  const all = new Map((await getMessagesByIds([...ids])).map((m) => [m.id, m]));
  const total = count?.n ?? 0;
  res.json({
    total: Math.min(total, COUNT_CAP),
    capped: total > COUNT_CAP,
    pageSize: PAGE,
    results: rows
      .map((r) => ({
        message: all.get(Number(r.id)),
        before: r.prev_id ? (all.get(Number(r.prev_id)) ?? null) : null,
        after: r.next_id ? (all.get(Number(r.next_id)) ?? null) : null,
      }))
      .filter((r) => r.message),
  });
});
