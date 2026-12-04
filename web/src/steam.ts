/**
 * Conquistas da Steam no perfil. Conectar usa o mesmo caminho do Google/GitHub (actions.ts, startOAuth
 * com 'steam'); aqui ficam a conexão da própria pessoa (Configurações › Conexões) e as buscas da tela
 * "Ver tudo".
 */
import { create } from 'zustand';
import { api } from './api';
import { forgetProfile, startOAuth } from './actions';
import { useApp } from './state';
import type { SteamAchievement, SteamDetails, SteamSummary } from './types';

export const useSteam = create<{
  /** a Steam está ativada no servidor (tem STEAM_API_KEY); null = ainda não perguntou */
  enabled: boolean | null;
  /** minha conexão; null = não conectei */
  account: SteamSummary | null;
  /** app desktop: esperando o navegador devolver o login da Steam */
  waiting: boolean;
}>(() => ({ enabled: null, account: null, waiting: false }));

let polling: number | undefined;

/** Carrega a minha conexão. Com untilSynced, repete até a primeira sincronização terminar. */
export async function loadSteam(opts: { untilSynced?: boolean } = {}) {
  const res = await api<{ enabled: boolean; account: SteamSummary | null }>('/me/steam');
  useSteam.setState({ enabled: res.enabled, account: res.account });
  const me = useApp.getState().me?.id;
  if (me) forgetProfile(me);
  window.clearTimeout(polling);
  const busy = res.account && (res.account.syncing || res.account.status === 'pending');
  if (busy && (opts.untilSynced || res.account?.status === 'pending')) {
    polling = window.setTimeout(() => void loadSteam(opts).catch(() => {}), 2500);
  }
}

export const connectSteam = () => startOAuth('steam', 'link');

export async function saveSteamSettings(patch: { showProfile?: boolean; showBadge?: boolean }) {
  // Muda na hora; se o servidor recusar, volta.
  const before = useSteam.getState().account;
  if (before) useSteam.setState({ account: { ...before, ...patch } });
  try {
    const res = await api<{ account: SteamSummary }>('/me/steam', { method: 'PATCH', body: patch });
    useSteam.setState({ account: res.account });
    const me = useApp.getState().me?.id;
    if (me) forgetProfile(me);
  } catch (err) {
    useSteam.setState({ account: before });
    throw err;
  }
}

export async function syncSteamNow() {
  const acc = useSteam.getState().account;
  if (acc) useSteam.setState({ account: { ...acc, syncing: true } });
  try {
    const res = await api<{ account: SteamSummary }>('/me/steam/sync', { method: 'POST' });
    useSteam.setState({ account: res.account });
  } finally {
    const now = useSteam.getState().account;
    if (now?.syncing) useSteam.setState({ account: { ...now, syncing: false } });
  }
  const me = useApp.getState().me?.id;
  if (me) forgetProfile(me);
}

export async function disconnectSteam() {
  await api('/me/steam', { method: 'DELETE' });
  useSteam.setState({ account: null });
  const me = useApp.getState().me?.id;
  if (me) forgetProfile(me);
}

export const loadSteamDetails = (userId: string) => api<SteamDetails>(`/users/${userId}/steam`);

export const loadSteamGame = (userId: string, appid: number) =>
  api<{ appid: number; achievements: SteamAchievement[] }>(`/users/${userId}/steam/games/${appid}`);

/** Capa do jogo na loja da Steam (460×215). */
export const steamCover = (appid: number) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`;
/** Capa pela rota do servidor (acha a capa certa até dos jogos mais novos); boa para miniaturas. */
export const steamCapsule = (appid: number) => `/api/steam/cover/${appid}`;

export const isPlatinum = (g: { achieved: number; total: number }) => g.total > 0 && g.achieved >= g.total;

export const percentOf = (g: { achieved: number; total: number }) => (g.total ? Math.floor((g.achieved / g.total) * 100) : 0);

/** "12 nov." ou "12 de nov. de 2026" (longo). */
export function steamDate(at: number, long = false) {
  return new Date(at).toLocaleDateString('pt-BR', long ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
}

/** "há 5 min", "há 2 dias". */
export function steamAgo(at: number) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'agora mesmo';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  if (d < 30) return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
  if (d < 365) return `há ${Math.floor(d / 30)} ${Math.floor(d / 30) === 1 ? 'mês' : 'meses'}`;
  return `há ${Math.floor(d / 365)} ${Math.floor(d / 365) === 1 ? 'ano' : 'anos'}`;
}

export const formatCount = (n: number) => n.toLocaleString('pt-BR');
