/**
 * Presente do dia 25/12/2026: quem abre o Concord nesse dia ganha 6+7 dias de Turbo. O servidor decide o
 * dia e garante que é uma vez por conta (server/src/natalTurbo.ts); aqui o app só pede e mostra a festa.
 */
import { api } from './api';
import { openModal, useApp } from './state';

interface TurboGift {
  granted: boolean;
  until: number | null;
  added: boolean;
  startsIn: number;
}

const HOUR = 3_600_000;
/** 25/12/2026, 0h em Brasília. Longe do dia, o app nem pergunta. */
const DAY_25 = Date.UTC(2026, 11, 25, 3);
const nearTheDay = () => Math.abs(Date.now() - (DAY_25 + 12 * HOUR)) < 48 * HOUR;

let timer = 0;

/** Mostra a janela assim que nenhuma outra estiver na frente. */
function showWhenFree(userId: string, gift: TurboGift) {
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    const s = useApp.getState();
    if (s.me?.id !== userId) return window.clearInterval(timer);
    if (s.booting || s.modal || document.hidden) return;
    window.clearInterval(timer);
    openModal({ type: 'turbo67', until: gift.until, added: gift.added });
  }, 500);
}

async function claim(userId: string, tries = 0) {
  if (useApp.getState().me?.id !== userId || !nearTheDay()) return;
  let gift: TurboGift;
  try {
    gift = await api<TurboGift>('/turbo/gift', { method: 'POST' });
  } catch {
    // Sem rede agora: tenta de novo daqui a pouco.
    if (tries < 5) timer = window.setTimeout(() => void claim(userId, tries + 1), 30_000 * (tries + 1));
    return;
  }
  if (useApp.getState().me?.id !== userId) return;
  if (gift.granted) showWhenFree(userId, gift);
  // App aberto na virada do dia 24: pede de novo à meia-noite, cada um num momento para não chegarem juntos.
  else if (gift.startsIn > 0) timer = window.setTimeout(() => void claim(userId), gift.startsIn + 1000 + Math.random() * 20_000);
}

export function installTurboGift() {
  useApp.subscribe((s, before) => {
    if (s.me?.id === before.me?.id) return;
    window.clearTimeout(timer);
    if (s.me) void claim(s.me.id);
  });
}
