/**
 * Peças comuns da arte das insígnias. Cada insígnia tem um estilo artístico próprio, desenhado em
 * SVG (viewBox 0 0 100 100), sem imagens de fora. Quem desenha recebe o tamanho em pixels e, nas de
 * nível, o nível (1 a 8) e as duas cores do nível. O cadeado (bloqueada), o cinza da bloqueada e o
 * aro dourado da primeira edição das datas ficam por conta de quem mostra (Badges.tsx).
 */
import { useId } from 'react';
import type { JSX } from 'react';

export interface ArtProps {
  size: number;
}

export interface TierArtProps extends ArtProps {
  /** 1 a 8. */
  tier: number;
  /** Cor clara do nível. */
  c1: string;
  /** Cor escura do nível. */
  c2: string;
}

export type Art = (p: ArtProps) => JSX.Element;
export type TierArt = (p: TierArtProps) => JSX.Element;

/** Prefixo único para os ids de gradiente, filtro e padrão de um desenho (a mesma insígnia aparece várias vezes na tela). */
export function useUid() {
  return `ba${useId().replace(/[^a-z0-9]/gi, '')}`;
}
