/**
 * Início › Meus games e "Chamar pra jogar": dados e chamadas ao servidor.
 * A lista junta os jogos detectados pelo app, os da Steam e os postos à mão (server/src/myGames.ts).
 */
import { create } from 'zustand';
import { api } from './api';
import type { Message } from './types';

export type GameSource = 'app' | 'steam' | 'manual';

export interface MyGame {
  /** 'steam:730', 'igdb:1942' ou 'exe:cs2.exe' */
  key: string;
  name: string;
  icon: string | null;
  color: string | null;
  appid: number | null;
  sources: GameSource[];
  totalMs: number;
  lastPlayed: number | null;
  playingNow: boolean;
  addedAt: number | null;
  /** amigos que também jogam (ids) e os que estão jogando agora */
  friends: string[];
  friendsNow: string[];
}

/** O que o convite precisa saber do jogo. */
export type InviteGame = Pick<MyGame, 'key' | 'name' | 'icon' | 'color' | 'appid'>;

export interface CatalogGame {
  key: string;
  name: string;
  icon: string | null;
  color: string | null;
}

export interface GamePlayer {
  userId: string;
  totalMs: number;
  lastPlayed: number | null;
  playingNow: boolean;
}

export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'canceled';

/** Conteúdo (JSON) da mensagem 'game_invite'. */
export interface GameInvite {
  game: { key: string; name: string; icon: string | null; color: string | null; appid: number | null };
  at: number | null;
  place: { serverId: string; serverName: string; serverIcon: string | null; channelId: string | null; channelName: string | null } | null;
  status: InviteStatus;
  answeredAt: number | null;
}

export const useMyGames = create<{ games: MyGame[] | null; loading: boolean; error: string | null }>(() => ({
  games: null,
  loading: false,
  error: null,
}));

export async function loadMyGames() {
  useMyGames.setState({ loading: true, error: null });
  try {
    const { games } = await api<{ games: MyGame[] }>('/me/games');
    useMyGames.setState({ games, loading: false });
  } catch (err) {
    useMyGames.setState({ loading: false, error: err instanceof Error ? err.message : 'Não foi possível carregar seus jogos.' });
  }
}

export const searchCatalog = (text: string) => api<CatalogGame[]>(`/games/catalog?q=${encodeURIComponent(text)}`);

export async function addMyGame(key: string) {
  await api('/me/games', { method: 'POST', body: { key } });
  await loadMyGames();
}

export async function removeMyGame(key: string) {
  // Some na hora; se o servidor recusar, a lista volta ao recarregar.
  useMyGames.setState((s) => ({ games: s.games?.filter((g) => g.key !== key) ?? null }));
  try {
    await api(`/me/games?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
  } catch (err) {
    await loadMyGames();
    throw err;
  }
}

export const loadPlayers = (key: string) =>
  api<{ players: GamePlayer[] }>(`/me/games/players?key=${encodeURIComponent(key)}`).then((r) => r.players);

export interface InviteRequest {
  key: string;
  userIds: string[];
  at: number | null;
  serverId: string | null;
  channelId: string | null;
}

export const sendGameInvite = (body: InviteRequest) =>
  api<{ sent: { userId: string; channelId: string; messageId: number }[]; failed: { userId: string; error: string }[] }>('/me/game-invites', {
    method: 'POST',
    body,
  });

export const answerGameInvite = (messageId: number, answer: Exclude<InviteStatus, 'pending'>) =>
  api<Message>(`/messages/${messageId}/game-invite`, { method: 'POST', body: { answer } });

export function readInvite(message: Pick<Message, 'content'>): GameInvite | null {
  try {
    const d = JSON.parse(message.content) as GameInvite;
    return d?.game?.name ? d : null;
  } catch {
    return null;
  }
}

/** Capa larga da loja da Steam (a mesma de Steam.tsx). */
export const steamHeader = (appid: number) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`;

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "20h", "20h30" */
export function hourText(d: Date): string {
  const m = d.getMinutes();
  return `${d.getHours()}h${m ? String(m).padStart(2, '0') : ''}`;
}

/** "hoje às 20h", "amanhã às 21h30", "sábado às 15h", "12/12 às 20h". */
export function whenText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  const hour = `às ${hourText(d)}`;
  if (diff === 0) return `hoje ${hour}`;
  if (diff === 1) return `amanhã ${hour}`;
  if (diff === -1) return `ontem ${hour}`;
  if (diff > 1 && diff < 7) return `${WEEKDAYS[d.getDay()]} ${hour}`;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hour}`;
}

/** "Vamos jogar Valorant hoje às 20h no servidor Game Space, em 🔊 Geral" */
export function inviteSentence(game: string, at: number | null, place: { serverName: string; channelName: string | null } | null): string {
  let s = `Vamos jogar ${game}`;
  s += at ? ` ${whenText(at)}` : ' agora';
  if (place) s += ` no servidor ${place.serverName}${place.channelName ? `, no canal ${place.channelName}` : ''}`;
  return `${s}?`;
}
