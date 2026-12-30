/**
 * I4/I5: aparência e acessibilidade. Preferências deste aparelho (ficam no
 * navegador) aplicadas como atributos no <html>, que o CSS usa.
 */
import { create } from 'zustand';
import { readLocal, writeLocal } from './util';
import { interfaceColors, INTERFACE_PALETTES, isHexColor, isSkinPalette, type InterfacePalette } from './interfaceColors';

export type Theme = 'dark' | 'light' | 'system';
export type Density = 'cozy' | 'compact';

export interface Appearance {
  theme: Theme;
  palette: InterfacePalette;
  background: string;
  accent: string;
  /** tamanho do texto das mensagens, em px */
  chatFont: number;
  density: Density;
  /** escala da interface toda, em % */
  zoom: number;
  reduceMotion: boolean;
  highContrast: boolean;
  underlineLinks: boolean;
  /** anuncia mensagens novas do canal aberto para leitores de tela */
  announce: boolean;
  /** decoração da foto (moldura) dentro dos quadros da chamada */
  callDecorations: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'dark',
  palette: 'default',
  background: '#181c25',
  accent: '#10b4af',
  chatFont: 15,
  density: 'cozy',
  zoom: 100,
  reduceMotion: false,
  highContrast: false,
  underlineLinks: false,
  announce: true,
  callDecorations: false,
};

export const CHAT_FONTS = [12, 13, 14, 15, 16, 18, 20];
export const ZOOMS = [80, 90, 100, 110, 125, 150];

const KEY = 'opendiscord.appearance';

function load(): Appearance {
  try {
    const raw = JSON.parse(readLocal(KEY) ?? '{}') as Partial<Appearance>;
    const a = { ...DEFAULT_APPEARANCE, ...raw };
    if (!['dark', 'light', 'system'].includes(a.theme)) a.theme = 'dark';
    if (a.palette !== 'custom' && !INTERFACE_PALETTES.some(p => p.id === a.palette)) a.palette = 'default';
    if (!isHexColor(a.background)) a.background = DEFAULT_APPEARANCE.background;
    if (!isHexColor(a.accent)) a.accent = DEFAULT_APPEARANCE.accent;
    if (!CHAT_FONTS.includes(a.chatFont)) a.chatFont = 15;
    if (!ZOOMS.includes(a.zoom)) a.zoom = 100;
    if (a.density !== 'compact') a.density = 'cozy';
    return a;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export const useAppearance = create<Appearance>(load);

const media = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: light)') : undefined;
let appliedColors: string[] = [];

function apply(a: Appearance) {
  const root = document.documentElement;
  let light = a.theme === 'light' || (a.theme === 'system' && !!media?.matches);
  // Remover também no reset e no alto contraste: as regras de acessibilidade do CSS prevalecem.
  for (const key of appliedColors) root.style.removeProperty(key);
  appliedColors = [];
  if (a.palette !== 'default' && !a.highContrast) {
    const preset = INTERFACE_PALETTES.find(p => p.id === a.palette);
    const colors = interfaceColors(preset ? (light ? preset.light : preset.dark) : a.background, preset?.accent ?? a.accent);
    light = colors.light;
    for (const [key, value] of Object.entries(colors.tokens)) root.style.setProperty(key, value);
    appliedColors = Object.keys(colors.tokens);
  }
  root.dataset.theme = light ? 'light' : 'dark';
  if (isSkinPalette(a.palette) && !a.highContrast) root.dataset.skin = a.palette;
  else delete root.dataset.skin;
  root.dataset.density = a.density;
  root.style.setProperty('--chat-font', `${a.chatFont}px`);
  root.toggleAttribute('data-zoomed', a.zoom !== 100);
  root.style.setProperty('--zoom', String(a.zoom / 100));
  root.toggleAttribute('data-reduce-motion', a.reduceMotion);
  root.toggleAttribute('data-high-contrast', a.highContrast);
  root.toggleAttribute('data-underline-links', a.underlineLinks);
  root.style.colorScheme = light ? 'light' : 'dark';
}

/** Tema Minecraft em uso: no chat, toda linha mostra o nome e quem chega "entrou no jogo". */
export const useBlockChat = () => useAppearance((a) => a.palette === 'minecraft' && !a.highContrast);

export function updateAppearance(patch: Partial<Appearance>) {
  useAppearance.setState(patch);
  writeLocal(KEY, JSON.stringify(useAppearance.getState()));
}

/** Como mostrar a troca de tema ou de cor (motion.ts põe a animação aqui). */
let reveal = (change: () => void) => change();
export function setReveal(fn: typeof reveal) {
  reveal = fn;
}

export function installAppearance() {
  apply(useAppearance.getState());
  useAppearance.subscribe((a, before) => {
    const look = !!before && (a.theme !== before.theme || a.palette !== before.palette || a.highContrast !== before.highContrast);
    if (look) reveal(() => apply(useAppearance.getState()));
    else apply(a);
  });
  media?.addEventListener?.('change', () => apply(useAppearance.getState()));
}

/** Escala atual da interface (1 = 100%). Posições fixas calculadas do mouse precisam dividir por ela. */
export function uiZoom(): number {
  return document.documentElement.hasAttribute('data-zoomed') ? useAppearance.getState().zoom / 100 : 1;
}
