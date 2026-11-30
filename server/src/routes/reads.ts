/**
 * O que cada pessoa já leu: canais com mensagens novas e quantas menções a ela
 * ainda não foram vistas. Fica no servidor para valer em todos os dispositivos.
 */
import { Router } from 'express';
import { z } from 'zod';
import { getChannelAccess, loadSnapshot, visibleChannelIds } from '../channel-perms.js';
import { q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { has, Perm } from '../permissions.js';
import * as rt from '../realtime.js';
import { getChannel, serverIdsForUser } from '../repo.js';

export const readsRouter = Router();

/** Ao entrar num servidor, o histórico antigo não conta como novo. */
export async function markServerRead(serverId: string, userId: string) {
  await q.run(
    `INSERT INTO read_states (user_id, channel_id, last_read_id)
       SELECT $2, c.id, COALESCE((SELECT max(id) FROM messages x WHERE x.channel_id = c.id), 0)
         FROM channels c WHERE c.server_id = $1 AND c.type = 'text'
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`,
    serverId,
    userId,
  );
}

/** Mensagens que avisam a pessoa: menção direta, a um cargo dela, @everyone/@here ou resposta com menção. */
const MENTIONS_ME = `
  x.author_id <> $1 AND (
    $1 = ANY(x.mention_users) OR x.mention_everyone
    OR x.mention_roles && ARRAY(SELECT role_id FROM member_roles WHERE user_id = $1 AND server_id = c.server_id)
    OR (x.reply_mention AND EXISTS (SELECT 1 FROM messages r WHERE r.id = x.reply_to_id AND r.author_id = $1))
  )`;

readsRouter.get('/me/read-states', async (req, res) => {
  const me = currentUserId(req);
  const rows = await q.all<{
    channel_id: string;
    server_id: string;
    last_message_id: string | null;
    last_read_id: string;
    mentions: number;
  }>(
    `SELECT c.id AS channel_id, c.server_id,
            (SELECT max(id) FROM messages x WHERE x.channel_id = c.id) AS last_message_id,
            COALESCE(rs.last_read_id, 0) AS last_read_id,
            (SELECT count(*) FROM messages x
              WHERE x.channel_id = c.id AND x.id > COALESCE(rs.last_read_id, 0) AND ${MENTIONS_ME})::int AS mentions
       FROM channels c
       JOIN members m ON m.server_id = c.server_id AND m.user_id = $1
       LEFT JOIN read_states rs ON rs.channel_id = c.id AND rs.user_id = $1
      WHERE c.type = 'text'`,
    me,
  );
  // Só canais que a pessoa vê.
  const visible = new Set<string>();
  for (const serverId of await serverIdsForUser(me)) {
    const snap = await loadSnapshot(serverId, [me]);
    if (snap) for (const id of visibleChannelIds(snap, me)) visible.add(id);
  }
  res.json(
    rows
      .filter((r) => visible.has(r.channel_id))
      .map((r) => ({
        channelId: r.channel_id,
        serverId: r.server_id,
        lastMessageId: Number(r.last_message_id ?? 0),
        lastReadId: Number(r.last_read_id),
        mentions: r.mentions,
      })),
  );
});

readsRouter.post('/channels/:id/ack', async (req, res) => {
  const me = currentUserId(req);
  const channel = await getChannel(param(req, 'id'));
  const access = channel ? await getChannelAccess(channel.server_id, channel.id, me) : null;
  if (!channel || channel.type !== 'text' || !has(access, Perm.VIEW_CHANNEL)) throw new HttpError(404, 'Canal não encontrado');
  const { messageId } = parse(z.object({ messageId: z.number().int().min(0) }), req.body);
  const row = await q.one<{ last_read_id: string }>(
    `INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)
     RETURNING last_read_id`,
    me,
    channel.id,
    messageId,
  );
  const lastReadId = Number(row!.last_read_id);
  // Outras abas e dispositivos da pessoa também tiram o aviso.
  rt.emitToUser(me, 'read:ack', { channelId: channel.id, lastReadId });
  res.json({ lastReadId });
});
