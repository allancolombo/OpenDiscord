/**
 * Mensagens diretas (D1): conversa privada entre duas pessoas, fora de servidores.
 * É um canal do tipo 'dm' sem servidor; mensagens, anexos, reações e lidas usam as
 * rotas de sempre. Aqui ficam só abrir, listar e fechar a conversa.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import * as rt from '../realtime.js';
import { relationshipOf } from '../relationships.js';
import { getUser, toPublicUser, type UserRow } from '../repo.js';

export const dmsRouter = Router();

interface DmRow extends UserRow {
  channel_id: string;
  created: string;
  last_message_id: string | null;
  last_message_at: string | null;
}

const DM_SELECT = `
  SELECT c.id AS channel_id, c.created_at AS created, u.*,
         (SELECT max(id) FROM messages x WHERE x.channel_id = c.id) AS last_message_id,
         (SELECT max(created_at) FROM messages x WHERE x.channel_id = c.id) AS last_message_at
    FROM dm_participants me
    JOIN channels c ON c.id = me.channel_id
    JOIN dm_participants other ON other.channel_id = c.id AND other.user_id <> me.user_id
    JOIN users u ON u.id = other.user_id
   WHERE me.user_id = $1`;

const toDm = (r: DmRow) => ({
  id: r.channel_id,
  recipient: { ...toPublicUser(r), online: rt.isOnline(r.id), status: rt.presenceOf(r.id) },
  lastMessageId: Number(r.last_message_id ?? 0),
  /** para ordenar a lista: a mensagem mais recente, ou quando a conversa foi aberta */
  lastActivityAt: Number(r.last_message_at ?? r.created),
});

export async function dmOut(userId: string, channelId: string) {
  const row = await q.one<DmRow>(`${DM_SELECT} AND c.id = $2`, userId, channelId);
  return row ? toDm(row) : null;
}

/** Conversas abertas, da mais recente para a mais antiga. */
dmsRouter.get('/me/dms', async (req, res) => {
  const rows = await q.all<DmRow>(`${DM_SELECT} AND me.open`, currentUserId(req));
  res.json(rows.map(toDm).sort((a, b) => b.lastActivityAt - a.lastActivityAt));
});

/** Pode mandar mensagem direta: amigos ou quem divide um servidor (sem bloqueio de nenhum lado). */
async function requireCanDm(me: string, other: string) {
  const [mine, theirs] = await Promise.all([relationshipOf(me, other), relationshipOf(other, me)]);
  if (mine === 'blocked') throw new HttpError(403, 'Você bloqueou esta pessoa. Desbloqueie para conversar.');
  if (theirs === 'blocked') throw new HttpError(403, 'Não foi possível mandar mensagem para esta pessoa.');
  if (mine === 'friend') return;
  const shared = await q.one(
    `SELECT 1 FROM members a JOIN members b ON b.server_id = a.server_id WHERE a.user_id = $1 AND b.user_id = $2 LIMIT 1`,
    me,
    other,
  );
  if (!shared) throw new HttpError(403, 'Vocês precisam ser amigos ou estar num mesmo servidor para conversar.');
}

/** Chamadas em andamento nas minhas conversas (D5), no mesmo formato dos canais de voz. */
dmsRouter.get('/me/dms/voice', async (req, res) => {
  const mine = await q.all<{ channel_id: string }>('SELECT channel_id FROM dm_participants WHERE user_id = $1', currentUserId(req));
  res.json(rt.voiceStates(rt.DM_VOICE, new Set(mine.map((r) => r.channel_id))));
});

/** Abre (ou reabre) a conversa com uma pessoa. */
dmsRouter.post('/me/dms', async (req, res) => {
  const me = currentUserId(req);
  const { userId } = parse(z.object({ userId: z.string().min(1).max(64) }), req.body);
  if (userId === me) throw new HttpError(400, 'Você não pode abrir uma conversa consigo mesmo.');
  if (!(await getUser(userId))) throw new HttpError(404, 'Pessoa não encontrada');
  await requireCanDm(me, userId);

  const key = [me, userId].sort().join(':');
  let channelId = (await q.one<{ id: string }>('SELECT id FROM channels WHERE dm_key = $1', key))?.id;
  if (!channelId) {
    const id = randomUUID();
    await tx(async (t) => {
      await t.run(
        `INSERT INTO channels (id, server_id, name, type, position, created_at, dm_key)
         VALUES ($1, NULL, '', 'dm', 0, $2, $3) ON CONFLICT (dm_key) DO NOTHING`,
        id,
        Date.now(),
        key,
      );
      const existing = await t.one<{ id: string }>('SELECT id FROM channels WHERE dm_key = $1', key);
      channelId = existing!.id;
      // Só quem abriu vê a conversa na lista até a primeira mensagem.
      await t.run(
        `INSERT INTO dm_participants (channel_id, user_id, open) VALUES ($1, $2, TRUE), ($1, $3, FALSE) ON CONFLICT DO NOTHING`,
        channelId,
        me,
        userId,
      );
    });
  } else {
    await q.run('UPDATE dm_participants SET open = TRUE WHERE channel_id = $1 AND user_id = $2', channelId, me);
  }
  const dm = (await dmOut(me, channelId!))!;
  rt.emitToUser(me, 'dm:open', dm);
  res.status(201).json(dm);
});

/** Fecha a conversa na lista (o histórico continua; volta com a próxima mensagem). */
dmsRouter.delete('/me/dms/:id', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  await q.run('UPDATE dm_participants SET open = FALSE WHERE channel_id = $1 AND user_id = $2', id, me);
  rt.emitToUser(me, 'dm:close', { id });
  res.status(204).end();
});

/** Mensagem nova numa conversa: reabre para quem tinha fechado e avisa a lista. */
export async function reopenDm(channelId: string) {
  const closed = await q.all<{ user_id: string }>(
    'UPDATE dm_participants SET open = TRUE WHERE channel_id = $1 AND NOT open RETURNING user_id',
    channelId,
  );
  for (const r of closed) {
    const dm = await dmOut(r.user_id, channelId);
    if (dm) rt.emitToUser(r.user_id, 'dm:open', dm);
  }
}

export { requireCanDm };
