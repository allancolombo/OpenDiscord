/**
 * Paletas exclusivas do Turbo: a escolha fica no aparelho, então o app confere o Turbo da conta ao
 * entrar e volta para a cor padrão se ela não tiver (ou perder) o plano. Sem resposta do servidor,
 * mantém o que estava.
 *
 * O ícone da aba do navegador acompanha os temas Deadlock, CS2, Valorant, League of Legends, Minecraft e de Natal. No app do Windows, só o Deadlock
 * muda o da janela (barra de tarefas) e o da bandeja.
 */
import deadlockIcon from './assets/logo-deadlock.svg';
import cs2Icon from './assets/logo-cs2.svg';
import natalIcon from './assets/logo-natal.svg';
import valorantIcon from './assets/logo-valorant.svg';
import lolIcon from './assets/logo-lol.svg';
import minecraftIcon from './assets/logo-minecraft.svg';
import { updateAppearance, useAppearance } from './appearance';
import { desktopInvoke } from './components/DesktopApp';
import { isTurboPalette } from './interfaceColors';
import { useApp } from './state';
import { canUseItem, loadTurbo, useTurbo } from './turbo';

const ICONS: Record<string, string> = { deadlock: deadlockIcon, cs2: cs2Icon, valorant: valorantIcon, lol: lolIcon, minecraft: minecraftIcon, natal: natalIcon };
let iconSkin: string | undefined;
function syncIcon() {
  const skin = document.documentElement.dataset.skin;
  if (skin === iconSkin) return;
  iconSkin = skin;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) {
    const icon = skin && ICONS[skin];
    link.type = icon ? 'image/svg+xml' : 'image/png';
    link.href = icon || '/favicon.png';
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
