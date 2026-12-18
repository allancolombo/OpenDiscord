import express, { Router } from 'express';
import { z } from 'zod';
import { MAX_GIF_AVATAR_BYTES, MAX_IMAGE_BYTES } from '../config.js';
import { q, tx } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { deleteMedia, detectImage, storeImage } from '../media.js';
import { broadcastUserUpdate } from '../membership.js';
import { getUser, mediaUrl, toPublicUser, type UserRow } from '../repo.js';
import * as rt from '../realtime.js';
import { gameHistory } from '../games.js';
import { isSuperadmin } from '../superadmin.js';
import { announce, evaluateBadges, myProgress, myResultsByGame, userBadges } from '../badges.js';
import { eventProgress } from '../badgeEvents.js';
import { profileStyleSchema, styleOf, styleViolation, visibleStyle } from '../profileStyle.js';
import { canUseTier, hasTurbo } from '../turbo.js';
import { steamSummary } from '../steam.js';
import {
  clearFavoriteGame,
  clearProfileMusic,
  favoriteChoiceSchema,
  favoriteGameOptions,
  favoriteGameView,
  musicHidden,
  setFavoriteGame,
  setProfileMusic,
  updateProfileMusic,
  visibleMusic,
} from '../profileFavorites.js';
import { MAX_MUSIC_S } from '../profileMusicLinks.js';

export const profileRouter = Router();

/** Início → Comunidades: grupo de quem está jogando sem estar numa chamada dos meus servidores. */
const OFF_CALL = '@fora-de-chamada';

/** Corpo cru (bytes da imagem); o tipo real é conferido pelos primeiros bytes. */
export const rawImage = express.raw({ type: () => true, limit: MAX_IMAGE_BYTES });
/** U7: a foto de perfil aceita GIF animado de até 8 MB; os outros formatos seguem com 2 MB. */
const rawAvatar = express.raw({ type: () => true, limit: MAX_GIF_AVATAR_BYTES });

const profileSchema = z.object({
  displayName: z
    .string('Informe o nome de exibição')
    .trim()
    .min(1, 'Informe o nome de exibição')
    .max(32, 'O nome de exibição pode ter no máximo 32 caracteres')
    .optional(),
  // U3/U5
  bio: z.string().trim().max(190, '"Sobre mim" pode ter até 190 caracteres.').optional(),
  pronouns: z.string().trim().max(40, 'Pronomes podem ter até 40 caracteres.').optional(),
  bannerColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida')
    .nullable()
    .optional(),
});

profileRouter.patch('/me', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(profileSchema, req.body);
  const old = (await getUser(me))!;
  await q.run(
    'UPDATE users SET display_name = $2, bio = $3, pronouns = $4, banner_color = $5 WHERE id = $1',
    me,
    body.displayName ?? old.display_name,
    body.bio ?? old.bio,
    body.pronouns ?? old.pronouns,
    body.bannerColor === undefined ? old.banner_color : body.bannerColor,
  );
  const user = (await getUser(me))!;
  if (body.displayName !== undefined && body.displayName !== old.display_name) await broadcastUserUpdate(user);
  res.json({ ...toPublicUser(user), ...profileExtras(user) });
});

/** Campos do cartão de perfil (U3) que só vêm quando alguém abre o cartão. */
export const profileExtras = (u: UserRow) => ({
  bio: u.bio,
  pronouns: u.pronouns,
  bannerColor: u.banner_color,
  bannerUrl: mediaUrl(u.banner_id),
  createdAt: Number(u.created_at),
  // U9 (sem os itens que a pessoa não pode mais usar: perdeu o Turbo, o nível mudou)
  style: visibleStyle(styleOf(u.profile_style), u.id),
  /** foto do tema (Turbo): sem o plano não aparece, mas fica guardada e volta com ele */
  themeImageUrl: canUseTier('turbo', u.id) ? mediaUrl(u.profile_bg_id ?? null) : null,
  /** tem o Turbo: o cartão ganha a borda e o selo */
  turbo: hasTurbo(u.id),
  /** música do perfil (Turbo): sem o plano não aparece, mas fica guardada e volta com ele */
  music: visibleMusic(u.profile_music, u.id),
});

/** Só para a dona do perfil: tem foto do tema guardada que não aparece por falta do Turbo. */
const themeImageHidden = (u: UserRow) => !!u.profile_bg_id && !canUseTier('turbo', u.id);

/** GIF no banner é do Turbo: sem o plano, o banner animado não aparece (fica guardado; volta com o Turbo). */
async function bannerLocked(u: UserRow): Promise<boolean> {
  if (!u.banner_id || canUseTier('turbo', u.id)) return false;
  const media = await q.one<{ mime: string }>('SELECT mime FROM media WHERE id = $1', u.banner_id);
  return media?.mime === 'image/gif';
}

/** U9: tema, decoração da foto, efeito, estilo do nome e insígnias ocultas (troca tudo de uma vez). */
profileRouter.put('/me/profile-style', async (req, res) => {
  const me = currentUserId(req);
  const style = parse(profileStyleSchema, req.body ?? {});
  const denied = styleViolation(style, me);
  if (denied) throw new HttpError(403, denied);
  await q.run('UPDATE users SET profile_style = $2 WHERE id = $1', me, JSON.stringify(style));
  res.json(style);
});

profileRouter.put('/me/banner', rawAvatar, async (req, res) => {
  const me = currentUserId(req);
  const user = await tx(async (t) => {
    const old = await t.one<{ banner_id: string | null }>('SELECT banner_id FROM users WHERE id = $1 FOR UPDATE', me);
    // GIF animado pode ir até 8 MB (como a foto de perfil); o resto continua no limite normal.
    const gif = Buffer.isBuffer(req.body) && detectImage(req.body) === 'image/gif';
    if (gif && !canUseTier('turbo', me)) throw new HttpError(403, 'GIF animado no banner é exclusivo do Turbo.');
    if (Buffer.isBuffer(req.body) && !gif && req.body.length > MAX_IMAGE_BYTES) {
      throw new HttpError(413, 'Imagem grande demais.');
    }
    const mediaId = await storeImage(t, req.body, me);
    await t.run('UPDATE users SET banner_id = $2 WHERE id = $1', me, mediaId);
    await deleteMedia(t, old?.banner_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  res.json({ ...toPublicUser(user), ...profileExtras(user) });
});

/** Foto do tema do perfil: fundo do cartão, por baixo das cores do tema. Só com o Turbo (GIF até 8 MB). */
profileRouter.put('/me/profile-background', rawAvatar, async (req, res) => {
  const me = currentUserId(req);
  if (!canUseTier('turbo', me)) throw new HttpError(403, 'A foto do tema é exclusiva do Turbo.');
  if (Buffer.isBuffer(req.body) && req.body.length > MAX_IMAGE_BYTES && detectImage(req.body) !== 'image/gif') {
    throw new HttpError(413, 'Imagem grande demais (máximo de 2 MB; GIF até 8 MB).');
  }
  const user = await tx(async (t) => {
    const old = await t.one<{ profile_bg_id: string | null }>('SELECT profile_bg_id FROM users WHERE id = $1 FOR UPDATE', me);
    const mediaId = await storeImage(t, req.body, me);
    await t.run('UPDATE users SET profile_bg_id = $2 WHERE id = $1', me, mediaId);
    await deleteMedia(t, old?.profile_bg_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  res.json({ ...toPublicUser(user), ...profileExtras(user) });
});

/** Tirar a foto do tema (funciona mesmo sem o Turbo, para quem quer apagar a que ficou guardada). */
profileRouter.delete('/me/profile-background', async (req, res) => {
  const me = currentUserId(req);
  const user = await tx(async (t) => {
    const old = await t.one<{ profile_bg_id: string | null }>('SELECT profile_bg_id FROM users WHERE id = $1 FOR UPDATE', me);
    await t.run('UPDATE users SET profile_bg_id = NULL WHERE id = $1', me);
    await deleteMedia(t, old?.profile_bg_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  res.json({ ...toPublicUser(user), ...profileExtras(user) });
});

profileRouter.delete('/me/banner', async (req, res) => {
  const me = currentUserId(req);
  const user = await tx(async (t) => {
    const old = await t.one<{ banner_id: string | null }>('SELECT banner_id FROM users WHERE id = $1 FOR UPDATE', me);
    await t.run('UPDATE users SET banner_id = NULL WHERE id = $1', me);
    await deleteMedia(t, old?.banner_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  res.json({ ...toPublicUser(user), ...profileExtras(user) });
});

/** Jogo favorito: o que dá para escolher (Steam conectada e jogos que o app viu a pessoa jogar). */
profileRouter.get('/me/favorite-game/options', async (req, res) => {
  res.json(await favoriteGameOptions(currentUserId(req)));
});

profileRouter.put('/me/favorite-game', async (req, res) => {
  const me = currentUserId(req);
  res.json(await setFavoriteGame(me, parse(favoriteChoiceSchema, req.body)));
});

profileRouter.delete('/me/favorite-game', async (req, res) => {
  await clearFavoriteGame(currentUserId(req));
  res.json({ ok: true });
});

/** Música do perfil (Turbo): link do YouTube, do YouTube Music ou de uma música do Spotify. */
profileRouter.put('/me/profile-music', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z.object({
      url: z.string('Cole o link da música').trim().min(1, 'Cole o link da música').max(500, 'Link longo demais'),
      start: z.number().int().min(0).max(MAX_MUSIC_S).optional(),
    }),
    req.body,
  );
  res.json(await setProfileMusic(me, body.url, body.start));
});

/** Onde o trecho começa e a duração que o player do app contou (os links do YouTube não trazem). */
profileRouter.patch('/me/profile-music', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z
      .object({
        start: z.number().min(0).max(MAX_MUSIC_S).optional(),
        duration: z.number().positive().max(MAX_MUSIC_S).optional(),
      })
      .refine((b) => b.start !== undefined || b.duration !== undefined, 'Nada para mudar'),
    req.body,
  );
  res.json(await updateProfileMusic(me, body));
});

profileRouter.delete('/me/profile-music', async (req, res) => {
  await clearProfileMusic(currentUserId(req));
  res.json({ ok: true });
});

/** U4: status personalizado. `expiresAt` absoluto (o app calcula "hoje" no fuso da pessoa). */
profileRouter.put('/me/custom-status', async (req, res) => {
  const me = currentUserId(req);
  const body = parse(
    z
      .object({
        text: z.string().trim().max(128, 'O status pode ter até 128 caracteres.'),
        emoji: z.string().max(80).nullable().optional(),
        expiresAt: z.number().int().positive().nullable().optional(),
      })
      .refine((b) => b.text || b.emoji, 'Escreva um texto ou escolha um emoji.'),
    req.body,
  );
  if (body.expiresAt && body.expiresAt <= Date.now()) throw new HttpError(400, 'O prazo já passou.');
  await q.run(
    'UPDATE users SET cs_text = $2, cs_emoji = $3, cs_expires = $4 WHERE id = $1',
    me,
    body.text || null,
    body.emoji ?? null,
    body.expiresAt ?? null,
  );
  const user = (await getUser(me))!;
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

profileRouter.delete('/me/custom-status', async (req, res) => {
  const me = currentUserId(req);
  await q.run('UPDATE users SET cs_text = NULL, cs_emoji = NULL, cs_expires = NULL WHERE id = $1', me);
  const user = (await getUser(me))!;
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

/** Quem pode ver o perfil de alguém: ver o comentário do cartão abaixo. Lança 404 se não pode. */
export async function assertCanSeeProfile(me: string, id: string) {
  if (id === me) return;
  const linked = await q.one(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM members a JOIN members b ON b.server_id = a.server_id WHERE a.user_id = $1 AND b.user_id = $2)
        OR EXISTS (SELECT 1 FROM dm_participants a JOIN dm_participants b ON b.channel_id = a.channel_id WHERE a.user_id = $1 AND b.user_id = $2)
        OR EXISTS (SELECT 1 FROM relationships r WHERE r.user_id = $1 AND r.target_id = $2 AND r.kind <> 'blocked')`,
    me,
    id,
  );
  const blockedMe = await q.one("SELECT 1 FROM relationships WHERE user_id = $2 AND target_id = $1 AND kind = 'blocked'", me, id);
  if (!linked || blockedMe) throw new HttpError(404, 'Pessoa não encontrada');
}

/**
 * Cartão de perfil de alguém (U3). Só para quem tem algo em comum com a pessoa:
 * um servidor, uma conversa, ou amizade/pedido (bloqueio esconde o perfil de quem bloqueou).
 */
profileRouter.get('/users/:id/profile', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  const user = await getUser(id);
  if (!user) throw new HttpError(404, 'Pessoa não encontrada');
  await assertCanSeeProfile(me, id);
  const [servers, friends] = await Promise.all([
    q.all<{ id: string; name: string; icon_id: string | null }>(
      `SELECT s.id, s.name, s.icon_id FROM servers s
         JOIN members a ON a.server_id = s.id AND a.user_id = $1
         JOIN members b ON b.server_id = s.id AND b.user_id = $2
        ORDER BY s.name LIMIT 20`,
      me,
      id,
    ),
    q.all<UserRow>(
      `SELECT u.* FROM relationships x
         JOIN relationships y ON y.target_id = x.target_id AND y.user_id = $2 AND y.kind = 'friend'
         JOIN users u ON u.id = x.target_id
        WHERE x.user_id = $1 AND x.kind = 'friend'
        ORDER BY u.display_name LIMIT 20`,
      me,
      id,
    ),
  ]);
  // U8: confere os níveis na hora (avisa a dona do perfil se subiu algum) e manda as insígnias.
  const style = styleOf(user.profile_style);
  announce(id, await evaluateBadges(id));
  const badges = await userBadges(id, style.hiddenBadges, id === me);
  const hideBanner = await bannerLocked(user);
  res.json({
    user: toPublicUser(user),
    ...profileExtras(user),
    ...(hideBanner ? { bannerUrl: null, ...(id === me ? { bannerHidden: true } : {}) } : {}),
    ...(id === me && themeImageHidden(user) ? { themeImageHidden: true } : {}),
    ...(id === me && musicHidden(user.profile_music, id) ? { musicHidden: true } : {}),
    badges,
    steam: await steamSummary(id, id === me).catch(() => null),
    favoriteGame: await favoriteGameView(id, user.favorite_game, id === me).catch(() => null),
    // Só no próprio perfil: progresso também das insígnias que ainda não tem.
    ...(id === me ? { progress: await myProgress(id), progressByGame: await myResultsByGame(id), eventProgress: eventProgress(id) } : {}),
    mutualServers: id === me ? [] : servers.map((s) => ({ id: s.id, name: s.name, iconUrl: mediaUrl(s.icon_id) })),
    mutualFriends: id === me ? [] : friends.map(toPublicUser),
  });
});

profileRouter.put('/me/avatar', rawAvatar, async (req, res) => {
  const me = currentUserId(req);
  if (Buffer.isBuffer(req.body) && req.body.length > MAX_IMAGE_BYTES && detectImage(req.body) !== 'image/gif') {
    throw new HttpError(413, 'Imagem grande demais (máximo de 2 MB; GIF até 8 MB).');
  }
  const user = await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', me);
    const mediaId = await storeImage(t, req.body, me);
    await t.run('UPDATE users SET avatar_id = $2 WHERE id = $1', me, mediaId);
    await deleteMedia(t, old?.avatar_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

profileRouter.delete('/me/avatar', async (req, res) => {
  const me = currentUserId(req);
  const user = await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', me);
    await t.run('UPDATE users SET avatar_id = NULL WHERE id = $1', me);
    await deleteMedia(t, old?.avatar_id ?? null);
    return (await t.one<UserRow>('SELECT * FROM users WHERE id = $1', me))!;
  });
  await broadcastUserUpdate(user);
  res.json(toPublicUser(user));
});

/** Status escolhido (U1): online, ausente, não perturbe ou invisível. Vale em todos os aparelhos. */
profileRouter.patch('/me/status', async (req, res) => {
  const me = currentUserId(req);
  const { status } = parse(z.object({ status: z.enum(['online', 'idle', 'dnd', 'invisible']) }), req.body);
  await q.run('UPDATE users SET status = $2 WHERE id = $1', me, status);
  await rt.setChosenStatus(me, status);
  res.json({ status });
});

/** Histórico de jogos (app desktop): mesma regra de quem pode ver o perfil. */
profileRouter.get('/users/:id/games', async (req, res) => {
  const me = currentUserId(req);
  const id = param(req, 'id');
  if (!(await getUser(id))) throw new HttpError(404, 'Pessoa não encontrada');
  if (id !== me && !isSuperadmin(me)) {
    const linked = await q.one(
      `SELECT 1 WHERE (EXISTS (SELECT 1 FROM members a JOIN members b ON b.server_id = a.server_id WHERE a.user_id = $1 AND b.user_id = $2)
          OR EXISTS (SELECT 1 FROM dm_participants a JOIN dm_participants b ON b.channel_id = a.channel_id WHERE a.user_id = $1 AND b.user_id = $2)
          OR EXISTS (SELECT 1 FROM relationships r WHERE r.user_id = $1 AND r.target_id = $2 AND r.kind <> 'blocked'))
        AND NOT EXISTS (SELECT 1 FROM relationships WHERE user_id = $2 AND target_id = $1 AND kind = 'blocked')`,
      me,
      id,
    );
    if (!linked) throw new HttpError(404, 'Pessoa não encontrada');
  }
  res.json(await gameHistory(id));
});

/**
 * Início → Comunidades: meus servidores (membros, online, quem joga o quê agora) e os jogos que
 * joguei desde `since` (começo da semana, no fuso de quem pede).
 */
profileRouter.get('/me/overview', async (req, res) => {
  const me = currentUserId(req);
  const weekAgo = Date.now() - 7 * 86_400_000;
  const sinceRaw = Number(req.query.since);
  const since = Number.isFinite(sinceRaw) && sinceRaw >= weekAgo - 86_400_000 ? sinceRaw : weekAgo;
  const servers = await q.all<{ id: string; name: string; icon_id: string | null }>(
    `SELECT s.id, s.name, s.icon_id FROM servers s JOIN members m ON m.server_id = s.id
      WHERE m.user_id = $1 ORDER BY s.name`,
    me,
  );
  const members = await q.all<{ server_id: string; user_id: string }>(
    'SELECT server_id, user_id FROM members WHERE server_id = ANY($1)',
    servers.map((s) => s.id),
  );
  const byServer = new Map<string, string[]>();
  for (const m of members) byServer.set(m.server_id, [...(byServer.get(m.server_id) ?? []), m.user_id]);
  // Quem está jogando agora, por jogo e por servidor (sem contar eu mesmo). Cada pessoa conta uma
  // vez só: no servidor em cuja chamada ela está; sem chamada, em "Fora de chamada" (OFF_CALL).
  // Antes ela aparecia jogando em todos os servidores de que é membro.
  const playingNow = new Map<string, Map<string, Set<string>>>();
  const serverName = new Map(servers.map((s) => [s.id, s.name]));
  const list = servers.map((s) => {
    const ids = byServer.get(s.id) ?? [];
    const games = new Map<string, { name: string; icon: string | null; color: string | null; players: number }>();
    let online = 0;
    for (const id of ids) {
      if (!rt.isOnline(id)) continue;
      online++;
      const a = rt.activityOf(id);
      if (!a) continue;
      const where = rt.voiceServerOf(id);
      if (id !== me) {
        // Chamada num servidor que não é meu: não conto onde está.
        const key = where && serverName.has(where) ? where : OFF_CALL;
        const per = playingNow.get(a.name) ?? new Map<string, Set<string>>();
        per.set(key, (per.get(key) ?? new Set()).add(id));
        playingNow.set(a.name, per);
      }
      // O card do servidor só mostra quem está jogando dentro dele (numa chamada dele).
      if (where !== s.id) continue;
      const g = games.get(a.name) ?? { name: a.name, icon: a.icon, color: a.color, players: 0 };
      g.players++;
      games.set(a.name, g);
    }
    return {
      id: s.id,
      name: s.name,
      iconUrl: mediaUrl(s.icon_id),
      members: ids.length,
      online,
      games: [...games.values()].sort((a, b) => b.players - a.players),
    };
  });
  const now = Date.now();
  const week = await q.all<{ exe: string; name: string; icon_id: string | null; color: string | null; total: string; days: string; rank: string | null; players: string | null }>(
    `WITH totals AS (
       SELECT user_id, exe, SUM(COALESCE(ended_at, $3) - started_at) AS t FROM game_sessions GROUP BY user_id, exe
     ), ranked AS (
       SELECT user_id, exe, RANK() OVER (PARTITION BY exe ORDER BY t DESC) AS rank, COUNT(*) OVER (PARTITION BY exe) AS players
         FROM totals
     )
     SELECT g.exe, g.name, g.icon_id, g.color,
            (SELECT r.rank FROM ranked r WHERE r.exe = g.exe AND r.user_id = $1) AS rank,
            (SELECT r.players FROM ranked r WHERE r.exe = g.exe AND r.user_id = $1) AS players,
            SUM(COALESCE(s.ended_at, $3) - GREATEST(s.started_at, $2)) AS total,
            COUNT(DISTINCT (GREATEST(s.started_at, $2) / 86400000)) AS days
       FROM game_sessions s JOIN games g ON g.exe = s.exe
      WHERE s.user_id = $1 AND g.status = 'approved' AND COALESCE(s.ended_at, $3) > $2
      GROUP BY g.exe, g.name, g.icon_id, g.color
      ORDER BY total DESC`,
    me,
    since,
    now,
  );
  const playerIds = [...new Set([...playingNow.values()].flatMap((per) => [...per.values()].flatMap((set) => [...set])))];
  const people = new Map(
    (await q.all<UserRow>('SELECT * FROM users WHERE id = ANY($1)', playerIds)).map((u) => [u.id, toPublicUser(u)]),
  );
  const nowFor = (name: string) => {
    const per = playingNow.get(name);
    if (!per) return { online: 0, byServer: [] };
    const all = new Set<string>();
    // "Fora de chamada" por último.
    const entries = [...per.entries()].sort(([a], [b]) => Number(a === OFF_CALL) - Number(b === OFF_CALL));
    const byServer = entries.map(([sid, ids]) => {
      ids.forEach((id) => all.add(id));
      return {
        serverId: sid,
        serverName: sid === OFF_CALL ? 'Fora de chamada' : (serverName.get(sid) ?? ''),
        users: [...ids].flatMap((id) => {
          const u = people.get(id);
          return u ? [{ id: u.id, displayName: u.displayName, avatarUrl: u.avatarUrl, avatarColor: u.avatarColor }] : [];
        }),
      };
    });
    return { online: all.size, byServer };
  };
  res.json({
    servers: list,
    week: week.map((r) => ({ exe: r.exe, name: r.name, icon: mediaUrl(r.icon_id), color: r.color, totalMs: Number(r.total), days: Number(r.days), rank: Number(r.rank ?? 0), players: Number(r.players ?? 0), now: nowFor(r.name) })),
  });
});
