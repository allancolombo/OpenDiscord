/**
 * Caixa de menções (N4): as mensagens recentes que mencionam a pessoa, em todos os
 * servidores dela, só nos canais que ela pode ver agora.
 */
import { Router } from 'express';
import { z } from 'zod';
import { loadSnapshot, visibleChannelIds } from '../channel-perms.js';
import { q, type Param } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { getMessagesByIds } from '../repo.js';

export const inboxRouter = Router();

const PAGE = 25;

const schema = z.object({
  before: z.coerce.number().int().positive().optional(),
  serverId: z.string().max(64).optional(),
  everyone: z.enum(['0', '1']).optional(),
  roles: z.enum(['0', '1']).optional(),
});

/** Canais visíveis para a pessoa em cada servidor (ou só no servidor `only`). */
async function visibleChannels(me: string, only?: string) {
  const servers = only
    ? await q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = $1 AND server_id = $2', me, only)
    : await q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = $1', me);
  const ids: string[] = [];
  for (const { server_id } of servers) {
    const snap = await loadSnapshot(server_id, [me]);
    if (snap) ids.push(...visibleChannelIds(snap, me));
  }
  return ids;
}

inboxRouter.get('/me/mentions', async (req, res) => {
  const me = currentUserId(req);
  const f = parse(schema, req.query);
  const channels = await visibleChannels(me, f.serverId);
  if (!channels.length) {
    res.json({ messages: [], hasMore: false });
    return;
  }
  const args: Param[] = [channels, me];
  const who = [
    '$2 = ANY(m.mention_users)',
    // Resposta a uma mensagem minha, com a menção ligada.
    '(m.reply_mention AND EXISTS (SELECT 1 FROM messages r WHERE r.id = m.reply_to_id AND r.author_id = $2))',
  ];
  if (f.roles !== '0') who.push('m.mention_roles && ARRAY(SELECT mr.role_id FROM member_roles mr WHERE mr.user_id = $2)');
  if (f.everyone !== '0') who.push('m.mention_everyone');
  const where = [
    'm.channel_id = ANY($1::text[])',
    "m.type IN ('default', 'team_call')",
    'm.author_id IS DISTINCT FROM $2',
    `(${who.join(' OR ')})`,
    'NOT EXISTS (SELECT 1 FROM mention_dismissals d WHERE d.user_id = $2 AND d.message_id = m.id)',
  ];
  if (f.before) {
    args.push(f.before);
    where.push(`m.id < $${args.length}`);
  }
  const rows = await q.all<{ id: string }>(
    `SELECT m.id FROM messages m WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ${PAGE + 1}`,
    ...args,
  );
  const ids = rows.slice(0, PAGE).map((r) => Number(r.id));
  res.json({ messages: await getMessagesByIds(ids), hasMore: rows.length > PAGE });
});

/** Tira a menção da caixa (só para quem tirou; a mensagem continua no canal). */
inboxRouter.delete('/me/mentions/:messageId', async (req, res) => {
  const me = currentUserId(req);
  const id = Number(param(req, 'messageId'));
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Mensagem inválida');
  await q.run(
    'INSERT INTO mention_dismissals (user_id, message_id) SELECT $1, id FROM messages WHERE id = $2 ON CONFLICT DO NOTHING',
    me,
    id,
  );
  res.status(204).end();
});
