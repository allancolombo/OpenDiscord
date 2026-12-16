/**
 * U9: personalização do perfil. Opções (espelho de server/src/profileStyle.ts: mude as duas juntas)
 * e as peças do cartão que usam elas: foto com decoração, nome estilizado, efeito e tema.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import { Zap } from 'lucide-react';
import type { ProfileStyle } from '../types';
import { cls } from '../util';
import { Avatar } from './Avatar';
import { customId, ensureFont, fontFamilyOf, loadProfileItems, useProfileItems } from '../profileItems';

export const EMPTY_STYLE: ProfileStyle = {
  theme: null,
  decoration: null,
  effect: null,
  nameFont: null,
  nameColor: null,
  hiddenBadges: [],
};

/** `turbo`: só quem tem Turbo aplica (espelho de TURBO_BUILTINS em server/src/profileStyle.ts). */
export const DECORATIONS: { id: string; label: string; turbo?: true }[] = [
  { id: 'aurora', label: 'Aurora' },
  { id: 'brasa', label: 'Brasa' },
  { id: 'gelo', label: 'Gelo' },
  { id: 'ouro', label: 'Ouro' },
  { id: 'neon', label: 'Neon' },
  { id: 'orbita', label: 'Órbita' },
  { id: 'relampago', label: 'Relâmpago', turbo: true },
  { id: 'prisma', label: 'Prisma', turbo: true },
  { id: 'cometa', label: 'Cometa', turbo: true },
];

export const EFFECTS: { id: string; label: string; turbo?: true }[] = [
  { id: 'estrelas', label: 'Estrelas' },
  { id: 'neve', label: 'Neve' },
  { id: 'brilho', label: 'Brilho' },
  { id: 'bolhas', label: 'Bolhas' },
  { id: 'vagalumes', label: 'Vaga-lumes' },
  { id: 'confete', label: 'Confete', turbo: true },
  { id: 'petalas', label: 'Pétalas', turbo: true },
  { id: 'boreal', label: 'Aurora boreal', turbo: true },
  { id: 'faiscas', label: 'Faíscas', turbo: true },
];

/**
 * Fontes do sistema (nada baixado): cada uma lista a do Windows, a do Mac e a do Android, para quem
 * não tiver a primeira. Ajustes de tamanho e brilho ficam em `.styled-name.font-<id>` (styles.css).
 * As `turbo` são só de quem tem Turbo (espelho de TURBO_BUILTINS no servidor).
 */
export const NAME_FONTS: { id: string | null; label: string; family?: string; turbo?: true }[] = [
  { id: null, label: 'Padrão' },
  { id: 'serifa', label: 'Serifada', family: "Georgia, 'Times New Roman', serif" },
  { id: 'elegante', label: 'Elegante', family: "'Palatino Linotype', 'Book Antiqua', Palatino, serif" },
  { id: 'classica', label: 'Clássica', family: "Didot, 'Bodoni 72', 'Bodoni MT', Constantia, 'Noto Serif Display', serif" },
  { id: 'arredondada', label: 'Arredondada', family: "'Trebuchet MS', 'Segoe UI Rounded', Verdana, sans-serif" },
  { id: 'moderna', label: 'Moderna', family: "Bahnschrift, 'DIN Alternate', 'Avenir Next', Futura, Roboto, sans-serif" },
  {
    id: 'condensada',
    label: 'Condensada',
    family: "'Bahnschrift Condensed', Bahnschrift, 'Arial Narrow', 'Avenir Next Condensed', 'Roboto Condensed', sans-serif-condensed, sans-serif",
  },
  { id: 'mono', label: 'Máquina', family: 'var(--mono)' },
  { id: 'datilografia', label: 'Datilografia', family: "'American Typewriter', 'Courier New', 'Cutive Mono', serif-monospace, monospace" },
  { id: 'manuscrita', label: 'Manuscrita', family: "'Segoe Script', 'Brush Script MT', 'Comic Sans MS', cursive" },
  { id: 'caneta', label: 'Caneta', family: "'Segoe Print', 'Bradley Hand', Noteworthy, 'Comic Neue', casual, cursive" },
  { id: 'giz', label: 'Giz', family: "'Ink Free', 'Chalkboard SE', Chalkduster, casual, cursive" },
  { id: 'gibi', label: 'Gibi', family: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', casual, cursive" },
  { id: 'impacto', label: 'Pôster', family: "Impact, 'Arial Black', 'Segoe UI Black', sans-serif" },
  { id: 'caligrafia', label: 'Caligrafia', family: "Gabriola, 'Snell Roundhand', 'Apple Chancery', 'Dancing Script', cursive", turbo: true },
  { id: 'versalete', label: 'Versalete', family: "Copperplate, 'Copperplate Gothic Bold', Constantia, Georgia, serif", turbo: true },
  { id: 'letreiro', label: 'Letreiro', family: "'Segoe UI', 'Avenir Next', Roboto, system-ui, sans-serif", turbo: true },
];

/** Combinações prontas de tema (em cima, embaixo). */
export const THEME_PRESETS: { primary: string; accent: string; label: string }[] = [
  { primary: '#1d6f6c', accent: '#0f2a33', label: 'Lagoa' },
  { primary: '#6a3fa0', accent: '#1c1236', label: 'Noite roxa' },
  { primary: '#b5532b', accent: '#2b1410', label: 'Pôr do sol' },
  { primary: '#2f5fb3', accent: '#101b33', label: 'Oceano' },
  { primary: '#3e7a3a', accent: '#13240f', label: 'Mata' },
  { primary: '#a83262', accent: '#2a0f1d', label: 'Cereja' },
  { primary: '#5b5f6b', accent: '#16171b', label: 'Grafite' },
  { primary: '#c79a2c', accent: '#2a2008', label: 'Dourado' },
];

/** Degradês prontos para o nome. */
export const NAME_GRADIENTS: { from: string; to: string }[] = [
  { from: '#10b4af', to: '#7c5cff' },
  { from: '#ff7a59', to: '#ffd166' },
  { from: '#f15bb5', to: '#9b5de5' },
  { from: '#00f5d4', to: '#00bbf9' },
  { from: '#c6ff4a', to: '#2ec4b6' },
  { from: '#ffffff', to: '#9aa6b8' },
];

/** Luminância relativa (0 = preto, 1 = branco) de "#rrggbb". */
function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** Cores do cartão com foto do tema e sem cores escolhidas: um véu escuro neutro por cima da foto. */
const IMAGE_ONLY_THEME = { primary: '#2b2d33', accent: '#111214' };

/**
 * Classe e variáveis do cartão com tema. Tema claro (as duas cores claras) usa texto escuro;
 * o resto, texto claro — o cartão escurece um pouco o tema para o texto ser lido. Com a foto do
 * tema (Turbo), ela fica no fundo e as cores viram um véu por cima dela.
 */
export function themeProps(
  style: ProfileStyle | null | undefined,
  imageUrl?: string | null,
): { themed: boolean; className: string; style: CSSProperties } {
  const t = style?.theme ?? (imageUrl ? IMAGE_ONLY_THEME : null);
  if (!t) return { themed: false, className: '', style: {} };
  const light = (luminance(t.primary) + luminance(t.accent)) / 2 > 0.45;
  return {
    themed: true,
    className: cls('themed', light ? 'tone-light' : 'tone-dark', imageUrl && 'has-bg'),
    style: {
      '--pf-primary': t.primary,
      '--pf-accent': t.accent,
      ...(imageUrl ? { '--pf-bg': `url("${imageUrl}")` } : {}),
    } as CSSProperties,
  };
}

/**
 * Fundo do banner. A imagem do banner vale sempre. Sem ela, com tema o banner acompanha o tema: a
 * cor de cima (a cor própria do banner fica guardada e volta sem tema) ou, com a foto do tema, nada
 * (a foto aparece também ali, o cartão fica inteiro com ela).
 */
export function bannerBackground(
  profile: { bannerUrl: string | null; bannerColor: string | null; themeImageUrl?: string | null } | null | undefined,
  style: ProfileStyle | null | undefined,
): string {
  if (profile?.bannerUrl) return `center / cover no-repeat url("${profile.bannerUrl}")`;
  if (profile?.themeImageUrl) return 'transparent';
  if (style?.theme) return style.theme.primary;
  return profile?.bannerColor ?? '#59406a';
}

/** O banner fica transparente (a foto do tema aparece por trás dele): sem a linha de baixo do Turbo. */
export function bannerSeeThrough(profile: { bannerUrl: string | null; themeImageUrl?: string | null } | null | undefined): boolean {
  return !profile?.bannerUrl && !!profile?.themeImageUrl;
}

/** Fonte e cor do nome. */
export function nameCss(style: ProfileStyle | null | undefined): CSSProperties {
  const out: CSSProperties = {};
  const custom = customId(style?.nameFont);
  if (custom) {
    // Catálogo ainda não veio (cartão de outra pessoa): busca; a fonte entra quando chegar.
    if (!useProfileItems.getState().loaded) void loadProfileItems();
    ensureFont(custom);
    out.fontFamily = fontFamilyOf(custom);
  } else {
    const font = NAME_FONTS.find((f) => f.id && f.id === style?.nameFont);
    if (font?.family) out.fontFamily = font.family;
  }
  const c = style?.nameColor;
  if (c?.to) {
    out.backgroundImage = `linear-gradient(90deg, ${c.from}, ${c.to})`;
    out.WebkitBackgroundClip = 'text';
    out.backgroundClip = 'text';
    out.color = 'transparent';
  } else if (c) {
    out.color = c.from;
  }
  return out;
}

/**
 * Imagem que aparece suave quando chega. Se já estava pronta (pré-carregada), entra direto, sem
 * esmaecer a cada abertura do cartão.
 */
export function FadeImg({ src, className }: { src: string; className?: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [instant, setInstant] = useState(false);
  return (
    <img
      key={src}
      className={cls('fade-img', className, shown === src && 'in', instant && 'instant')}
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      ref={(el) => {
        // Já decodificada no cache: mostra no mesmo quadro.
        if (el?.complete && el.naturalWidth > 0 && shown !== src) {
          setInstant(true);
          setShown(src);
        }
      }}
      onLoad={() => setShown(src)}
    />
  );
}

/** Selo ao lado do nome de quem tem Turbo. */
export function TurboChip() {
  return (
    <span className="turbo-chip" title="Concord Turbo">
      <Zap size={11} strokeWidth={2.6} aria-hidden /> Turbo
    </span>
  );
}

export function StyledName({ style, children, className }: { style: ProfileStyle | null | undefined; children: ReactNode; className?: string }) {
  return (
    <span className={cls('styled-name', style?.nameFont && `font-${style.nameFont}`, className)} style={nameCss(style)}>
      {children}
    </span>
  );
}

type AvatarProps = Parameters<typeof Avatar>[0];

/** Foto com a decoração escolhida (moldura animada em volta). */
export function DecoratedAvatar({ decoration, ...props }: AvatarProps & { decoration?: string | null }) {
  const avatar = <Avatar {...props} />;
  const size = props.size ?? 32;
  // Decoração enviada pelo superadmin: imagem por cima da foto, um pouco maior que ela.
  const customDeco = useProfileItems((s) => {
    const id = customId(decoration);
    return id ? s.items.find((i) => i.id === id && i.kind === 'decoration') : undefined;
  });
  if (customId(decoration) && !useProfileItems.getState().loaded) void loadProfileItems();
  if (customDeco?.url) {
    return (
      <span className="deco deco-custom" style={{ '--deco-size': `${size}px` } as CSSProperties}>
        {avatar}
        <img className="deco-img" src={customDeco.url} alt="" aria-hidden draggable={false} />
      </span>
    );
  }
  if (!decoration || !DECORATIONS.some((d) => d.id === decoration)) return avatar;
  return (
    <span className={cls('deco', `deco-${decoration}`)} style={{ '--deco-size': `${size}px` } as CSSProperties}>
      {avatar}
      <span className="deco-ring" aria-hidden />
      {(decoration === 'orbita' || decoration === 'relampago') && (
        <span className="deco-orbit" aria-hidden>
          <i />
        </span>
      )}
    </span>
  );
}

/** Número "aleatório" fixo por posição: as partículas não pulam a cada nova renderização. */
const seeded = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const PARTICLES: Record<string, number> = { estrelas: 22, neve: 26, brilho: 2, bolhas: 14, vagalumes: 12, confete: 28, petalas: 14, boreal: 3, faiscas: 20 };

/** Animação por cima do cartão (não pega cliques; parada para quem pede menos movimento). */
export function ProfileEffect({ effect }: { effect: string | null | undefined }) {
  const custom = useProfileItems((s) => {
    const id = customId(effect);
    return id ? s.items.find((i) => i.id === id && i.kind === 'effect') : undefined;
  });
  if (customId(effect) && !useProfileItems.getState().loaded) void loadProfileItems();
  if (custom?.url) {
    return (
      <div className="pf-effect pf-custom" aria-hidden>
        <img src={custom.url} alt="" draggable={false} />
      </div>
    );
  }
  if (!effect || !PARTICLES[effect]) return null;
  return (
    <div className={cls('pf-effect', `pf-${effect}`)} aria-hidden>
      {Array.from({ length: PARTICLES[effect] }, (_, i) => (
        <i
          key={i}
          style={
            {
              '--x': `${(seeded(i, 1) * 100).toFixed(1)}%`,
              '--y': `${(seeded(i, 2) * 100).toFixed(1)}%`,
              '--d': `${(3 + seeded(i, 3) * 5).toFixed(2)}s`,
              '--delay': `${(-seeded(i, 4) * 8).toFixed(2)}s`,
              '--s': (0.6 + seeded(i, 5) * 0.9).toFixed(2),
              // cor (confete) e lado do balanço (pétalas)
              '--h': Math.round(seeded(i, 6) * 360),
              '--sway': seeded(i, 7) > 0.5 ? 1 : -1,
              '--i': i,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
