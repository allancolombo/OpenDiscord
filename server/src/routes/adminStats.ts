/**
 * Painel geral do superadmin (Início › Comunidades › Admin): como o Concord todo foi usado num
 * período. O app manda o período (`from`/`to`) e o anterior, do mesmo tamanho, para comparar
 * (`prevFrom`/`prevTo`), em ms; e o fuso (`tz`, minutos a somar ao UTC) para os baldes do gráfico
 * e o mapa de horários de pico. Bots não entram em nada.
 *
 * De onde vem cada número:
 * - tempo de uso e em chamada por pessoa: user_usage (por hora, desde a migração 64);
 * - gente online no Concord todo e o pico: app_stats (a cada 5 min, desde a migração 64);
 * - ranking de servidores: server_stats (a cada 5 min, 90 dias);
 * - jogos: game_sessions; mensagens e contas novas: messages e users.
 */
import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db.js';
import { currentUserId, HttpError, parse } from '../http.js';
import { mediaUrl, toPublicUser, type UserRow } from '../repo.js';
import * as rt from '../realtime.js';
import { isSuperadmin } from '../superadmin.js';
import { livekitEnabled } from '../livekit.js';
import { saveVoiceMode, voiceMode, voiceModeChoice } from '../voiceMode.js';

export const adminStatsRouter = Router();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_SPAN = 100 * DAY;

const statsQuery = z
  .object({
    from: z.coerce.number().int().nonnegative(),
    to: z.coerce.number().int().positive(),
    prevFrom: z.coerce.number().int().nonnegative(),
    prevTo: z.coerce.number().int().positive(),
    tz: z.coerce.number().int().min(-840).max(840).default(0),
  })
  .refine(
    (v) => v.from < v.to && v.to - v.from <= MAX_SPAN && v.prevFrom < v.prevTo && v.prevTo - v.prevFrom <= MAX_SPAN,
    'Período inválido.',
  );

/** Balde do gráfico: 30 min (até um dia e meio), 1 h (até 8 dias), 6 h (até 31 dias), senão 1 dia. */
function bucketFor(span: number) {
  if (span <= 1.5 * DAY) return 30 * 60_000;
  if (span <= 8 * DAY) return HOUR;
  if (span <= 31 * DAY) return 6 * HOUR;
  return DAY;
}

/** Pelo navegador da última sessão: app desktop, Android, iPhone ou navegador. */
function platformOf(ua: string | null): string | null {
  if (!ua) return null;
  if (/Concord|OpenDiscord|Electron/.test(ua)) return 'App desktop';
  if (/Android/.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/.test(ua)) return 'iPhone';
  return 'Navegador';
}

const num = (v: string | number | null | undefined) => Number(v ?? 0);

/** Sessões de jogo aprovado cortadas no período: $1 = de, $2 = até, $3 = agora. */
const PLAYED = `LEAST(COALESCE(s.ended_at, $3::bigint), $2::bigint) - GREATEST(s.started_at, $1::bigint)`;
const PLAYED_WHERE = `g.status = 'approved' AND s.started_at < $2::bigint AND COALESCE(s.ended_at, $3::bigint) > $1::bigint`;

/** Os números do topo (os que dá para comparar com o período anterior). */
async function summary(from: number, to: number, now: number) {
  const [usage, active, games, peak, msgs] = await Promise.all([
    q.one<{ online: string | null; voice: string | null }>(
      'SELECT SUM(online_ms) AS online, SUM(voice_ms) AS voice FROM user_usage x JOIN users u ON u.id = x.user_id WHERE x.hour >= $1 AND x.hour < $2 AND NOT u.is_bot',
      from,
      to,
    ),
    // Quem usou o app no período: tempo de uso registrado ou sessão vista nele.
    q.one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM (
         SELECT user_id FROM user_usage WHERE hour >= $1 AND hour < $2 AND online_ms > 0
         UNION
         SELECT user_id FROM sessions WHERE last_seen_at >= $1 AND last_seen_at < $2
       ) a JOIN users u ON u.id = a.user_id WHERE NOT u.is_bot`,
      from,
      to,
    ),
    q.one<{ ms: string | null; games: number }>(
      `SELECT SUM(${PLAYED}) AS ms, COUNT(DISTINCT COALESCE(g.external_id, g.exe))::int AS games
         FROM game_sessions s JOIN games g ON g.exe = s.exe JOIN users u ON u.id = s.user_id
        WHERE ${PLAYED_WHERE} AND NOT u.is_bot`,
      from,
      to,
      now,
    ),
    q.one<{ at: string; online: number }>('SELECT at, online FROM app_stats WHERE at >= $1 AND at < $2 ORDER BY online DESC, at DESC LIMIT 1', from, to),
    q.one<{ n: number }>(
      'SELECT COUNT(*)::int AS n FROM messages m JOIN users u ON u.id = m.author_id WHERE m.created_at >= $1 AND m.created_at < $2 AND NOT u.is_bot',
      from,
      to,
    ),
  ]);
  return {
    active: active?.n ?? 0,
    usageMs: num(usage?.online),
    voiceMs: num(usage?.voice),
    gamesMs: num(games?.ms),
    games: games?.games ?? 0,
    peak: peak ? { online: peak.online, at: num(peak.at) } : null,
    messages: msgs?.n ?? 0,
  };
}

adminStatsRouter.get('/admin/stats', async (req, res) => {
  if (!isSuperadmin(currentUserId(req))) throw new HttpError(403, 'Só para a administração do Concord.');
  const { from, to: rawTo, prevFrom, prevTo, tz } = parse(statsQuery, req.query);
  const now = Date.now();
  const to = Math.min(rawTo, now);
  if (to <= from) throw new HttpError(400, 'Período inválido.');
  const offset = tz * 60_000;
  const bucket = bucketFor(to - from);
  // Com um dia só, o mapa de horários fica vazio: usa pelo menos os últimos 7 dias.
  const heatFrom = Math.min(from, to - 7 * DAY);

  const [cur, prev, accounts, newAccounts, since, timeline, heat, servers, people, games] = await Promise.all([
    summary(from, to, now),
    summary(prevFrom, prevTo, now),
    q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM users WHERE NOT is_bot AND deleted_at IS NULL'),
    q.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM users WHERE NOT is_bot AND created_at >= $1 AND created_at < $2', from, to),
    q.one<{ usage: string | null; online: string | null }>('SELECT (SELECT MIN(hour) FROM user_usage) AS usage, (SELECT MIN(at) FROM app_stats) AS online'),
    q.all<{ at: string; online: number; in_voice: number }>(
      `SELECT ((at + $3::bigint) / $4::bigint) * $4::bigint - $3::bigint AS at, AVG(online)::float AS online, AVG(in_voice)::float AS in_voice
         FROM app_stats WHERE at >= $1 AND at < $2 GROUP BY 1 ORDER BY 1`,
      from,
      to,
      offset,
      bucket,
    ),
    q.all<{ dow: number; hour: number; v: number }>(
      `SELECT EXTRACT(DOW FROM t)::int AS dow, EXTRACT(HOUR FROM t)::int AS hour, AVG(online)::float AS v
         FROM (SELECT to_timestamp(((at + $3::bigint) / 1000)::float8) AT TIME ZONE 'UTC' AS t, online
                 FROM app_stats WHERE at >= $1 AND at < $2) x
        GROUP BY 1, 2`,
      heatFrom,
      to,
      offset,
    ),
    // Superadmins e bots não contam como membros (o superadmin entra em todos os servidores).
    q.all<{ id: string; name: string; icon_id: string | null; online_sum: string; peak: number; voice_sum: string; members: number }>(
      `SELECT s.id, s.name, s.icon_id, SUM(st.online) AS online_sum, MAX(st.online)::int AS peak, SUM(st.in_voice) AS voice_sum,
              (SELECT COUNT(*)::int FROM members m JOIN users u ON u.id = m.user_id
                WHERE m.server_id = s.id AND NOT u.is_bot AND NOT u.is_superadmin) AS members
         FROM server_stats st JOIN servers s ON s.id = st.server_id
        WHERE st.at >= $1 AND st.at < $2
        GROUP BY s.id, s.name, s.icon_id
       HAVING SUM(st.online) > 0 OR SUM(st.in_voice) > 0
        ORDER BY 4 DESC
        LIMIT 10`,
      from,
      to,
    ),
    q.all<UserRow & { online_ms: string; voice_ms: string; game_ms: string; last_seen_at: string | null; user_agent: string | null }>(
      `WITH usage_t AS (
         SELECT user_id, SUM(online_ms) AS online, SUM(voice_ms) AS voice FROM user_usage
          WHERE hour >= $1 AND hour < $2 GROUP BY user_id
       ), play AS (
         SELECT s.user_id, SUM(${PLAYED}) AS ms FROM game_sessions s JOIN games g ON g.exe = s.exe
          WHERE ${PLAYED_WHERE} GROUP BY s.user_id
       ), seen AS (
         SELECT DISTINCT ON (user_id) user_id, last_seen_at, user_agent FROM sessions ORDER BY user_id, last_seen_at DESC
       )
       SELECT u.*, COALESCE(usage_t.online, 0) AS online_ms, COALESCE(usage_t.voice, 0) AS voice_ms, COALESCE(play.ms, 0) AS game_ms,
              seen.last_seen_at, seen.user_agent
         FROM users u
         LEFT JOIN usage_t ON usage_t.user_id = u.id
         LEFT JOIN play ON play.user_id = u.id
         LEFT JOIN seen ON seen.user_id = u.id
        WHERE NOT u.is_bot AND u.deleted_at IS NULL AND (usage_t.user_id IS NOT NULL OR play.user_id IS NOT NULL)
        ORDER BY COALESCE(usage_t.online, 0) DESC, COALESCE(play.ms, 0) DESC
        LIMIT 10`,
      from,
      to,
      now,
    ),
    q.all<{ name: string; icon_id: string | null; color: string | null; ms: string; players: number }>(
      `SELECT MIN(g.name) AS name,
              (ARRAY_AGG(g.icon_id) FILTER (WHERE g.icon_id IS NOT NULL))[1] AS icon_id,
              (ARRAY_AGG(g.color) FILTER (WHERE g.color IS NOT NULL))[1] AS color,
              SUM(${PLAYED}) AS ms, COUNT(DISTINCT s.user_id)::int AS players
         FROM game_sessions s JOIN games g ON g.exe = s.exe JOIN users u ON u.id = s.user_id
        WHERE ${PLAYED_WHERE} AND NOT u.is_bot
        GROUP BY COALESCE(g.external_id, g.exe)
        ORDER BY 4 DESC
        LIMIT 8`,
      from,
      to,
      now,
    ),
  ]);

  // Mapa de horários: [dia da semana 0 = domingo][hora], média de gente online (null = sem amostra).
  const heatGrid: (number | null)[][] = Array.from({ length: 7 }, () => Array<number | null>(24).fill(null));
  for (const h of heat) heatGrid[h.dow][h.hour] = Math.round(h.v * 10) / 10;

  res.json({
    from,
    to,
    bucket,
    heatFrom,
    since: { usage: since?.usage ? num(since.usage) : null, online: since?.online ? num(since.online) : null },
    accounts: accounts?.n ?? 0,
    newAccounts: newAccounts?.n ?? 0,
    current: cur,
    previous: prev,
    timeline: timeline.map((r) => ({ at: num(r.at), online: Math.round(r.online * 10) / 10, inVoice: Math.round(r.in_voice * 10) / 10 })),
    heat: heatGrid,
    servers: servers.map((s) => {
      const personMs = num(s.online_sum) * rt.STATS_EVERY_MS;
      return {
        id: s.id,
        name: s.name,
        iconUrl: mediaUrl(s.icon_id),
        members: s.members,
        personMs,
        avgOnline: Math.round((personMs / (to - from)) * 10) / 10,
        peak: s.peak,
        voiceMs: num(s.voice_sum) * rt.STATS_EVERY_MS,
      };
    }),
    users: people.map((u) => ({
      user: toPublicUser(u),
      usageMs: num(u.online_ms),
      voiceMs: num(u.voice_ms),
      gamesMs: num(u.game_ms),
      platform: platformOf(u.user_agent),
      online: rt.isOnline(u.id),
      lastSeen: u.last_seen_at ? num(u.last_seen_at) : null,
    })),
    games: games.map((g) => ({ name: g.name, icon: mediaUrl(g.icon_id), color: g.color, ms: num(g.ms), players: g.players })),
  });
});

// Modo de voz (LiveKit ou P2P, para quem ainda está no app antigo).
const voiceModeView = () => ({ mode: voiceMode(), choice: voiceModeChoice(), livekitAvailable: livekitEnabled() });

adminStatsRouter.get('/admin/voice-mode', (req, res) => {
  if (!isSuperadmin(currentUserId(req))) throw new HttpError(403, 'Só para a administração do Concord.');
  res.json(voiceModeView());
});

adminStatsRouter.put('/admin/voice-mode', async (req, res) => {
  if (!isSuperadmin(currentUserId(req))) throw new HttpError(403, 'Só para a administração do Concord.');
  const { mode } = parse(z.object({ mode: z.enum(['livekit', 'p2p']) }), req.body);
  if (mode === 'livekit' && !livekitEnabled()) throw new HttpError(400, 'O LiveKit não está configurado neste servidor.');
  const before = voiceMode();
  await saveVoiceMode(mode);
  if (voiceMode() !== before) rt.resetVoiceCalls();
  res.json(voiceModeView());
});
