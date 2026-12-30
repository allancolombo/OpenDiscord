/**
 * U9: personalização do perfil. Opções (espelho de server/src/profileStyle.ts: mude as duas juntas)
 * e as peças do cartão que usam elas: foto com decoração, nome estilizado, efeito e tema.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Zap } from 'lucide-react';
import type { ProfileStyle } from '../types';
import { cls } from '../util';
import { useAppearance } from '../appearance';
import { hasParticles, runParticles } from '../profileFx';
import { Avatar } from './Avatar';
import { customId, ensureFont, fontFamilyOf, loadProfileItems, useProfileItems } from '../profileItems';

export const EMPTY_STYLE: ProfileStyle = {
  theme: null,
  decoration: null,
  effect: null,
  nameFont: null,
  nameColor: null,
  nameEffect: null,
  hiddenBadges: [],
};

/**
 * Jogos com integração no Concord e o mundo de blocos (desenho nosso). O mesmo id vale para a moldura, o efeito do cartão e o efeito do
 * nome; o editor aplica o conjunto inteiro, com as cores, num clique.
 */
export const GAME_SETS: { id: string; label: string; theme: { primary: string; accent: string }; turbo: true }[] = [
  { id: 'lol', label: 'LoL', theme: { primary: '#0b4a5c', accent: '#03101c' }, turbo: true },
  { id: 'valorant', label: 'Valorant', theme: { primary: '#a3222f', accent: '#0f1923' }, turbo: true },
  { id: 'cs2', label: 'CS2', theme: { primary: '#a8762a', accent: '#1b1a17' }, turbo: true },
  { id: 'deadlock', label: 'Deadlock', theme: { primary: '#2f5a4b', accent: '#15100b' }, turbo: true },
  { id: 'blocos', label: 'Blocos', theme: { primary: '#4f86cf', accent: '#1d2433' }, turbo: true },
];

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
  { id: 'sakura', label: 'Cerejeira', turbo: true },
  { id: 'borboletas', label: 'Borboletas', turbo: true },
  { id: 'coroa', label: 'Coroa', turbo: true },
  { id: 'fones', label: 'Fones', turbo: true },
  { id: 'gatinho', label: 'Gatinho', turbo: true },
  { id: 'dragao', label: 'Dragão', turbo: true },
  { id: 'portal', label: 'Portal', turbo: true },
  { id: 'olhos', label: 'Vigília', turbo: true },
  { id: 'anjo', label: 'Anjo', turbo: true },
  { id: 'demonio', label: 'Demônio', turbo: true },
  { id: 'oceano', label: 'Oceano', turbo: true },
  { id: 'fantasmas', label: 'Assombrada', turbo: true },
  { id: 'espinhos', label: 'Espinhos', turbo: true },
  { id: 'pixel', label: 'Pixel', turbo: true },
  { id: 'coracao', label: 'Coração', turbo: true },
  ...GAME_SETS,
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
  { id: 'chuva', label: 'Tempestade', turbo: true },
  { id: 'coracoes', label: 'Corações', turbo: true },
  { id: 'folhas', label: 'Outono', turbo: true },
  { id: 'jardim', label: 'Jardim', turbo: true },
  { id: 'fogos', label: 'Fogos', turbo: true },
  { id: 'galaxia', label: 'Galáxia', turbo: true },
  { id: 'olhos', label: 'Vigília', turbo: true },
  { id: 'vhs', label: 'Fita VHS', turbo: true },
  ...GAME_SETS,
];

/** Efeitos animados do nome (espelho de NAME_EFFECTS no servidor). Vale no lugar da cor do nome. */
export const NAME_EFFECTS: { id: string; label: string; turbo?: true }[] = [
  { id: 'chamas', label: 'Chamas', turbo: true },
  { id: 'dourado', label: 'Dourado', turbo: true },
  { id: 'arcoiris', label: 'Arco-íris', turbo: true },
  { id: 'congelado', label: 'Congelado', turbo: true },
  { id: 'holografico', label: 'Holográfico', turbo: true },
  { id: 'cosmico', label: 'Cósmico', turbo: true },
  { id: 'tubo', label: 'Letreiro neon', turbo: true },
  { id: 'falha', label: 'Falha', turbo: true },
  ...GAME_SETS,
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
  { primary: '#8f1328', accent: '#12060a', label: 'Sangue' },
  { primary: '#d15a94', accent: '#5a2a5e', label: 'Cerejeira' },
  { primary: '#1b9aa8', accent: '#3b1c6b', label: 'Neon' },
  { primary: '#3a3f9e', accent: '#0b0a1f', label: 'Galáxia' },
  { primary: '#e0762b', accent: '#5a1030', label: 'Vulcão' },
  { primary: '#4f8fc9', accent: '#1b2f4a', label: 'Geleira' },
  { primary: '#6b7f3a', accent: '#2b1d10', label: 'Outono' },
  { primary: '#f0d9e8', accent: '#cfe3f7', label: 'Algodão-doce' },
];

/** Degradês prontos para o nome. */
export const NAME_GRADIENTS: { from: string; to: string }[] = [
  { from: '#10b4af', to: '#7c5cff' },
  { from: '#ff7a59', to: '#ffd166' },
  { from: '#f15bb5', to: '#9b5de5' },
  { from: '#00f5d4', to: '#00bbf9' },
  { from: '#c6ff4a', to: '#2ec4b6' },
  { from: '#ffffff', to: '#9aa6b8' },
  { from: '#ff4d4d', to: '#8a0f2c' },
  { from: '#ffb3d9', to: '#b8c7ff' },
  { from: '#ffd84d', to: '#ff5c1a' },
  { from: '#5b8cff', to: '#ff5ce1' },
  { from: '#8cffc1', to: '#3a9bff' },
  { from: '#e8d3ff', to: '#8a5cff' },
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

const nameEffectOf = (style: ProfileStyle | null | undefined) => NAME_EFFECTS.find((e) => e.id === style?.nameEffect)?.id ?? null;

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
  if (nameEffectOf(style)) {
    // O efeito pinta o nome; Letreiro neon e Falha usam a cor escolhida.
    Object.assign(out, { '--nm1': c?.from ?? '#00e5ff', '--nm2': c?.to ?? (c ? c.from : '#ff2bd6') });
  } else if (c?.to) {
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
  const fx = nameEffectOf(style);
  return (
    <span
      className={cls('styled-name', style?.nameFont && `font-${style.nameFont}`, fx && `name-fx nfx-${fx}`, className)}
      style={nameCss(style)}
      data-text={fx === 'falha' && typeof children === 'string' ? children : undefined}
    >
      {children}
    </span>
  );
}

type AvatarProps = Parameters<typeof Avatar>[0];

const MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const watchMotion = (cb: () => void) => {
  const media = window.matchMedia(MOTION_QUERY);
  media.addEventListener('change', cb);
  return () => media.removeEventListener('change', cb);
};
/** A pessoa pediu menos movimento, no app ou no sistema. */
function useCalm(): boolean {
  const app = useAppearance((a) => a.reduceMotion);
  const system = useSyncExternalStore(watchMotion, () => window.matchMedia(MOTION_QUERY).matches);
  return app || system;
}

const DECO_FILES = import.meta.glob<string>('../assets/perfil/molduras/*.webp', { eager: true, query: '?url', import: 'default' });
/** Imagem da moldura que vem no app (animada ou parada); null se não existe. */
export const decorationArt = (id: string, still = false): string | null =>
  DECO_FILES[`../assets/perfil/molduras/${id}${still ? '-parado' : ''}.webp`] ?? null;

/** Foto com a decoração escolhida (moldura animada em volta). `still`: parada, para as miniaturas. */
export function DecoratedAvatar({ decoration, still, ...props }: AvatarProps & { decoration?: string | null; still?: boolean }) {
  const calm = useCalm();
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
  const art = decoration ? decorationArt(decoration, still || calm) : null;
  if (!art) return avatar;
  return (
    <span className="deco deco-art" style={{ '--deco-size': `${size}px` } as CSSProperties}>
      {avatar}
      <img className="deco-anim" src={art} alt="" aria-hidden draggable={false} decoding="async" />
    </span>
  );
}

/** Partes do cenário (<b>, em profileFx.css) de cada efeito; as partículas ficam em profileFx.ts. */
const SCENES: Record<string, number> = { estrelas: 3, neve: 1, brilho: 2, vagalumes: 1, petalas: 1, boreal: 2, faiscas: 2, chuva: 3, coracoes: 1, folhas: 1, jardim: 1, galaxia: 2, olhos: 1, vhs: 5, lol: 5, valorant: 3, cs2: 2, deadlock: 3, blocos: 2 };

function Particles({ effect, moving }: { effect: string; moving: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? runParticles(ref.current, effect, moving) : undefined), [effect, moving]);
  return <canvas ref={ref} />;
}

/** Animação por cima do cartão (não pega cliques; parada para quem pede menos movimento). */
export function ProfileEffect({ effect, still }: { effect: string | null | undefined; still?: boolean }) {
  const calm = useCalm();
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
  if (!effect || !EFFECTS.some((e) => e.id === effect)) return null;
  return (
    <div className={cls('pf-effect', `pf-${effect}`, calm && 'calm', still && 'still')} aria-hidden>
      {Array.from({ length: SCENES[effect] ?? 0 }, (_, i) => (
        <b key={i} className={`c${i + 1}`} />
      ))}
      {hasParticles(effect) && <Particles effect={effect} moving={!calm && !still} />}
    </div>
  );
}
