/**
 * Paletas exclusivas do Turbo: a escolha fica no aparelho, então o app confere o Turbo da conta ao
 * entrar e volta para a cor padrão se ela não tiver (ou perder) o plano. Sem resposta do servidor,
 * mantém o que estava.
 *
 * O ícone acompanha o tema Deadlock: o da aba do navegador e, no app do Windows, o da janela (barra
 * de tarefas) e o da bandeja.
 */
import deadlockIcon from './assets/logo-deadlock.svg';
import { updateAppearance, useAppearance } from './appearance';
import { desktopInvoke } from './components/DesktopApp';
import { isTurboPalette } from './interfaceColors';
import { useApp } from './state';
import { canUseItem, loadTurbo, useTurbo } from './turbo';

let iconSkin: string | undefined;
function syncIcon() {
  const skin = document.documentElement.dataset.skin;
  if (skin === iconSkin) return;
  iconSkin = skin;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) {
    link.type = skin ? 'image/svg+xml' : 'image/png';
    link.href = skin ? deadlockIcon : '/favicon.png';
  }
  // Um app do Windows antigo não conhece o comando: fica com o ícone de sempre.
  if ('__CONCORD_DESKTOP__' in window) void desktopInvoke('set_app_icon', { deadlock: skin === 'deadlock' }).catch(() => {});
}

export function installTurboPalette() {
  // Depois de installAppearance (assinado antes): o data-skin já está certo.
  syncIcon();
  useAppearance.subscribe(syncIcon);
  useTurbo.subscribe(({ status }) => {
    if (status && isTurboPalette(useAppearance.getState().palette) && !canUseItem({ tier: 'turbo' }, status)) updateAppearance({ palette: 'default' });
  });
  useApp.subscribe((s, before) => {
    if (s.me && s.me.id !== before.me?.id && isTurboPalette(useAppearance.getState().palette)) void loadTurbo(true);
  });
}
