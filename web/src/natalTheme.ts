/**
 * Tema de Natal, presente para todo mundo: na primeira vez ele já vem ligado e uma janela pergunta se a
 * pessoa quer ficar com ele. A resposta fica na conta (server/src/natalTheme.ts); a cor em uso, no
 * aparelho, como as outras. Sem resposta do servidor, tudo fica como estava.
 */
import { create } from 'zustand';
import { api } from './api';
import { updateAppearance, useAppearance } from './appearance';
import { INTERFACE_PALETTES, isTurboPalette, type InterfacePalette } from './interfaceColors';
import { openModal, useApp } from './state';
import { loadTurbo } from './turbo';
import { readLocal, writeLocal } from './util';

export interface NatalStatus {
  owned: boolean;
  decided: boolean;
  open: boolean;
  endsAt: number;
}

export const useNatal = create<{ status: NatalStatus | null }>(() => ({ status: null }));

/** Quem está experimentando neste aparelho e a cor que usava antes. */
const TRIAL_KEY = 'opendiscord.natal';
interface Trial {
  user: string;
  before: InterfacePalette;
}
function readTrial(): Trial | null {
  try {
    const t = JSON.parse(readLocal(TRIAL_KEY) ?? 'null') as Trial | null;
    if (!t || typeof t.user !== 'string') return null;
    const known = t.before === 'custom' || (t.before !== 'natal' && INTERFACE_PALETTES.some((p) => p.id === t.before));
    return { user: t.user, before: known ? t.before : 'default' };
  } catch {
    return null;
  }
}

function restore() {
  if (useAppearance.getState().palette !== 'natal') return;
  const palette = readTrial()?.before ?? 'default';
  updateAppearance({ palette });
  if (isTurboPalette(palette)) void loadTurbo(true);
}

/** Abre a pergunta assim que nenhuma outra janela estiver na frente. */
function askWhenFree(userId: string) {
  const free = () => {
    const s = useApp.getState();
    return !s.booting && !s.modal;
  };
  const wanted = () => useApp.getState().me?.id === userId && !useNatal.getState().status?.decided && useAppearance.getState().palette === 'natal';
  const t = window.setInterval(() => {
    if (!wanted()) return window.clearInterval(t);
    if (!free()) return;
    window.clearInterval(t);
    openModal({ type: 'natal' });
  }, 500);
}

async function sync(userId: string) {
  let status: NatalStatus;
  try {
    status = await api<NatalStatus>('/themes/natal');
  } catch {
    return;
  }
  if (useApp.getState().me?.id !== userId) return;
  useNatal.setState({ status });
  if (status.owned) return;
  if (status.decided || !status.open) return restore();
  // Já experimentou neste aparelho e trocou de cor sozinho: não liga de novo.
  if (readTrial()?.user !== userId) {
    const now = useAppearance.getState().palette;
    writeLocal(TRIAL_KEY, JSON.stringify({ user: userId, before: now === 'natal' ? (readTrial()?.before ?? 'default') : now }));
    updateAppearance({ palette: 'natal' });
  }
  if (useAppearance.getState().palette === 'natal') askWhenFree(userId);
}

/** Resposta da pessoa: fica com o tema (e ele é ligado) ou volta à cor de antes. */
export async function decideNatal(keep: boolean) {
  const status = await api<NatalStatus>('/themes/natal', { method: 'PUT', body: { keep } });
  useNatal.setState({ status });
  if (keep) updateAppearance({ palette: 'natal' });
  else restore();
}

export function installNatalTheme() {
  useApp.subscribe((s, before) => {
    if (s.me?.id === before.me?.id) return;
    useNatal.setState({ status: null });
    if (s.me) void sync(s.me.id);
  });
}
