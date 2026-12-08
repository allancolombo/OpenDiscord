/**
 * FPS e ping de quem está jogando, na chamada.
 *
 * Só o app desktop mede (perf.rs): a cada ~2 s, enquanto estou numa chamada com um jogo aberto,
 * a página pergunta ao app e manda os números para a chamada. Quem recebe mostra no meu quadro.
 * Medir o FPS pede uma permissão do Windows uma vez; a pessoa decide se dá (ou "agora não").
 */
import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import { desktopInvoke, isDesktopApp } from '../components/DesktopApp';
import { getSocket } from '../socket';
import { toast } from '../state';
import { readLocal, writeLocal } from '../util';
import { useVoice } from './store';

export interface Perf {
  fps: number | null;
  ping: number | null;
}

type PerfState = 'ok' | 'permission' | 'relogin' | 'error' | 'idle';
const PREF_KEY = 'opendiscord.sharePerf';

interface PerfStore {
  /** socketId -> números e quando chegaram */
  bySocket: Record<string, Perf & { at: number }>;
  mine: Perf | null;
  state: PerfState | null;
  /** 'off' = não mostrar (escolheu "agora não" ou desligou) */
  pref: string | null;
  granting: boolean;
}

export const usePerf = create<PerfStore>(() => ({ bySocket: {}, mine: null, state: null, pref: readLocal(PREF_KEY), granting: false }));

const STALE_MS = 7000;
let sentEmpty = true;
let timersOn = false;

export function setSharePerf(on: boolean) {
  writeLocal(PREF_KEY, on ? 'on' : 'off');
  usePerf.setState({ pref: on ? 'on' : 'off' });
  if (!on) clearMine();
}

function clearMine() {
  usePerf.setState({ mine: null });
  if (!sentEmpty) {
    sentEmpty = true;
    getSocket()?.emit('voice:perf', { fps: null, ping: null });
  }
}

/** Pede a permissão do Windows (aparece o aviso de administrador). */
export async function grantPerf() {
  if (usePerf.getState().granting) return;
  usePerf.setState({ granting: true });
  const res = await desktopInvoke<{ state: PerfState }>('perf_grant').catch(() => ({ state: 'error' as PerfState }));
  usePerf.setState({ granting: false, state: res.state });
  if (res.state === 'ok' || res.state === 'idle') {
    setSharePerf(true);
    toast('📊 Pronto: seu FPS e ping aparecem para a chamada enquanto você joga.');
  } else if (res.state === 'relogin') {
    setSharePerf(true);
    toast('Permissão dada. O Windows só aplica depois de sair e entrar de novo na sua conta (ou reiniciar o PC).');
  } else if (res.state === 'permission') {
    toast('O Windows não deu a permissão. Sem ela não dá para medir o FPS.');
  } else {
    toast('Não foi possível pedir a permissão ao Windows.');
  }
}

async function tick() {
  const v = useVoice.getState();
  const { pref, granting } = usePerf.getState();
  if (v.status !== 'connected' || pref === 'off' || granting) {
    if (v.status !== 'connected') sentEmpty = true;
    if (usePerf.getState().mine) usePerf.setState({ mine: null });
    return;
  }
  const res = await desktopInvoke<{ state: PerfState; fps: number | null; ping: number | null }>('perf_sample').catch(() => null);
  if (!res) return; // app antigo, sem o comando
  usePerf.setState({ state: res.state });
  if (res.state !== 'ok' || (res.fps === null && res.ping === null)) {
    clearMine();
    return;
  }
  const mine = { fps: res.fps, ping: res.ping };
  usePerf.setState({ mine });
  sentEmpty = false;
  getSocket()?.emit('voice:perf', mine);
}

export function attachPerfSocket(socket: Socket) {
  socket.on('voice:perf', ({ socketId, fps, ping }: { socketId: string; fps: number | null; ping: number | null }) => {
    usePerf.setState((s) => {
      const bySocket = { ...s.bySocket };
      if (fps === null && ping === null) delete bySocket[socketId];
      else bySocket[socketId] = { fps, ping, at: Date.now() };
      return { bySocket };
    });
  });
  socket.on('voice:peer-left', ({ socketId }: { socketId: string }) => {
    usePerf.setState((s) => {
      if (!s.bySocket[socketId]) return s;
      const bySocket = { ...s.bySocket };
      delete bySocket[socketId];
      return { bySocket };
    });
  });
  // O resto vale para a sessão inteira do app (entrar de novo na conta não duplica).
  if (timersOn) return;
  timersOn = true;
  useVoice.subscribe((s, prev) => {
    if (s.status === 'idle' && prev.status !== 'idle') usePerf.setState({ bySocket: {}, mine: null });
  });
  // Números velhos (a pessoa fechou o jogo sem avisar) somem.
  window.setInterval(() => {
    const now = Date.now();
    const cur = usePerf.getState().bySocket;
    if (Object.values(cur).some((p) => now - p.at > STALE_MS)) {
      usePerf.setState({ bySocket: Object.fromEntries(Object.entries(cur).filter(([, p]) => now - p.at <= STALE_MS)) });
    }
  }, 3000);
  if (isDesktopApp()) window.setInterval(() => void tick(), 2000);
}

/** "144 FPS · 32 ms" */
export function perfLabel(p: Perf): string {
  return [p.fps !== null ? `${p.fps} FPS` : null, p.ping !== null ? `${p.ping} ms` : null].filter(Boolean).join(' · ');
}
