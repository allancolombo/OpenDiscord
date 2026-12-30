/**
 * Cobrança do Concord: enquanto a última mensagem dele não for lida, o balão (components/ConcordBubble.tsx)
 * fica na tela. O texto e a hora de cada cobrança vêm do servidor (concordNag.ts de lá).
 */
import { create } from 'zustand';
import { api } from './api';
import { notifyConcord } from './notify';
import { playSound } from './sounds';
import { DM_SERVER, useApp } from './state';

export interface ConcordNag {
  channelId: string;
  messageId: number;
  step: number;
  title: string;
  text: string;
  /** "ameaça": o balão avisa que é brincadeira */
  joke: boolean;
}

export const useConcordNag = create<{ nag: ConcordNag | null; small: boolean }>(() => ({ nag: null, small: false }));

/** A última cobrança desiste sozinha: aparece uma vez e não volta. */
export const LAST_STEP = 6;

const looking = (channelId: string) => {
  const s = useApp.getState();
  return s.activeServerId === DM_SERVER && s.activeChannelByServer[DM_SERVER] === channelId;
};

export function receiveNag(nag: ConcordNag | null, { live = true } = {}) {
  if (!nag || (looking(nag.channelId) && !document.hidden)) {
    useConcordNag.setState({ nag: null });
    return;
  }
  useConcordNag.setState({ nag, small: false });
  // O primeiro aviso já vem com o som e a notificação da própria mensagem.
  if (!live || nag.step === 0 || useApp.getState().myStatus === 'dnd') return;
  playSound('message');
  notifyConcord(nag);
}

export const loadNag = () =>
  api<{ nag: ConcordNag | null }>('/me/concord-nag')
    .then((r) => receiveNag(r.nag, { live: false }))
    .catch(() => {});

/** Leu aqui ou em outro aparelho. */
export function nagRead(channelId: string) {
  if (useConcordNag.getState().nag?.channelId === channelId) useConcordNag.setState({ nag: null });
}

useApp.subscribe(() => {
  const { nag } = useConcordNag.getState();
  if (nag && looking(nag.channelId)) useConcordNag.setState({ nag: null });
});
