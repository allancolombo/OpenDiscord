/**
 * Cartão de perfil sem pulos. Antes ele abria só com o que a lista já tinha e crescia quando o
 * perfil, os jogos e as imagens chegavam, cada um num momento. Agora:
 * - o perfil e os jogos começam a vir antes do clique (mouse em cima, toque, foco no nome/foto);
 * - as imagens do cartão (banner, foto do tema, GIFs de efeito e decoração, ícones) são baixadas e
 *   decodificadas junto, para aparecerem prontas;
 * - o cartão espera tudo isso, por pouco tempo (`WAIT_MS`), antes de aparecer. Se a rede demorar
 *   mais, ele abre mesmo assim e o que chegar depois entra suave (classe `pf-late`).
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { loadProfile, peekProfile } from './actions';
import { loadBadgeCatalog, useBadgeCatalog } from './badges';
import { customId, ensureFont, itemById, loadProfileItems } from './profileItems';
import { decorationArt } from './components/ProfileCard';
import { steamCapsule } from './steam';
import type { UserProfile } from './types';

/** Quanto o cartão espera, no máximo, para abrir já completo. */
export const WAIT_MS = 400;
/** Por quanto tempo o que foi buscado vale sem buscar de novo (o guardado aparece na hora mesmo vencido). */
const FRESH_MS = 60_000;

// ---------------------------------------------------------------------------
// Jogos recentes do perfil (antes um pedido sem cache a cada abertura)
// ---------------------------------------------------------------------------

export interface GameHistoryItem {
  exe: string;
  name: string;
  icon: string | null;
  color: string | null;
  totalMs: number;
  sessions: number;
  lastPlayed: number;
  playingNow: boolean;
  rank: number;
  players: number;
}

const gamesCache = new Map<string, { at: number; list: GameHistoryItem[] }>();
const gamesLoading = new Map<string, Promise<GameHistoryItem[]>>();

export const peekGames = (userId: string): GameHistoryItem[] | null => gamesCache.get(userId)?.list ?? null;

/** Jogos recentes de alguém (guardados por 1 min; `fresh` busca de novo, ex.: começou a jogar). */
export function loadGames(userId: string, fresh = false): Promise<GameHistoryItem[]> {
  const hit = gamesCache.get(userId);
  if (hit && !fresh && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.list);
  const busy = !fresh && gamesLoading.get(userId);
  if (busy) return busy;
  const job = api<GameHistoryItem[]>(`/users/${userId}/games`)
    .then((list) => {
      gamesCache.set(userId, { at: Date.now(), list });
      return list;
    })
    .catch(() => hit?.list ?? ([] as GameHistoryItem[]))
    .finally(() => {
      if (gamesLoading.get(userId) === job) gamesLoading.delete(userId);
    });
  gamesLoading.set(userId, job);
  return job;
}

// ---------------------------------------------------------------------------
// Imagens: baixadas e decodificadas antes de entrar na tela
// ---------------------------------------------------------------------------

const decoded = new Map<string, Promise<void>>();
/** Guarda as imagens decodificadas vivas, para o navegador não descartar o desenho (limitado). */
const keep: HTMLImageElement[] = [];
const KEEP_MAX = 240;

/** Baixa e decodifica a imagem; resolve quando ela já pode ser desenhada (ou falhou: não segura nada). */
export function preloadImage(url: string | null | undefined): Promise<void> {
  if (!url) return Promise.resolve();
  let job = decoded.get(url);
  if (!job) {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    keep.push(img);
    if (keep.length > KEEP_MAX) keep.splice(0, keep.length - KEEP_MAX);
    job = img.decode().catch(() => {
      decoded.delete(url); // tenta de novo na próxima vez
    });
    decoded.set(url, job);
  }
  return job;
}

/** Tudo o que o cartão mostra como imagem logo de cara (o que fica recolhido não segura a abertura). */
async function cardImages(p: UserProfile, games: GameHistoryItem[]): Promise<string[]> {
  const urls: (string | null | undefined)[] = [p.bannerUrl, p.themeImageUrl];
  if (p.style?.decoration) urls.push(decorationArt(p.style.decoration));
  // Decoração, efeito e fonte enviados pelo superadmin: precisa do catálogo para saber o endereço.
  const custom = [customId(p.style?.decoration), customId(p.style?.effect), customId(p.style?.nameFont)].filter(Boolean);
  if (custom.length) {
    await loadProfileItems();
    urls.push(itemById(customId(p.style?.decoration))?.url, itemById(customId(p.style?.effect))?.url);
    const font = customId(p.style?.nameFont);
    if (font) ensureFont(font);
  }
  // Insígnias criadas pelo superadmin com imagem.
  if (p.badges.some((b) => !b.hidden && b.id.startsWith('c_'))) {
    const catalog = await loadBadgeCatalog().catch(() => null);
    if (catalog) {
      useBadgeCatalog.setState(catalog, true);
      for (const b of p.badges) if (!b.hidden) urls.push(catalog.badges.find((d) => d.id === b.id)?.icon?.image);
    }
  }
  for (const u of p.mutualFriends.slice(0, 3)) urls.push(u.avatarUrl);
  // Miniaturas das linhas recolhidas "Coleção de jogos" e "Conquistas da Steam".
  for (const g of games.slice(0, 3)) urls.push(g.icon);
  const s = p.steam;
  if (s && s.status !== 'private') for (const g of [...s.recentPlatinums, ...s.nearPlatinum].slice(0, 3)) urls.push(steamCapsule(g.appid));
  return urls.filter((u): u is string => !!u);
}

// ---------------------------------------------------------------------------
// Pré-carregamento e prontidão do cartão
// ---------------------------------------------------------------------------

/** Quando o cartão de cada pessoa ficou pronto (dados e imagens) pela última vez. */
const readyAt = new Map<string, number>();
const preparing = new Map<string, Promise<void>>();

/**
 * O cartão já ficou pronto alguma vez e o perfil continua guardado (`forgetProfile` apaga, ex.:
 * depois de editar o próprio perfil): abre na hora com o guardado e atualiza por trás.
 */
export const isProfileReady = (userId: string) => readyAt.has(userId) && peekProfile(userId) !== null;

/** Busca perfil, jogos e imagens do cartão. Chamar à vontade: repete só depois de 1 min. */
export function prefetchProfile(userId: string): Promise<void> {
  const busy = preparing.get(userId);
  if (busy) return busy;
  const at = readyAt.get(userId);
  if (at && Date.now() - at < FRESH_MS && peekProfile(userId)) return Promise.resolve();
  const job = Promise.all([loadProfile(userId), loadGames(userId)])
    .then(async ([p, games]) => {
      await Promise.all((await cardImages(p, games)).map(preloadImage));
      readyAt.set(userId, Date.now());
    })
    .catch(() => undefined)
    .finally(() => preparing.delete(userId));
  preparing.set(userId, job);
  return job;
}

/** Espera o cartão ficar pronto, no máximo `ms`. */
export function profileReadyWithin(userId: string, ms = WAIT_MS): Promise<void> {
  if (isProfileReady(userId)) {
    void prefetchProfile(userId); // vencido: atualiza por trás
    return Promise.resolve();
  }
  return Promise.race([prefetchProfile(userId), new Promise<void>((r) => setTimeout(r, ms))]);
}

let opening: string | null = null;
/**
 * Abre o cartão de alguém já pronto: espera o perfil e as imagens (no máximo `WAIT_MS`) e só então
 * chama `open`. Cliques repetidos enquanto espera não abrem duas vezes.
 */
export function openProfileWhenReady(userId: string, open: () => void) {
  if (isProfileReady(userId)) {
    void prefetchProfile(userId);
    return open();
  }
  if (opening === userId) return;
  opening = userId;
  void profileReadyWithin(userId).then(() => {
    if (opening !== userId) return;
    opening = null;
    open();
  });
}

/**
 * Estado do cartão aberto: `ready` quando pode aparecer (pronto ou passou o limite) e `late` quando
 * apareceu antes de ficar pronto (o que chegar depois entra suave em vez de pular).
 */
export function useProfileReady(userId: string): { ready: boolean; late: boolean } {
  const [state, setState] = useState(() => ({ id: userId, ready: isProfileReady(userId), late: false }));
  useEffect(() => {
    let alive = true;
    if (isProfileReady(userId)) {
      setState((s) => (s.id === userId && s.ready && !s.late ? s : { id: userId, ready: true, late: false }));
      void prefetchProfile(userId);
      return;
    }
    setState({ id: userId, ready: false, late: false });
    const timer = setTimeout(() => alive && setState((s) => (s.ready ? s : { id: userId, ready: true, late: true })), WAIT_MS);
    void prefetchProfile(userId).then(() => alive && setState((s) => (s.ready ? s : { id: userId, ready: true, late: false })));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [userId]);
  if (state.id !== userId) return { ready: isProfileReady(userId), late: false };
  return state;
}

let hoverTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Props para o nome ou a foto que abre o cartão: começa a buscar quando o mouse para em cima (um
 * instante, para não buscar de todo mundo ao passar rolando), no toque e no foco do teclado.
 */
export function profilePrefetchProps(userId: string | null | undefined) {
  if (!userId) return {};
  const now = () => void prefetchProfile(userId);
  return {
    onPointerEnter: (e: { pointerType: string }) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(now, 60);
    },
    onPointerLeave: () => clearTimeout(hoverTimer),
    onPointerDown: now,
    onFocus: now,
  };
}
