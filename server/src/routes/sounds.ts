/**
 * Sons do painel de sons enviados pelos membros. Cada som vale no servidor todo
 * (channel_id NULL) ou só num canal de voz.
 *
 * Quem pode enviar/editar/apagar: "Gerenciar sons". No cargo vale para os sons do
 * servidor todo; liberado numa exceção de canal, só para os sons daquele canal.
 * Tocar um som é pelo voice:sound do realtime (quem pode falar, no canal certo).
 */
import express, { Router } from 'express';
import { z } from 'zod';
import { q, tx } from '../db.js';
import { getChannelAccess } from '../channel-perms.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { storeAudio } from '../media.js';
import { getAccess, has, Perm, requireMember } from '../permissions.js';
import { getChannel } from '../repo.js';
import * as rt from '../realtime.js';
import { audit, type AuditChange } from '../audit.js';

export const soundsRouter = Router();

export const MAX_SOUNDS = 60;
/** Cabe um trecho de 30 s recortado pelo app (WAV mono 24 kHz ≈ 1,4 MB). */
export const MAX_SOUND_BYTES = 2 * 1024 * 1024;
/**
 * Duração máxima de cada som: ajuste do servidor (servers.sound_max_ms), entre estes
 * limites. O app mede a duração ao enviar (o servidor não decodifica áudio).
 */
export const SOUND_MAX_MS_MIN = 1000;
export const SOUND_MAX_MS_LIMIT = 30_000;

interface SoundRow {
  id: string;
  server_id: string;
  channel_id: string | null;
  name: string;
  emoji: string | null;
  volume: number;
  duration_ms: number;
  created_by: string | null;
  created_at: string | number;
}

export const toSound = (r: SoundRow) => ({
  id: r.id,
  serverId: r.server_id,
  channelId: r.channel_id,
  name: r.name,
  emoji: r.emoji,
  volume: Number(r.volume),
  durationMs: Number(r.duration_ms),
  createdBy: r.created_by,
  createdAt: Number(r.created_at),
});

export type Sound = ReturnType<typeof toSound>;

export async function listSounds(serverId: string): Promise<Sound[]> {
  const rows = await q.all<SoundRow>('SELECT * FROM sounds WHERE server_id = $1 ORDER BY created_at, id', serverId);
  return rows.map(toSound);
}

const getSound = (id: string) => q.one<SoundRow>('SELECT * FROM sounds WHERE id = $1', id);

/** Avisa o servidor; cada pessoa recebe só os sons dos canais que ela vê. */
export async function broadcastSounds(serverId: string) {
  const sounds = await listSounds(serverId);
  await rt.emitPerVisibility(serverId, 'sounds:update', (visible) => ({
    serverId,
    sounds: sounds.filter((s) => !s.channelId || visible.has(s.channelId)),
  }));
}

/** Pode gerenciar os sons deste lugar? Servidor todo: permissão do cargo. Canal: a do canal (vale exceção). */
async function canManage(serverId: string, channelId: string | null, userId: string) {
  const access = channelId ? await getChannelAccess(serverId, channelId, userId) : await getAccess(serverId, userId);
  return has(access, Perm.MANAGE_SOUNDS);
}

async function requireManage(serverId: string, channelId: string | null, userId: string) {
  if (await canManage(serverId, channelId, userId)) return;
  throw new HttpError(
    403,
    channelId ? 'Você não tem permissão para gerenciar os sons deste canal.' : 'Você não tem permissão para gerenciar os sons do servidor.',
  );
}

/** O canal precisa ser de voz e do mesmo servidor. */
async function requireVoiceChannel(serverId: string, channelId: string) {
  const ch = await getChannel(channelId);
  if (!ch || ch.server_id !== serverId || ch.type !== 'voice') throw new HttpError(400, 'Escolha um canal de voz deste servidor.');
  return ch;
}

const soundName = z
  .string('Dê um nome ao som')
  .trim()
  .min(1, 'Dê um nome ao som')
  .max(32, 'O nome pode ter até 32 caracteres.');
// Um emoji (ou nada). Aceita sequências compostas (👍🏽, 🏳️‍🌈, 🇧🇷), sem letras.
const soundEmoji = z
  .string()
  .trim()
  .max(16, 'Use um emoji só.')
  .refine((s) => s === '' || (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s) && !/\p{L}/u.test(s)), 'Use um emoji só.')
  .transform((s) => s || null);
const soundVolume = z.coerce.number().min(0.05, 'Volume mínimo: 5%.').max(1, 'Volume máximo: 100%.');
const channelRef = z
  .string()
  .trim()
  .transform((s) => s || null)
  .nullable();

const rawAudio = express.raw({ type: () => true, limit: MAX_SOUND_BYTES });

soundsRouter.get('/servers/:id/sounds', async (req, res) => {
  const serverId = param(req, 'id');
  await requireMember(serverId, currentUserId(req));
  res.json(await listSounds(serverId));
});

soundsRouter.post('/servers/:id/sounds', rawAudio, async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requireMember(serverId, me);
  const meta = parse(
    z.object({
      name: soundName,
      emoji: soundEmoji.optional().default(''),
      channelId: channelRef.optional().default(null),
      volume: soundVolume.optional().default(1),
      durationMs: z.coerce.number('Informe a duração do som.').int().min(1, 'Informe a duração do som.'),
    }),
    req.query,
  );
  if (meta.channelId) await requireVoiceChannel(serverId, meta.channelId);
  await requireManage(serverId, meta.channelId, me);
  const limit = (await q.one<{ sound_max_ms: number }>('SELECT sound_max_ms FROM servers WHERE id = $1', serverId))?.sound_max_ms ?? 10000;
  // Folga de 0,3 s para arredondamentos de quem mede (decodificadores variam um pouco).
  if (meta.durationMs > limit + 300) {
    throw new HttpError(400, `Neste servidor cada som pode ter até ${limit / 1000} segundos. Recorte um trecho menor.`);
  }

  const id = await tx(async (t) => {
    const count = await t.one<{ n: string }>('SELECT count(*) AS n FROM sounds WHERE server_id = $1', serverId);
    if (Number(count?.n ?? 0) >= MAX_SOUNDS) throw new HttpError(400, `O servidor já tem ${MAX_SOUNDS} sons, o máximo.`);
    const mediaId = await storeAudio(t, req.body, me);
    await t.run(
      `INSERT INTO sounds (id, server_id, channel_id, name, emoji, volume, duration_ms, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      mediaId,
      serverId,
      meta.channelId,
      meta.name,
      meta.emoji,
      meta.volume,
      meta.durationMs,
      me,
      Date.now(),
    );
    return mediaId;
  });
  await audit(serverId, me, 'sound.create', { type: 'sound', id, name: meta.name });
  await broadcastSounds(serverId);
  res.status(201).json(toSound((await getSound(id))!));
});

async function soundTarget(id: string, me: string) {
  const row = await getSound(id);
  if (!row) throw new HttpError(404, 'Som não encontrado');
  await requireMember(row.server_id, me);
  await requireManage(row.server_id, row.channel_id, me);
  return row;
}

soundsRouter.patch('/sounds/:id', async (req, res) => {
  const me = currentUserId(req);
  const row = await soundTarget(param(req, 'id'), me);
  const body = parse(
    z.object({ name: soundName.optional(), emoji: soundEmoji.optional(), channelId: channelRef.optional(), volume: soundVolume.optional() }),
    req.body,
  );
  // Mudar de lugar exige poder gerenciar o lugar novo também.
  if (body.channelId !== undefined && body.channelId !== row.channel_id) {
    if (body.channelId) await requireVoiceChannel(row.server_id, body.channelId);
    await requireManage(row.server_id, body.channelId, me);
  }
  const next = {
    name: body.name ?? row.name,
    emoji: body.emoji !== undefined ? body.emoji : row.emoji,
    channel_id: body.channelId !== undefined ? body.channelId : row.channel_id,
    volume: body.volume ?? Number(row.volume),
  };
  const changes: AuditChange[] = [];
  if (next.name !== row.name) changes.push({ key: 'name', old: row.name, new: next.name });
  if (next.emoji !== row.emoji) changes.push({ key: 'emoji', old: row.emoji, new: next.emoji });
  if (next.channel_id !== row.channel_id) changes.push({ key: 'channel', old: row.channel_id, new: next.channel_id });
  if (next.volume !== Number(row.volume)) changes.push({ key: 'volume', old: Number(row.volume), new: next.volume });
  if (changes.length) {
    await q.run(
      'UPDATE sounds SET name = $2, emoji = $3, channel_id = $4, volume = $5 WHERE id = $1',
      row.id,
      next.name,
      next.emoji,
      next.channel_id,
      next.volume,
    );
    // No registro, o canal aparece pelo nome (o id não diz nada para quem lê).
    for (const c of changes) {
      if (c.key !== 'channel') continue;
      c.old = c.old ? ((await getChannel(String(c.old)))?.name ?? null) : null;
      c.new = c.new ? ((await getChannel(String(c.new)))?.name ?? null) : null;
    }
    await audit(row.server_id, me, 'sound.update', { type: 'sound', id: row.id, name: next.name }, changes);
    await broadcastSounds(row.server_id);
  }
  res.json(toSound((await getSound(row.id))!));
});

soundsRouter.delete('/sounds/:id', async (req, res) => {
  const me = currentUserId(req);
  const row = await soundTarget(param(req, 'id'), me);
  // Apagar o áudio apaga o som (ON DELETE CASCADE).
  await q.run('DELETE FROM media WHERE id = $1', row.id);
  await audit(row.server_id, me, 'sound.delete', { type: 'sound', id: row.id, name: row.name });
  await broadcastSounds(row.server_id);
  res.status(204).end();
});
