import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Download, Monitor, X } from 'lucide-react';
import { readLocal, writeLocal } from '../util';
import { toast, useApp } from '../state';
import { Logo } from './Logo';

// O app desktop avisa por aqui (ex.: "Atualizando o Concord para a versão …").
(window as unknown as { __concordToast?: (text: string) => void }).__concordToast = (text) => toast(text);
import { useVoice } from '../voice/store';
import { getSocket } from '../socket';
import { isAppMusic, trackThumb, useBotPanel } from '../botPanel';
import { useGrooveDock } from './BotMusic';
import { deadlockDetail, deadlockMatch, type DeadlockInfo } from '../deadlock';
import { cs2Detail, type Cs2Info } from '../cs2';
import { currentLive, overlayCalm, pumpLive } from '../overlayLive';

/**
 * Convite para baixar o app desktop: só no navegador do Windows (nunca dentro do próprio app),
 * só se o servidor tiver o instalador publicado (/api/download) e some por 30 dias ao dispensar.
 */

export const DESKTOP_DOWNLOAD = '/api/download/windows';
const DISMISS_KEY = 'opendiscord.desktopInvite';
const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

/** Dentro do app Android (o app marca a página). O Tauri também deixa a ponte dele lá. */
export function isAndroidApp(): boolean {
  return '__CONCORD_ANDROID__' in window || 'ConcordAndroid' in window;
}

/** Dentro do app desktop (o app marca a página; o Tauri também deixa a ponte dele). */
export function isDesktopApp(): boolean {
  return !isAndroidApp() && ('__CONCORD_DESKTOP__' in window || '__TAURI_INTERNALS__' in window);
}

/** Navegador no Windows (fora do app desktop): aqui o app a oferecer é o nosso, não a versão web. */
export function isWindowsBrowser(): boolean {
  const ua = navigator.userAgent;
  return /Windows NT/i.test(ua) && !/Mobile|Android|Xbox/i.test(ua) && !isDesktopApp();
}

let available: Promise<boolean> | null = null;
function installerAvailable(): Promise<boolean> {
  available ??= fetch('/api/download')
    .then((r) => (r.ok ? r.json() : { windows: false }))
    .then((d: { windows?: boolean }) => !!d.windows)
    .catch(() => false);
  return available;
}

/** Mostra o convite? (Windows no navegador, instalador publicado e, se `dismissible`, não dispensado.) */
function useDesktopInvite(dismissible: boolean) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!isWindowsBrowser()) return;
    if (dismissible && Date.now() - Number(readLocal(DISMISS_KEY) ?? 0) < DISMISS_MS) return;
    let alive = true;
    void installerAvailable().then((ok) => alive && setShow(ok));
    return () => {
      alive = false;
    };
  }, [dismissible]);
  const dismiss = () => {
    writeLocal(DISMISS_KEY, String(Date.now()));
    setShow(false);
  };
  return { show, dismiss };
}

/**
 * No Windows o app para instalar é o nosso (Rust, com o ícone nos jogos). Sem o manifesto, o Chrome e
 * o Edge não oferecem "Instalar Concord" (a versão web, que não tem o ícone). No celular e nos outros
 * sistemas a versão web continua instalável.
 */
export function preferDesktopAppOnWindows() {
  if (!isWindowsBrowser()) return;
  document.querySelector('link[rel="manifest"]')?.remove();
}

/** Instalador do app para Windows disponível para este navegador (para o menu do usuário). */
export function useDesktopDownload(): boolean {
  return useDesktopInvite(false).show;
}

/** Barra no topo do app (como a de "sem conexão"). */
export function DesktopAppBar() {
  const { show, dismiss } = useDesktopInvite(true);
  if (!show) return null;
  return (
    <div className="desktop-bar" role="region" aria-label="App para Windows">
      <Monitor size={16} className="desktop-bar-icon" />
      <span className="desktop-bar-text">
        <strong>O Concord tem app para Windows.</strong>
      </span>
      <a className="btn primary sm" href={DESKTOP_DOWNLOAD} download>
        <Download size={14} /> Baixar para Windows
      </a>
      <button type="button" className="icon-btn xs" onClick={dismiss} title="Agora não" aria-label="Dispensar o convite do app para Windows">
        <X size={16} />
      </button>
    </div>
  );
}

/** Card fechado nesta visita (volta ao recarregar a página). */
const useCardClosed = create<{ closed: boolean }>(() => ({ closed: false }));

/**
 * Card fixo no canto de baixo, à direita (sobe como o aviso de insígnia), na tela de login e no
 * Início. Aparece sempre: o X só esconde até recarregar a página.
 */
export function DesktopAppCard() {
  const { show } = useDesktopInvite(false);
  const closed = useCardClosed((s) => s.closed);
  if (!show || closed) return null;
  return (
    <aside className="desktop-card" aria-label="App para Windows">
      <span className="desktop-card-logo" aria-hidden>
        <Logo size={34} />
      </span>
      <span className="desktop-card-text">
        <span className="desktop-card-kicker">App para Windows</span>
        <strong>Baixe o Concord</strong>
        <a className="btn primary sm" href={DESKTOP_DOWNLOAD} download>
          <Download size={14} /> Baixar para Windows
        </a>
      </span>
      <button
        type="button"
        className="icon-btn"
        onClick={() => useCardClosed.setState({ closed: true })}
        title="Fechar"
        aria-label="Fechar o convite do app para Windows"
      >
        <X size={16} />
      </button>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Ponte com o app desktop (comandos do Tauri liberados só para a página do servidor)
// ---------------------------------------------------------------------------

/** Onde o ícone fica no monitor do jogo (mesmos nomes do app, em overlay.rs). */
export const OVERLAY_POSITIONS = [
  { id: 'top-left', label: 'Em cima, à esquerda' },
  { id: 'top', label: 'Em cima, no meio' },
  { id: 'top-right', label: 'Em cima, à direita' },
  { id: 'left', label: 'Na lateral esquerda, no meio' },
  { id: 'right', label: 'Na lateral direita, no meio' },
  { id: 'bottom-left', label: 'Embaixo, à esquerda' },
  { id: 'bottom', label: 'Embaixo, no meio' },
  { id: 'bottom-right', label: 'Embaixo, à direita' },
] as const;
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number]['id'];

/** As partes da sobreposição (mesmos nomes do app, em overlay_layout.rs). */
export type OverlayPart = 'call' | 'music' | 'live' | 'toasts';
/** Lugar como fração do espaço livre do monitor: 0 = esquerda/em cima, 1 = direita/embaixo. */
export type OverlaySpot = { on: boolean; x: number; y: number; scale: number };
export type OverlayLayout = Record<OverlayPart, OverlaySpot>;

/** Sobreposição nos jogos: liga/desliga, lado do ícone em px e o lugar de cada parte (versões antigas do app só têm `position`). */
export type OverlaySettings = { enabled: boolean; size: number; position: OverlayPosition; layout?: OverlayLayout };
export const OVERLAY_SIZES = [24, 36, 48, 72] as const;

type TauriInternals = { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };

export function desktopInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (typeof tauri?.invoke !== 'function') return Promise.reject(new Error('Fora do app desktop.'));
  return tauri.invoke<T>(cmd, args);
}

export const desktopOverlay = {
  // Versões do app sem posição: fica no meio da lateral esquerda, como antes.
  get: () => desktopInvoke<OverlaySettings>('overlay_settings').then((s) => ({ ...s, position: s.position ?? 'left' })),
  set: (settings: OverlaySettings) => desktopInvoke<OverlaySettings>('set_overlay_settings', { settings }),
  /** Abre a tela de arrumar por cima do jogo (ou do monitor do Concord, sem jogo aberto). */
  edit: () => desktopInvoke<void>('overlay_edit'),
  /** Avisa quando alguém arruma tudo por cima do jogo. Devolve o "parar". */
  onChange: (fn: (settings: OverlaySettings) => void) => {
    const w = window as unknown as { __concordOverlay?: (settings: OverlaySettings) => void };
    w.__concordOverlay = fn;
    return () => {
      if (w.__concordOverlay === fn) delete w.__concordOverlay;
    };
  },
};

/** Iniciar com o Windows: liga/desliga e se abre só na bandeja (sem a janela). */
export type AutostartSettings = { enabled: boolean; minimized: boolean };

export const desktopAutostart = {
  get: () => desktopInvoke<AutostartSettings>('autostart_settings'),
  set: (settings: AutostartSettings) => desktopInvoke<AutostartSettings>('set_autostart', { settings }),
};

// ---------------------------------------------------------------------------
// Chamada no ícone flutuante: quem está na chamada e quem fala (estilo Discord)
// ---------------------------------------------------------------------------

type OverlayCall = {
  channel: string;
  /** "Reduzir animações" ligado */
  calm: boolean;
  members: {
    id: string;
    name: string;
    avatar: string | null;
    color: string | null;
    speaking: boolean;
    muted: boolean;
    deafened: boolean;
    listening: boolean;
    /** transmitindo a tela agora */
    live: boolean;
    /** assistindo a live de alguém da chamada (olhinho ao lado do nome) */
    watching: boolean;
  }[];
  /** a música que eu estou ouvindo (o Groove no meu player): o cartão com a capa, como o do Spotify */
  music: { title: string; artist: string | null; cover: string | null; playing: boolean } | null;
};

/** Quem ouve a música de um bot na chamada, e a música, se eu estiver ouvindo. */
function callMusic(): { listeners: Set<string>; music: OverlayCall['music'] } {
  const me = useApp.getState().me?.id;
  const listeners = new Set<string>();
  let music: OverlayCall['music'] = null;
  const { wanted } = useGrooveDock.getState();
  for (const [botId, entry] of Object.entries(useBotPanel.getState().panels)) {
    if (!isAppMusic(entry)) continue;
    const ids = entry.state.listeners ?? [];
    for (const id of ids) listeners.add(id);
    const mine = wanted[botId] ?? (!!me && ids.includes(me));
    const cur = entry.state.current!;
    if (mine && !music) {
      music = {
        title: cur.title,
        artist: cur.uploader ?? (cur.auto ? 'Autoplay' : `Pedida por ${cur.requester.name}`),
        cover: trackThumb(cur.videoId),
        playing: !entry.state.paused,
      };
    }
  }
  return { listeners, music };
}

/**
 * O overlay é outra origem e o servidor serve as fotos só para a própria página
 * (Cross-Origin-Resource-Policy: same-origin): a página baixa e manda uma miniatura pronta.
 */
const AVATAR_PX = 48;
const thumbs = new Map<string, string | null>();
const loading = new Map<string, Promise<string | null>>();
let onThumb: () => void = () => {};

/** Miniatura quadrada (data:) de uma imagem do servidor; null se não der para ler. Uma vez por URL. */
function loadThumb(url: string): Promise<string | null> {
  const abs = new URL(url, location.origin).href;
  if (thumbs.has(abs) && !loading.has(abs)) return Promise.resolve(thumbs.get(abs)!);
  let job = loading.get(abs);
  if (!job) {
    thumbs.set(abs, null);
    job = (async () => {
      try {
        const blob = await (await fetch(abs)).blob();
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = AVATAR_PX;
        // Recorte quadrado no meio (como o avatar redondo do app).
        const side = Math.min(bitmap.width, bitmap.height);
        canvas
          .getContext('2d')!
          .drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_PX, AVATAR_PX);
        bitmap.close();
        const data = canvas.toDataURL('image/webp', 0.85);
        thumbs.set(abs, data);
        onThumb();
        return data;
      } catch {
        return null; // fica com as iniciais
      } finally {
        loading.delete(abs);
      }
    })();
    loading.set(abs, job);
  }
  return job;
}

/** Para a lista da chamada: a miniatura se já estiver pronta (senão pede e avisa quando chegar). */
function thumb(url: string | null | undefined): string | null {
  if (!url) return null;
  const abs = new URL(url, location.origin).href;
  if (!thumbs.has(abs)) void loadThumb(abs);
  return thumbs.get(abs) ?? null;
}

function currentCall(): OverlayCall | null {
  const v = useVoice.getState();
  if (v.status !== 'connected' || !v.serverId || !v.channelId) return null;
  const d = useApp.getState().details[v.serverId];
  const list = d?.voice[v.channelId] ?? [];
  if (!list.length) return null;
  const members = new Map(d!.members.map((m) => [m.id, m]));
  const { listeners, music } = callMusic();
  const streaming = new Set(list.filter((p) => p.screen).map((p) => p.socketId));
  return {
    channel: d!.channels.find((c) => c.id === v.channelId)?.name ?? '',
    music,
    calm: overlayCalm(),
    members: list.map((p) => {
      const m = members.get(p.userId);
      return {
        id: p.socketId,
        name: m?.displayName ?? 'Usuário',
        avatar: thumb(m?.avatarUrl),
        color: m?.avatarColor ?? null,
        speaking: !!v.speaking[p.socketId],
        muted: p.muted || p.serverMuted,
        deafened: p.deafened || p.serverDeafened,
        listening: listeners.has(p.userId),
        live: !!p.screen,
        watching: (p.watching ?? []).some((id) => id !== p.socketId && streaming.has(id)),
      };
    }),
  };
}

/**
 * Quem da minha chamada acabou de abrir uma live: aviso "Fulano iniciou uma live" por cima do jogo.
 * Na primeira leitura de um canal (entrei com a live já aberta) não avisa; a lista já mostra o LIVE.
 */
let liveSeen: { channel: string; ids: Set<string> } | null = null;
function announceNewLives() {
  const v = useVoice.getState();
  if (v.status !== 'connected' || !v.serverId || !v.channelId) {
    liveSeen = null;
    return;
  }
  const d = useApp.getState().details[v.serverId];
  const list = d?.voice[v.channelId] ?? [];
  const now = new Set(list.filter((p) => p.screen).map((p) => p.socketId));
  const before = liveSeen?.channel === v.channelId ? liveSeen.ids : null;
  liveSeen = { channel: v.channelId, ids: now };
  // Não perturbe: sem aviso por cima do jogo (como os de "iniciou um jogo").
  if (!before || useApp.getState().myStatus === 'dnd') return;
  for (const p of list) {
    if (!p.screen || before.has(p.socketId) || p.socketId === v.selfId) continue;
    const m = d!.members.find((x) => x.id === p.userId);
    void showOverlayToast({
      who: `live:${p.userId}`,
      name: m?.displayName ?? 'Alguém',
      game: 'uma live',
      place: d!.channels.find((c) => c.id === v.channelId)?.name ?? null,
      avatarUrl: m?.avatarUrl ?? null,
      color: m?.avatarColor ?? null,
      gameIcon: null,
      gameColor: LIVE_COLOR,
      live: true,
    });
  }
}

/** Mesma cor do selo LIVE do app (--live). */
const LIVE_COLOR = '#ff3b6b';

/** Só no app desktop: manda a chamada atual para o ícone flutuante a cada mudança. Devolve o "parar". */
export function syncOverlayCall(): () => void {
  if (!isDesktopApp()) return () => {};
  let last = '';
  let lastLive = 'null';
  let pending = false;
  const send = () => {
    pending = false;
    announceNewLives();
    const live = currentLive(thumb);
    const liveJson = JSON.stringify(live);
    if (liveJson !== lastLive) {
      lastLive = liveJson;
      desktopInvoke('set_overlay_live', { live }).catch(() => {});
      pumpLive(live);
    }
    const call = currentCall();
    const json = JSON.stringify(call);
    if (json === last) return;
    last = json;
    // Versões antigas do app não têm o comando: ignora.
    desktopInvoke('set_overlay_call', { call }).catch(() => {});
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(send);
  };
  onThumb = schedule;
  const offVoice = useVoice.subscribe(schedule);
  const offApp = useApp.subscribe(schedule);
  const offBots = useBotPanel.subscribe(schedule);
  const offDock = useGrooveDock.subscribe(schedule);
  schedule();
  return () => {
    offVoice();
    offApp();
    offBots();
    offDock();
    desktopInvoke('set_overlay_call', { call: null }).catch(() => {});
    desktopInvoke('set_overlay_live', { live: null }).catch(() => {});
    pumpLive(null);
  };
}

// ---------------------------------------------------------------------------
// Avisos por cima do jogo ("Fulano iniciou tal jogo")
// ---------------------------------------------------------------------------

export type OverlayToast = {
  /** id de quem: um aviso por pessoa */
  who: string;
  name: string;
  game: string;
  place: string | null;
  avatarUrl: string | null;
  color: string | null;
  gameIcon: string | null;
  gameColor: string | null;
  /** aviso de live (ícone de tela no lugar do controle) */
  live?: boolean;
};

/**
 * Mostra o aviso no canto do jogo em tela cheia (com o ícone flutuante ligado). Devolve se
 * mostrou: sem jogo na frente, fora do app desktop ou numa versão antiga, a página avisa do jeito dela.
 */
export async function showOverlayToast(t: OverlayToast): Promise<boolean> {
  if (!isDesktopApp()) return false;
  // Uma imagem que demora não segura o aviso.
  const quick = (url: string | null) =>
    url ? Promise.race([loadThumb(url), new Promise<null>((r) => setTimeout(() => r(null), 1500))]) : Promise.resolve(null);
  const [avatar, gameIcon] = await Promise.all([quick(t.avatarUrl), quick(t.gameIcon)]);
  const toast = { who: t.who, name: t.name, game: t.game, place: t.place, avatar, color: t.color, gameIcon, gameColor: t.gameColor, live: !!t.live };
  return desktopInvoke<boolean>('overlay_toast', { toast }).catch(() => false);
}

// ---------------------------------------------------------------------------
// Jogando agora: o app conta qual jogo está aberto e a página avisa o servidor
// ---------------------------------------------------------------------------

type DesktopGame = { exe: string; title: string; icon?: string | null; color?: string | null } | null;

/** Só no app desktop. Devolve o "parar". */
/** Sem mexer no teclado/mouse por este tempo, o contador do jogo para (1 min no dev, 5 min em produção). */
const AFK_MS = import.meta.env.DEV ? 60_000 : 5 * 60_000;

type ValorantMatch = import('./GameActivity').ValorantInfo | null;

/** "Competitivo · Ascent · 8–5", "Escolhendo agente · Ascent", "No menu". */
function valorantDetail(m: ValorantMatch): string {
  if (!m) return '';
  const parts = [m.queue, m.map].filter(Boolean);
  if (m.state === 'INGAME') return [...parts, `${m.ally}–${m.enemy}`].join(' · ');
  if (m.state === 'PREGAME') return ['Escolhendo agente', ...parts].join(' · ');
  if (m.state === 'MENUS') return 'No menu';
  return '';
}

type LolMatch = import('./GameActivity').LolInfo | null;

/** "Jinx · 7/2/9 · 18–11" */
function lolDetail(m: LolMatch): string {
  if (!m) return '';
  return [m.champion, `${m.kills}/${m.deaths}/${m.assists}`, `${m.allyKills}–${m.enemyKills}`].filter(Boolean).join(' · ');
}

export function syncDesktopGame(): () => void {
  if (!isDesktopApp()) return () => {};
  let game: DesktopGame = null;
  // Ausente (sem teclado/mouse) desde: o contador do jogo para até a pessoa voltar.
  let idleAt: number | null = null;
  const send = () => {
    const socket = getSocket();
    if (!socket?.connected) return;
    socket.emit('activity:set', game ? { exe: game.exe, title: game.title, icon: game.icon ?? null, color: game.color ?? null } : { exe: null });
    if (game && idleAt !== null) socket.emit('activity:idle', { idle: true, at: idleAt });
    if (game && (detail || valorant || lol || deadlock || cs2)) socket.emit('activity:detail', { detail, valorant, lol, deadlock, cs2 });
  };
  // Valorant: placar pela API local do cliente da Riot (comando valorant_match).
  let detail = '';
  let valorant: ValorantMatch = null;
  let lol: LolMatch = null;
  let deadlock: DeadlockInfo | null = null;
  let cs2: Cs2Info | null = null;
  // Placar dos jogos que o app sabe ler (Valorant, LoL, Deadlock e CS2), a cada 5 s.
  const checkValorant = async () => {
    const v = game && /^valorant/i.test(game.exe) ? await desktopInvoke<ValorantMatch>('valorant_match').catch(() => null) : null;
    const l = game && /^league of legends/i.test(game.exe) ? await desktopInvoke<LolMatch>('lol_match').catch(() => null) : null;
    // Deadlock: pela conta da Steam deste PC, na API da comunidade (deadlock.ts). App antigo: sem o comando.
    const account = game && /^deadlock/i.test(game.exe) ? await desktopInvoke<number | null>('steam_account').catch(() => null) : null;
    const d = account ? await deadlockMatch(account).catch(() => null) : null;
    // CS2: integração de estado do próprio jogo (cs2.rs). App antigo: sem o comando.
    const c = game && /^cs2/i.test(game.exe) ? await desktopInvoke<Cs2Info | null>('cs2_match').catch(() => null) : null;
    const next = v ? valorantDetail(v) : l ? lolDetail(l) : c ? cs2Detail(c) : deadlockDetail(d);
    if (next === detail && JSON.stringify(v) === JSON.stringify(valorant) && JSON.stringify(l) === JSON.stringify(lol) && JSON.stringify(d) === JSON.stringify(deadlock) && JSON.stringify(c) === JSON.stringify(cs2)) return;
    detail = next;
    valorant = v;
    lol = l;
    deadlock = d;
    cs2 = c;
    if (game) getSocket()?.emit('activity:detail', { detail, valorant, lol, deadlock, cs2 });
  };
  const valorantTimer = window.setInterval(() => void checkValorant(), 5000);
  const checkIdle = async () => {
    if (!game) {
      idleAt = null;
      return;
    }
    const ms = await desktopInvoke<number>('idle_ms').catch(() => null);
    if (ms === null) return; // app antigo, sem o comando
    const away = ms >= AFK_MS;
    if (away === (idleAt !== null)) return;
    idleAt = away ? Date.now() - ms : null;
    getSocket()?.emit('activity:idle', away ? { idle: true, at: idleAt } : { idle: false });
  };
  const idleTimer = window.setInterval(() => void checkIdle(), 5000);
  const w = window as unknown as { __concordGame?: (g: DesktopGame) => void; __concordIdle?: (away: boolean, at: number) => void };
  // O app avisa sozinho (laço em Rust, não desacelera com a janela escondida).
  w.__concordIdle = (away, at) => {
    if (!game || away === (idleAt !== null)) return;
    idleAt = away ? at : null;
    getSocket()?.emit('activity:idle', away ? { idle: true, at } : { idle: false });
  };
  w.__concordGame = (g) => {
    if (g?.exe !== game?.exe) {
      idleAt = null;
      detail = '';
      valorant = null;
      lol = null;
      deadlock = null;
      cs2 = null;
    }
    game = g;
    send();
  };
  // Programas marcados como jogo à mão (lista do servidor).
  void import('./GamePicker').then((m) => m.syncGameWhitelist());
  // Versões antigas do app não têm o comando: fica sem "jogando".
  desktopInvoke<DesktopGame>('current_game')
    .then((g) => w.__concordGame?.(g ?? null))
    .catch(() => {});
  // Reconectou (ou acabou de conectar): manda de novo.
  const off = useApp.subscribe((s, prev) => {
    if (s.connected && !prev.connected) send();
  });
  return () => {
    off();
    window.clearInterval(idleTimer);
    window.clearInterval(valorantTimer);
    delete w.__concordGame;
    delete w.__concordIdle;
  };
}
