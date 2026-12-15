/** B2: link "/?bot=ID&permissoes=N" que abre a tela "Adicionar bot". */
import { create } from 'zustand';
import { api } from './api';
import { ALL_PERMISSIONS, Perm } from './permissions';
import type { User } from './types';

/** Permissões sugeridas para um bot comum: ler, escrever, reagir, anexar e apagar mensagens. */
export const DEFAULT_BOT_PERMISSIONS =
  Perm.VIEW_CHANNEL | Perm.SEND_MESSAGES | Perm.ADD_REACTIONS | Perm.ATTACH_FILES | Perm.MANAGE_MESSAGES;

const BOT_PARAM = 'bot';
const PERMS_PARAM = 'permissoes';

export const botInviteLink = (applicationId: string, permissions: number) =>
  `${window.location.origin}/?${BOT_PARAM}=${encodeURIComponent(applicationId)}&${PERMS_PARAM}=${permissions}`;

/** Tira o pedido da barra de endereço e devolve (a tela abre depois do login). */
export function consumeBotParam(): { applicationId: string; permissions: number } | null {
  const url = new URL(window.location.href);
  const applicationId = url.searchParams.get(BOT_PARAM);
  if (!applicationId) return null;
  const raw = Number(url.searchParams.get(PERMS_PARAM) ?? DEFAULT_BOT_PERMISSIONS);
  url.searchParams.delete(BOT_PARAM);
  url.searchParams.delete(PERMS_PARAM);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  const permissions = Number.isSafeInteger(raw) && raw >= 0 ? raw & ALL_PERMISSIONS : DEFAULT_BOT_PERMISSIONS;
  return { applicationId, permissions };
}

/** Um bot que vem em todo servidor (o Lorito, o Groove). */
export interface DefaultBot {
  id: string;
  name: string;
  permissions: number;
}

export const useDefaultBots = create<{ bots: DefaultBot[] }>(() => ({ bots: [] }));

/** Ao entrar: o menu do servidor oferece trazer de volta um bot padrão que tenha sido expulso. */
export function loadDefaultBots() {
  api<DefaultBot[]>('/applications/defaults').then(
    (bots) => useDefaultBots.setState({ bots: Array.isArray(bots) ? bots : [] }),
    () => {},
  );
}

// --- Autorização para criar bots ------------------------------------------------------

/** none: nunca pediu · pending: esperando a administração · approved: pode criar · denied: recusado */
export type BotAccessStatus = 'none' | 'pending' | 'approved' | 'denied';

export interface BotAccess {
  status: BotAccessStatus;
  reason: string | null;
  requestedAt: number | null;
  decidedAt: number | null;
  /** 'github': liberado por ter o GitHub conectado (desconectar tira) */
  via?: 'github' | null;
}

export interface BotRequest extends BotAccess {
  user: User;
  /** bots que a pessoa já tem */
  bots: number;
}

/** `adminTick` muda quando chega ou é decidido um pedido (o painel de admin recarrega). */
export const useBotAccess = create<{ access: BotAccess | null; adminTick: number }>(() => ({ access: null, adminTick: 0 }));

export function loadBotAccess() {
  return api<BotAccess>('/bots/access').then((access) => {
    useBotAccess.setState({ access });
    return access;
  });
}
