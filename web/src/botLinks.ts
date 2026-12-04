/** B2: link "/?bot=ID&permissoes=N" que abre a tela "Adicionar bot". */
import { ALL_PERMISSIONS, Perm } from './permissions';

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
