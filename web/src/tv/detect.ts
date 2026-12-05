/**
 * Modo TV: decide, antes de desenhar, se esta página é a TV (lista de lives, sem login)
 * ou o app normal. Fica fora do TvApp para o app normal não carregar o modo TV.
 */
import { getToken } from '../api';

export const TV_TOKEN_KEY = 'opendiscord.tvToken';

/** Navegadores de TV conhecidos (Samsung, LG, Android TV, Fire TV, Chromecast, Roku…). */
const TV_AGENT = /SmartTV|SMART-TV|Tizen|Web0S|webOS|NetCast|BRAVIA|HbbTV|AFT[A-Z]|Android TV|GoogleTV|CrKey|Roku|PhilipsTV|VIDAA|Hisense/i;

export const isTvBrowser = () => TV_AGENT.test(navigator.userAgent);

export function readTvToken(): string | null {
  try {
    return localStorage.getItem(TV_TOKEN_KEY);
  } catch {
    return null;
  }
}

/**
 * /tv abre sempre o modo TV. Na raiz, abre quando o navegador é de TV e ninguém entrou
 * no app normal por ele (aí o endereço vira /tv, para recarregar no mesmo lugar).
 */
export function isTvMode(): boolean {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/tv') return true;
  if (path !== '' || window.location.search) return false;
  if (!isTvBrowser() || getToken()) return false;
  window.history.replaceState(null, '', '/tv');
  return true;
}
