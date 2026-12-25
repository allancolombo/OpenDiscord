/**
 * Auditoria de erros das chamadas e lives (voiceErrors.ts): qualquer conta manda os erros do próprio
 * app; só a administração lê. Chamada privada aparece sem dizer com quem era.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q, type Param } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { toPublicUser, type UserRow } from '../repo.js';
import { hasPanel } from '../superadmin.js';
import { saveVoiceErrors, VOICE_ERROR_KINDS, VOICE_ERRORS_MAX_AGO, type VoiceErrorKind } from '../voiceErrors.js';

export const voiceErrorsRouter = Router();

const PAGE = 50;

const reportBody = z.object({
  errors: z
    .array(
      z.object({
        id: z.string().min(8).max(64),
        kind: z.enum(VOICE_ERROR_KINDS),
        ago: z.number().min(0).transform((v) => Math.min(Math.round(v), VOICE_ERRORS_MAX_AGO)),
        count: z.number().int().min(1).max(10_000).default(1),
        channelId: z.string().max(64).nullish(),
        message: z.string().max(4000).default(''),
        transport: z.enum(['livekit', 'p2p']).nullish(),
        platform: z.string().max(80).default(''),
        version: z.string().max(40).default(''),
      }),
    )
    .min(1)
    .max(50),
});

voiceErrorsRouter.post('/voice-errors', async (req, res) => {
  const userId = currentUserId(req);
  await saveVoiceErrors(userId, parse(reportBody, req.body).errors);
  res.status(204).end();
});

const listQuery = z.object({
  from: z.coerce.number().int().nonnegative(),
  kind: z.enum(VOICE_ERROR_KINDS).optional(),
  level: z.enum(['error', 'warn']).optional(),
  q: z.string().trim().max(80).optional(),
  /** continuação da lista: `at:id` do último item */
  before: z.string().regex(/^\d{1,15}:[\w-]{1,64}$/).optional(),
});

type ErrorRow = UserRow & {
  error_id: string;
  at: number;
  kind: VoiceErrorKind;
  level: 'error' | 'warn';
  count: number;
  message: string;
  transport: string | null;
  platform: string;
  version: string;
  server_name: string | null;
  channel_name: string | null;
  channel_type: string | null;
};

const FROM = `FROM voice_errors e
  JOIN users u ON u.id = e.user_id
  LEFT JOIN channels c ON c.id = e.channel_id
  LEFT JOIN servers s ON s.id = e.server_id`;

voiceErrorsRouter.get('/admin/voice-errors', async (req, res) => {
  if (!hasPanel(currentUserId(req))) throw new HttpError(403, 'Só para a administração do Concord.');
  const f = parse(listQuery, req.query);

  // Período, nível e busca valem para o resumo e a lista; o tipo escolhido, só para a lista.
  const params: Param[] = [f.from];
  const where = ['e.at >= $1'];
  const add = (sql: (p: string) => string, ...values: Param[]) => {
    const first = params.length + 1;
    params.push(...values);
    where.push(sql(`$${first}`));
  };
  if (f.level) add((p) => `e.level = ${p}`, f.level);
  if (f.q) {
    add(
      (p) => `(u.username ILIKE ${p} OR u.display_name ILIKE ${p} OR s.name ILIKE ${p} OR e.message ILIKE ${p} OR e.version ILIKE ${p} OR e.platform ILIKE ${p})`,
      `%${f.q.replace(/[\\%_]/g, '\\$&')}%`,
    );
  }
  const summaryWhere = where.join(' AND ');
  const summaryParams = [...params];
  if (f.kind) add((p) => `e.kind = ${p}`, f.kind);
  if (f.before) {
    const cut = f.before.indexOf(':');
    const first = params.length + 1;
    params.push(Number(f.before.slice(0, cut)), f.before.slice(cut + 1));
    where.push(`(e.at, e.id) < ($${first}::bigint, $${first + 1}::text)`);
  }

  const [kinds, people, rows] = await Promise.all([
    q.all<{ kind: VoiceErrorKind; level: 'error' | 'warn'; n: number; people: number; last: number }>(
      `SELECT e.kind, e.level, SUM(e.count) AS n, COUNT(DISTINCT e.user_id)::int AS people, MAX(e.at) AS last
         ${FROM} WHERE ${summaryWhere} GROUP BY e.kind, e.level ORDER BY n DESC, e.kind`,
      ...summaryParams,
    ),
    q.one<{ n: number }>(`SELECT COUNT(DISTINCT e.user_id)::int AS n ${FROM} WHERE ${summaryWhere}`, ...summaryParams),
    q.all<ErrorRow>(
      `SELECT u.*, e.id AS error_id, e.at, e.kind, e.level, e.count, e.message, e.transport, e.platform, e.version,
              s.name AS server_name, c.name AS channel_name, c.type AS channel_type
         ${FROM} WHERE ${where.join(' AND ')} ORDER BY e.at DESC, e.id DESC LIMIT ${PAGE + 1}`,
      ...params,
    ),
  ]);
  const page = rows.slice(0, PAGE);
  const last = page.at(-1);
  res.json({
    people: people?.n ?? 0,
    kinds: kinds.map((k) => ({ ...k, n: Number(k.n) })),
    items: page.map((r) => ({
      id: r.error_id,
      at: r.at,
      kind: r.kind,
      level: r.level,
      count: r.count,
      message: r.message,
      transport: r.transport,
      platform: r.platform,
      version: r.version,
      user: toPublicUser(r),
      place: r.channel_type === 'dm' ? { private: true, server: null, channel: null } : { private: false, server: r.server_name, channel: r.channel_name },
    })),
    next: rows.length > PAGE && last ? `${last.at}:${last.error_id}` : null,
  });
});
