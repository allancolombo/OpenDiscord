/**
 * Jogo favorito e música do perfil (Turbo).
 *
 * Jogo favorito: um jogo da Steam conectada ou um dos que o app desktop viu a pessoa jogar. Guarda só
 * a escolha (appid ou exe, em users.favorite_game); nome, capa e tempo jogado saem na hora de mostrar,
 * e o favorito some sozinho se a Steam for desconectada ou o jogo deixar de estar aprovado.
 *
 * Música do perfil: link do YouTube, do YouTube Music ou de uma música do Spotify (users.profile_music).
 * Toca sempre pelo player embutido do YouTube no app de quem abre o perfil, como o Groove no modo app:
 * ao salvar, o link do Spotify vira a mesma música no YouTube (título e artista da página da música e
 * uma busca pelo yt-dlp, que a imagem do servidor já traz para o Groove). Sem o Turbo a música fica
 * guardada e não aparece; volta com ele.
 */
import { spawn } from 'node:child_process';
import { z } from 'zod';
import { q } from './db.js';
import { favoriteKind, type FavoriteKind } from './favoriteGameKind.js';
import { approvedGame, cleanExe, gameHistory } from './games.js';
import { HttpError } from './http.js';
import {
  clampStart,
  cleanArtist,
  MAX_MUSIC_S,
  parseMusicLink,
  rankCandidates,
  spotifyMeta,
  type YoutubeCandidate,
  youtubeUrl,
} from './profileMusicLinks.js';
import { steamAccount } from './steam.js';
import { canUseTier } from './turbo.js';

// --- Jogo favorito ---------------------------------------------------------------------------

export const favoriteChoiceSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('steam'), appid: z.number().int().positive().max(2 ** 31) }),
  z.object({
    source: z.literal('app'),
    exe: z
      .string()
      .max(120)
      .transform((v) => cleanExe(v) ?? '')
      .refine((v) => v !== '', 'Jogo inválido'),
  }),
]);
export type FavoriteChoice = z.output<typeof favoriteChoiceSchema>;

export interface FavoriteGameView {
  source: 'steam' | 'app';
  id: string;
  name: string;
  imageUrl: string | null;
  color: string | null;
  playtimeMs: number | null;
  /** jogo com integração do Concord: o cartão usa o visual do Concord para ele */
  kind: FavoriteKind | null;
  /** vitórias e derrotas contadas pelo app (as das insígnias Triunfo e Resiliência); null sem partidas */
  record: { wins: number; losses: number } | null;
}

/** Vitórias e derrotas da pessoa num jogo com integração (tabela game_results). */
async function recordOf(userId: string, kind: FavoriteKind | null): Promise<FavoriteGameView['record']> {
  if (!kind) return null;
  const rows = await q.all<{ won: boolean; n: string }>('SELECT won, COUNT(*) AS n FROM game_results WHERE user_id = $1 AND game = $2 GROUP BY won', userId, kind);
  const wins = Number(rows.find((r) => r.won)?.n ?? 0);
  const losses = Number(rows.find((r) => !r.won)?.n ?? 0);
  return wins + losses > 0 ? { wins, losses } : null;
}

/** O favorito como aparece no perfil. null: nenhum, ou o jogo não está mais disponível. */
export async function favoriteGameView(userId: string, raw: unknown, self: boolean): Promise<FavoriteGameView | null> {
  const parsed = favoriteChoiceSchema.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  if (c.source === 'steam') {
    const row = await q.one<{ name: string; playtime_min: number; show_profile: boolean }>(
      `SELECT g.name, g.playtime_min, a.show_profile
         FROM steam_games g JOIN steam_accounts a ON a.user_id = g.user_id
        WHERE g.user_id = $1 AND g.appid = $2`,
      userId,
      c.appid,
    );
    if (!row) return null;
    const kind = favoriteKind('steam', String(c.appid), row.name);
    return {
      source: 'steam',
      id: String(c.appid),
      name: row.name,
      imageUrl: `/api/steam/cover/${c.appid}`,
      color: null,
      // Quem escondeu o perfil da Steam continua mostrando o favorito, mas não o tempo jogado nela.
      playtimeMs: self || row.show_profile ? row.playtime_min * 60_000 : null,
      kind,
      record: await recordOf(userId, kind),
    };
  }
  const game = approvedGame(c.exe);
  if (!game) return null;
  const row = await q.one<{ total: number | null }>(
    'SELECT SUM(COALESCE(ended_at, $3) - started_at)::BIGINT AS total FROM game_sessions WHERE user_id = $1 AND exe = $2',
    userId,
    c.exe,
    Date.now(),
  );
  if (!row?.total) return null;
  const kind = favoriteKind('app', c.exe, game.name);
  return {
    source: 'app',
    id: c.exe,
    name: game.name,
    imageUrl: game.icon,
    color: game.color,
    playtimeMs: Number(row.total),
    kind,
    record: await recordOf(userId, kind),
  };
}

/** O que dá para escolher: os jogos da Steam com tempo jogado e os que o app viu a pessoa jogar. */
export async function favoriteGameOptions(userId: string) {
  const acc = await steamAccount(userId);
  const [steam, recent] = await Promise.all([
    acc
      ? q.all<{ appid: number; name: string; playtime_min: number; last_played: number | null }>(
          `SELECT appid, name, playtime_min, last_played FROM steam_games
            WHERE user_id = $1 AND playtime_min > 0
            ORDER BY last_played DESC NULLS LAST, playtime_min DESC LIMIT 3000`,
          userId,
        )
      : Promise.resolve([]),
    gameHistory(userId, 30),
  ]);
  return {
    steamLinked: !!acc,
    steam: steam.map((g) => ({ appid: g.appid, name: g.name, playtimeMin: g.playtime_min, lastPlayed: g.last_played === null ? null : Number(g.last_played) })),
    recent: recent.map((g) => ({ exe: g.exe, name: g.name, icon: g.icon, color: g.color, totalMs: g.totalMs, lastPlayed: g.lastPlayed, playingNow: g.playingNow })),
  };
}

/** Escolhe o favorito: só um jogo que está na biblioteca da Steam conectada ou que o app viu a pessoa jogar. */
export async function setFavoriteGame(userId: string, choice: FavoriteChoice): Promise<FavoriteGameView> {
  const view = await favoriteGameView(userId, choice, true);
  if (!view) {
    throw new HttpError(
      400,
      choice.source === 'steam' ? 'Esse jogo não está na sua biblioteca da Steam conectada.' : 'Esse jogo não está entre os que você jogou com o app.',
    );
  }
  await q.run('UPDATE users SET favorite_game = $2 WHERE id = $1', userId, JSON.stringify(choice));
  return view;
}

export async function clearFavoriteGame(userId: string) {
  await q.run('UPDATE users SET favorite_game = NULL WHERE id = $1', userId);
}

// --- Música do perfil ------------------------------------------------------------------------

const musicSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string().max(300),
  artist: z.string().max(200).nullable(),
  source: z.enum(['youtube', 'spotify']),
  url: z.string().max(500),
  start: z.number().int().min(0).max(MAX_MUSIC_S),
  duration: z.number().int().positive().max(MAX_MUSIC_S).nullable(),
});
export type ProfileMusic = z.output<typeof musicSchema>;

/** O que está no banco, validado (null se não tem ou se está estragado). */
export function musicOf(raw: unknown): ProfileMusic | null {
  const parsed = musicSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** A música como os outros veem: só com o Turbo. */
export const visibleMusic = (raw: unknown, userId: string) => (canUseTier('turbo', userId) ? musicOf(raw) : null);

/** Tem música guardada que não aparece por falta do Turbo (só para a dona). */
export const musicHidden = (raw: unknown, userId: string) => !!musicOf(raw) && !canUseTier('turbo', userId);

/** oEmbed do YouTube: diz se o vídeo existe e pode tocar no player embutido, com título e canal. */
async function youtubeOembed(videoId: string): Promise<{ status: number; title?: string; author?: string }> {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(youtubeUrl(videoId))}`;
  try {
    const res = await fetch(url, { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' }, signal: AbortSignal.timeout(10_000) });
    if (res.status !== 200) return { status: res.status };
    const data = (await res.json()) as { title?: unknown; author_name?: unknown };
    return {
      status: 200,
      title: typeof data.title === 'string' ? data.title : undefined,
      author: typeof data.author_name === 'string' ? data.author_name : undefined,
    };
  } catch {
    return { status: 0 };
  }
}

/** Busca no YouTube pelo yt-dlp (só a lista, sem abrir os vídeos). Argumentos numa lista, nunca por shell. */
function youtubeSearch(query: string, n = 6): Promise<YoutubeCandidate[]> {
  const args = ['--no-warnings', '--no-progress', '--ignore-config', '--socket-timeout', '15'];
  // As mesmas opções do yt-dlp do Groove (cookies, proxy, runtime de JavaScript).
  const js = process.env.GROOVE_YTDLP_JS ?? 'node';
  if (js !== 'none') args.push('--js-runtimes', js);
  if (process.env.GROOVE_YTDLP_COOKIES) args.push('--cookies', process.env.GROOVE_YTDLP_COOKIES);
  args.push(...(process.env.GROOVE_YTDLP_ARGS?.split(/\s+/).filter(Boolean) ?? []));
  args.push('--flat-playlist', '-J', '--', `ytsearch${n}:${query}`);
  return new Promise((resolve, reject) => {
    const proc = spawn(process.env.YTDLP_PATH || 'yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), 30_000);
    proc.stdout.on('data', (d: Buffer) => out.push(d));
    proc.stderr.on('data', (d: Buffer) => {
      if (err.length < 4000) err += d.toString();
    });
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      try {
        if (code !== 0) throw new Error(err.trim().split('\n').slice(-2).join(' | ') || `saiu com ${code}`);
        const data = JSON.parse(Buffer.concat(out).toString()) as {
          entries?: { id?: string; title?: string; duration?: number | null; channel?: string | null; uploader?: string | null; live_status?: string | null }[];
        };
        resolve(
          (data.entries ?? []).flatMap((e) =>
            e.id
              ? [{
                  videoId: e.id,
                  title: e.title ?? e.id,
                  duration: typeof e.duration === 'number' ? Math.round(e.duration) : null,
                  channel: e.channel ?? e.uploader ?? null,
                  live: e.live_status === 'is_live' || e.live_status === 'is_upcoming',
                }]
              : [],
          ),
        );
      } catch (e) {
        reject(e);
      }
    });
  });
}

/** Buscas no yt-dlp ao mesmo tempo, no servidor inteiro (cada uma é um programa rodando). */
let searching = 0;
const MAX_SEARCHES = 2;

/** Link do Spotify → a mesma música no YouTube, que toque no player embutido. */
async function fromSpotify(url: string): Promise<{ videoId: string; title: string; artist: string | null; duration: number | null }> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Concord)', 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8' },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const meta = res?.ok ? spotifyMeta(await res.text()) : null;
  if (!meta) throw new HttpError(400, 'Não consegui ler essa música do Spotify. Confira o link.');
  if (searching >= MAX_SEARCHES) throw new HttpError(429, 'Muita gente procurando música agora. Tente de novo em alguns segundos.');
  searching++;
  let found: YoutubeCandidate[];
  try {
    found = await youtubeSearch(meta.artist ? `${meta.artist} - ${meta.title}` : meta.title);
  } catch (e) {
    console.error(`[perfil] busca da música do Spotify no YouTube falhou: ${(e as Error).message}`);
    throw new HttpError(502, 'Não consegui achar essa música no YouTube agora. Tente de novo, ou cole o link do YouTube.');
  } finally {
    searching--;
  }
  for (const c of rankCandidates(found, meta.duration).slice(0, 4)) {
    const check = await youtubeOembed(c.videoId);
    if (check.status === 200 || check.status === 0) {
      return { videoId: c.videoId, title: meta.title, artist: meta.artist, duration: c.duration ?? meta.duration };
    }
  }
  throw new HttpError(400, 'Achei essa música no YouTube, mas nenhuma versão toca fora dele. Tente outro link.');
}

/** Última vez que cada pessoa salvou uma música (evita rodar buscas sem parar). */
const lastSave = new Map<string, number>();
const SAVE_GAP_MS = 4_000;

/** Salva a música do perfil a partir do link (Turbo). */
export async function setProfileMusic(userId: string, input: string, start?: number): Promise<ProfileMusic> {
  if (!canUseTier('turbo', userId)) throw new HttpError(403, 'A música do perfil é exclusiva do Turbo.');
  const link = parseMusicLink(input);
  if (link.kind === 'invalid') throw new HttpError(400, link.reason);
  const now = Date.now();
  if (now - (lastSave.get(userId) ?? 0) < SAVE_GAP_MS) throw new HttpError(429, 'Espere uns segundos antes de trocar a música de novo.');
  lastSave.set(userId, now);
  if (lastSave.size > 5_000) lastSave.clear();

  let music: ProfileMusic;
  if (link.kind === 'youtube') {
    const check = await youtubeOembed(link.videoId);
    if (check.status === 401 || check.status === 403) throw new HttpError(400, 'Esse vídeo é privado ou o dono não deixa tocar fora do YouTube.');
    if (check.status === 0) throw new HttpError(502, 'Não consegui falar com o YouTube agora. Tente de novo.');
    if (check.status !== 200) throw new HttpError(400, 'Esse vídeo não está disponível.');
    music = {
      videoId: link.videoId,
      title: (check.title || link.videoId).slice(0, 300),
      artist: cleanArtist(check.author),
      source: 'youtube',
      url: link.url,
      start: clampStart(start ?? link.start, null),
      duration: null,
    };
  } else {
    const found = await fromSpotify(link.url);
    music = { ...found, source: 'spotify', url: link.url, start: clampStart(start ?? 0, found.duration) };
  }
  await q.run('UPDATE users SET profile_music = $2 WHERE id = $1', userId, JSON.stringify(music));
  return music;
}

/** Muda onde o trecho começa e/ou guarda a duração que o player contou (Turbo). */
export async function updateProfileMusic(userId: string, patch: { start?: number; duration?: number }): Promise<ProfileMusic> {
  if (!canUseTier('turbo', userId)) throw new HttpError(403, 'A música do perfil é exclusiva do Turbo.');
  const row = await q.one<{ profile_music: unknown }>('SELECT profile_music FROM users WHERE id = $1', userId);
  const cur = musicOf(row?.profile_music);
  if (!cur) throw new HttpError(404, 'Você ainda não escolheu a música do perfil.');
  const duration = patch.duration !== undefined ? Math.min(Math.max(1, Math.round(patch.duration)), MAX_MUSIC_S) : cur.duration;
  const next: ProfileMusic = { ...cur, duration, start: clampStart(patch.start ?? cur.start, duration) };
  await q.run('UPDATE users SET profile_music = $2 WHERE id = $1', userId, JSON.stringify(next));
  return next;
}

/** Tira a música (vale também sem o Turbo, para apagar a que ficou guardada). */
export async function clearProfileMusic(userId: string) {
  await q.run('UPDATE users SET profile_music = NULL WHERE id = $1', userId);
}
