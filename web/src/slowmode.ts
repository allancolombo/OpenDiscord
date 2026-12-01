/**
 * MD4: modo lento. Guarda, por canal, até quando esta pessoa precisa esperar para
 * mandar a próxima mensagem. O servidor é quem decide (429 com `retryAfter`); aqui
 * só mostramos o contador e evitamos mandar algo que seria recusado.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ApiError } from './api';

const useSlow = create<Record<string, number>>(() => ({}));

/** Intervalos aceitos pelo servidor, em segundos (0 = desligado). */
export const SLOWMODE_STEPS = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];

export function slowmodeLabel(seconds: number): string {
  if (!seconds) return 'Desligado';
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${seconds / 60} min`;
  return `${seconds / 3600} h`;
}

/** Contador "m:ss" (ou "h:mm:ss") para o tempo que falta. */
export function countdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function startSlowmode(channelId: string, ms: number) {
  useSlow.setState({ [channelId]: Date.now() + ms });
}

/** Se o erro for do modo lento, liga o contador com o tempo que o servidor mandou. */
export function slowmodeFromError(channelId: string, err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 429) return false;
  const retryAfter = (err.data as { retryAfter?: number } | undefined)?.retryAfter;
  if (typeof retryAfter !== 'number') return false;
  startSlowmode(channelId, retryAfter);
  return true;
}

/** Milissegundos que ainda faltam neste canal (0 = pode mandar), atualizando a cada segundo. */
export function useSlowmodeLeft(channelId: string): number {
  const until = useSlow((s) => s[channelId] ?? 0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (until <= Date.now()) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) window.clearInterval(t);
    }, 250);
    return () => window.clearInterval(t);
  }, [until]);
  return Math.max(0, until - now);
}

export function slowmodeLeft(channelId: string): number {
  return Math.max(0, (useSlow.getState()[channelId] ?? 0) - Date.now());
}
