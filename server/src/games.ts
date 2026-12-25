/**
 * Jogos detectados pelo app desktop. Cada executável novo entra como "pendente"; só depois que um
 * admin aprova (e dá o nome certo) ele aparece para os outros como "Jogando <nome>". Rejeitado
 * nunca aparece (ex.: programa que não é jogo).
 */
import { newId, q, tx } from './db.js';
import { deleteMedia, detectImage, storeImage } from './media.js';
import { mediaUrl } from './repo.js';
import { hasPanel } from './superadmin.js';
import { queueLookup, type Candidate } from './gameLookup.js';

export type GameStatus = 'pending' | 'approved' | 'rejected';

export interface GameRow {
  exe: string;
  name: string;
  status: GameStatus;
  first_seen: string;
  last_seen: string;
  seen_count: number;
  last_title: string | null;
  first_user_id: string | null;
  icon_id: string | null;
  icon_custom: boolean;
  color: string | null;
  external_id: string | null;
  name_custom: boolean;
  suggestions: Candidate[] | null;
  looked_up_at: string | null;
  match_score: number | null;
}

export interface Game {
  exe: string;
  name: string;
  status: GameStatus;
  firstSeen: number;
  lastSeen: number;
  seenCount: number;
  lastTitle: string | null;
  firstUserId: string | null;
  iconUrl: string | null;
  iconCustom: boolean;
  color: string | null;
  externalId: string | null;
  nameCustom: boolean;
  suggestions: Candidate[];
  lookedUpAt: number | null;
}

const toGame = (r: GameRow): Game => ({
  exe: r.exe,
  name: r.name,
  status: r.status,
  firstSeen: Number(r.first_seen),
  lastSeen: Number(r.last_seen),
  seenCount: r.seen_count,
  lastTitle: r.last_title,
  firstUserId: r.first_user_id,
  iconUrl: mediaUrl(r.icon_id),
  iconCustom: r.icon_custom,
  color: r.color,
  externalId: r.external_id,
  nameCustom: r.name_custom,
  suggestions: r.suggestions ?? [],
  lookedUpAt: r.looked_up_at ? Number(r.looked_up_at) : null,
});

/** exe → nome e situação (para não ir ao banco a cada troca de jogo). */
type Cached = { name: string; status: GameStatus; icon: string | null; color: string | null };
const cache = new Map<string, Cached>();
export const rememberRow = (r: GameRow) => remember(r);
const remember = (r: GameRow) => cache.set(r.exe, { name: r.name, status: r.status, icon: mediaUrl(r.icon_id), color: r.color });

/** "#a1b2c3" válido (minúsculo) ou null. */
export function cleanColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : null;
}

/** Relê um jogo do banco para o cache (depois de mudar direto por SQL). */
export async function reloadGame(exe: string) {
  const r = await q.one<GameRow>('SELECT * FROM games WHERE exe = $1', exe);
  if (r) remember(r);
}

export async function loadGames() {
  for (const r of await q.all<GameRow>('SELECT * FROM games')) remember(r);
}

/** O que os outros veem: nome e imagem, só se o jogo foi aprovado. */
export function approvedGame(exe: string): { name: string; icon: string | null; color: string | null } | null {
  const g = cache.get(exe);
  return g?.status === 'approved' ? { name: g.name, icon: g.icon, color: g.color } : null;
}

/** PNG do ícone vindo do app (base64, sem o prefixo data:). Pequeno, senão é descartado. */
export function iconFromApp(value: unknown): Buffer | null {
  if (typeof value !== 'string') return null;
  const b64 = value.replace(/^data:image\/png;base64,/, '');
  if (b64.length > 200_000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return null;
  const buf = Buffer.from(b64, 'base64');
  return detectImage(buf) === 'image/png' ? buf : null;
}

/** "cs2.exe" → "cs2" (nome inicial até o admin trocar). */
function guessName(exe: string, title: string | null): string {
  const t = title?.trim();
  if (t && t.length <= 64) return t;
  return exe.replace(/\.exe$/i, '');
}

/** O app de alguém mostrou este jogo: registra (pendente, se for novo). */
export async function seenGame(exe: string, title: string | null, userId: string, icon: Buffer | null = null, color: string | null = null) {
  const now = Date.now();
  const row = await q.one<GameRow>(
    `INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count, last_title, first_user_id)
     VALUES ($1, $2, 'pending', $3, $3, 1, $4, $5)
     ON CONFLICT (exe) DO UPDATE SET last_seen = $3, seen_count = games.seen_count + 1,
       last_title = COALESCE($4, games.last_title)
     RETURNING *`,
    exe,
    guessName(exe, title),
    now,
    title,
    userId,
  );
  if (!row) return;
  remember(row);
  // Novo (ou nunca reconhecido): busca nome, capa e cor na Steam/IGDB em segundo plano.
  if (!row.looked_up_at) queueLookup(exe);
  // Primeira vez com o ícone do executável: guarda (a imagem enviada pelo admin nunca é trocada).
  if (icon && !row.icon_id) await setIcon(exe, icon, userId, false, color);
  // Já tem imagem mas ficou sem cor (cadastro manual ou ícone antigo): usa a cor calculada pelo app.
  else if (color && !row.color && !row.icon_custom) {
    const updated = await q.one<GameRow>('UPDATE games SET color = $2 WHERE exe = $1 AND color IS NULL RETURNING *', exe, color);
    if (updated) remember(updated);
  }
}

/** Troca a imagem do jogo (do app ou enviada pelo admin). */
export async function setIcon(exe: string, image: unknown, ownerId: string, custom: boolean, color: string | null = null): Promise<Game | null> {
  const row = await tx(async (t) => {
    const old = await t.one<GameRow>('SELECT * FROM games WHERE exe = $1 FOR UPDATE', exe);
    if (!old) return null;
    if (!custom && old.icon_id) return old;
    const mediaId = await storeImage(t, image, ownerId);
    // A cor acompanha a imagem nova (sem cor calculada, fica a que já tinha).
    const updated = await t.one<GameRow>(
      'UPDATE games SET icon_id = $2, icon_custom = $3, color = COALESCE($4, color) WHERE exe = $1 RETURNING *',
      exe,
      mediaId,
      custom,
      color,
    );
    await deleteMedia(t, old.icon_id);
    return updated ?? null;
  });
  if (!row) return null;
  remember(row);
  return toGame(row);
}

/** Tira a imagem (a do executável volta na próxima vez que alguém jogar). */
export async function clearIcon(exe: string): Promise<Game | null> {
  const row = await tx(async (t) => {
    const old = await t.one<GameRow>('SELECT * FROM games WHERE exe = $1 FOR UPDATE', exe);
    if (!old) return null;
    const updated = await t.one<GameRow>('UPDATE games SET icon_id = NULL, icon_custom = FALSE WHERE exe = $1 RETURNING *', exe);
    await deleteMedia(t, old.icon_id);
    return updated ?? null;
  });
  if (!row) return null;
  remember(row);
  return toGame(row);
}

export async function listGames(): Promise<Game[]> {
  // Os milhares importados (source = 'discord') só entram na lista depois que alguém jogou.
  return (await q.all<GameRow>('SELECT * FROM games WHERE source IS NULL OR seen_count > 0 ORDER BY (status = $1) DESC, last_seen DESC', 'pending')).map(toGame);
}

export async function updateGame(exe: string, change: { name?: string; status?: GameStatus; color?: string | null }): Promise<Game | null> {
  const row = await q.one<GameRow>(
    `UPDATE games SET name_custom = name_custom OR ($2::text IS NOT NULL AND $2 <> name),
       name = COALESCE($2, name), status = COALESCE($3, status),
       color = CASE WHEN $4 THEN $5 ELSE color END
     WHERE exe = $1 RETURNING *`,
    exe,
    change.name ?? null,
    change.status ?? null,
    change.color !== undefined,
    change.color ?? null,
  );
  if (!row) return null;
  remember(row);
  return toGame(row);
}

export async function deleteGame(exe: string): Promise<boolean> {
  cache.delete(exe);
  return (await q.run('DELETE FROM games WHERE exe = $1', exe)) > 0;
}

/** Painel de admin: superadmins e as contas de PANEL_USERNAMES (superadmin.ts). */
export async function isAdmin(userId: string): Promise<boolean> {
  return hasPanel(userId);
}

/** Executável válido: só o nome do arquivo (sem pasta), em minúsculas. */
export function cleanExe(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const exe = value.trim().toLowerCase();
  return /^[a-z0-9 ._()+\-[\]]{1,80}\.exe$/.test(exe) ? exe : null;
}

// --- Histórico (sessões de jogo) -----------------------------------------------

/** Começou a jogar: abre uma sessão e devolve o id. */
export async function openSession(userId: string, exe: string, at: number): Promise<string> {
  const id = newId();
  await q.run('INSERT INTO game_sessions (id, user_id, exe, started_at) VALUES ($1, $2, $3, $4)', id, userId, exe, at);
  return id;
}

export async function closeSession(id: string, at = Date.now()) {
  await q.run('UPDATE game_sessions SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL', id, at);
}

/** Servidor reiniciou: sessões que ficaram abertas terminam agora (o app reabre ao reconectar). */
export async function closeStaleSessions() {
  await q.run('UPDATE game_sessions SET ended_at = $1 WHERE ended_at IS NULL', Date.now());
}

export interface GameHistoryItem {
  exe: string;
  name: string;
  icon: string | null;
  color: string | null;
  totalMs: number;
  sessions: number;
  lastPlayed: number;
  playingNow: boolean;
  /** Posição da pessoa entre todos que jogaram este jogo (por tempo total) e quantos jogaram. */
  rank: number;
  players: number;
}

/** Jogos aprovados que a pessoa jogou, do mais recente para o mais antigo. */
export async function gameHistory(userId: string, limit = 20): Promise<GameHistoryItem[]> {
  const now = Date.now();
  const rows = await q.all<{
    exe: string;
    name: string;
    icon_id: string | null;
    color: string | null;
    total: string;
    sessions: string;
    last_played: string;
    open: boolean;
    rank: string;
    players: string;
  }>(
    `WITH totals AS (
       SELECT user_id, exe, SUM(COALESCE(ended_at, $2) - started_at) AS t
         FROM game_sessions GROUP BY user_id, exe
     ), ranked AS (
       SELECT user_id, exe, RANK() OVER (PARTITION BY exe ORDER BY t DESC) AS rank,
              COUNT(*) OVER (PARTITION BY exe) AS players
         FROM totals
     )
     SELECT g.exe, g.name, g.icon_id, g.color,
            SUM(COALESCE(s.ended_at, $2) - s.started_at) AS total,
            COUNT(*) AS sessions,
            MAX(COALESCE(s.ended_at, $2)) AS last_played,
            BOOL_OR(s.ended_at IS NULL) AS open,
            MIN(r.rank) AS rank, MIN(r.players) AS players
       FROM game_sessions s JOIN games g ON g.exe = s.exe
       JOIN ranked r ON r.exe = s.exe AND r.user_id = s.user_id
      WHERE s.user_id = $1 AND g.status = 'approved'
      GROUP BY g.exe, g.name, g.icon_id, g.color
      ORDER BY last_played DESC
      LIMIT $3`,
    userId,
    now,
    limit,
  );
  return rows.map((r) => ({
    exe: r.exe,
    name: r.name,
    icon: mediaUrl(r.icon_id),
    color: r.color,
    totalMs: Number(r.total),
    sessions: Number(r.sessions),
    lastPlayed: Number(r.last_played),
    playingNow: r.open,
    rank: Number(r.rank),
    players: Number(r.players),
  }));
}
