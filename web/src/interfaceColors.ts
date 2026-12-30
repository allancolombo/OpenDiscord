/** Paletas locais: todas as superfícies compartilham o fundo e os mesmos níveis de contraste. */
type PaletteId = 'default' | 'midnight' | 'forest' | 'coffee' | 'rose' | 'graphite' | 'deadlock' | 'cs2' | 'valorant' | 'lol' | 'minecraft' | 'natal';
export interface PaletteOption {
  id: PaletteId;
  label: string;
  dark: string;
  light: string;
  accent: string;
  /** exclusiva do Turbo: além das cores, muda o desenho do app (data-skin no <html>) */
  turbo?: boolean;
  /** presente de data comemorativa: também muda o desenho, e só fica com quem resgatou (natalTheme.ts) */
  gift?: boolean;
}
export const INTERFACE_PALETTES: readonly PaletteOption[] = [
  { id: 'default', label: 'Concord', dark: '#181c25', light: '#ffffff', accent: '#10b4af' },
  { id: 'midnight', label: 'Meia-noite', dark: '#101c30', light: '#edf4ff', accent: '#719dff' },
  { id: 'forest', label: 'Floresta', dark: '#14251e', light: '#edf7ef', accent: '#55c895' },
  { id: 'coffee', label: 'Café', dark: '#29201c', light: '#fbf3e8', accent: '#dfa873' },
  { id: 'rose', label: 'Rosa', dark: '#2b1b26', light: '#fff0f5', accent: '#ee88ad' },
  { id: 'graphite', label: 'Grafite', dark: '#191919', light: '#f2f2f2', accent: '#b4b4b4' },
  { id: 'deadlock', label: 'Deadlock', dark: '#1d1715', light: '#ede3c9', accent: '#d8241c', turbo: true },
  { id: 'cs2', label: 'CS2', dark: '#1c1b18', light: '#efe6d3', accent: '#f0a02c', turbo: true },
  { id: 'valorant', label: 'Valorant', dark: '#0f1923', light: '#ece8e1', accent: '#ff4655', turbo: true },
  { id: 'lol', label: 'League of Legends', dark: '#06121f', light: '#ece5d3', accent: '#c8aa6e', turbo: true },
  { id: 'minecraft', label: 'Minecraft', dark: '#262626', light: '#c6c6c6', accent: '#5cb337', turbo: true },
  { id: 'natal', label: 'Natal', dark: '#14231d', light: '#fbf6ee', accent: '#d23b3f', gift: true },
];
export type InterfacePalette = PaletteId | 'custom';
export const isTurboPalette = (id: InterfacePalette) => INTERFACE_PALETTES.some(p => p.id === id && p.turbo);
/** Paletas que também mudam o desenho do app (data-skin). */
export const isSkinPalette = (id: InterfacePalette) => INTERFACE_PALETTES.some(p => p.id === id && (p.turbo || p.gift));
export const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value);
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export function mixColor(color: string, target: string, amount: number): string {
  const a = rgb(color), b = rgb(target);
  return '#' + a.map((v, i) => Math.round(v + (b[i]! - v) * amount).toString(16).padStart(2, '0')).join('');
}
const luminance = (color: string) => rgb(color).map(v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i]!, 0);
export function colorContrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function readable(color: string, background: string, minimum: number, toward: string) {
  for (let i = 0; i <= 100; i++) {
    const candidate = mixColor(color, toward, i / 100);
    if (colorContrast(candidate, background) >= minimum) return candidate;
  }
  return toward;
}
export function interfaceColors(background: string, accent: string) {
  const light = colorContrast('#000000', background) > colorContrast('#ffffff', background);
  const foreground = light ? '#000000' : '#ffffff';
  const safeSurface = (color: string) => colorContrast(color, foreground) >= 4.5 ? color : background;
  const surface = (amount: number) => safeSurface(mixColor(background, light ? '#000000' : '#ffffff', amount));
  const elev = surface(light ? 0.025 : 0.04);
  const input = surface(light ? 0.06 : 0.065);
  const rail = safeSurface(mixColor(background, '#000000', light ? 0.08 : 0.48));
  const side = safeSurface(mixColor(background, '#000000', light ? 0.035 : 0.23));
  const stage = safeSurface(mixColor(background, '#000000', light ? 0.12 : 0.55));
  const surfaces = [background, elev, input, rail, side, stage];
  const onAll = (color: string) => {
    for (let i = 0; i <= 100; i++) {
      const candidate = mixColor(color, foreground, i / 100);
      if (surfaces.every(bg => colorContrast(candidate, bg) >= 4.5)) return candidate;
    }
    return foreground;
  };
  const text = onAll(light ? '#11151c' : '#eef1f7');
  const secondary = onAll(mixColor(background, foreground, 0.65));
  const muted = onAll(mixColor(background, foreground, 0.5));
  const fill = readable(accent, '#ffffff', 4.5, '#000000');
  return { light, tokens: {
    '--bg-main': background, '--bg-rail': rail,
    '--bg-side': side, '--bg-stage': stage,
    '--bg-elev': elev, '--bg-input': input, '--bg-hover': `${foreground}0d`, '--bg-active': `${foreground}18`, '--border': `${foreground}26`,
    '--text': text, '--text-2': secondary, '--text-3': muted, '--msg-text': text,
    '--accent': onAll(accent), '--accent-fill': fill,
    '--accent-hover': mixColor(fill, '#000000', 0.15), '--accent-soft': `${accent}26`,
  } };
}
