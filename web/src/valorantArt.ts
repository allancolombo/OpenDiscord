/**
 * Valorant: retratos dos agentes, faixa do mapa e ícone do elo, para o visual de cartaz do Valorant
 * (ValorantPoster.tsx).
 *
 * As imagens vêm do valorant-api.com, o acervo público da comunidade com a arte do jogo (liberado
 * para projetos de fã). O app desktop manda o nome do agente e do mapa como o jogo mostra em inglês
 * ("KAY/O", "Ascent"); o índice nome → id sai das listas de agentes e de mapas e fica guardado por
 * uma semana no navegador. O ícone do elo não precisa do índice: o endereço sai do número do elo.
 */
import { useEffect, useState } from 'react';

const API = 'https://valorant-api.com/v1';
const MEDIA = 'https://media.valorant-api.com';
/** Tabela de elos em uso desde o Episódio 5 (os ícones de Ferro 1 a Radiante). */
const TIER_SET = '03621f52-342b-cf4e-4f86-9350a49c6d04';
const KEY = 'concord.valorant.art.v1';
const WEEK = 7 * 24 * 60 * 60_000;
/** Depois de uma falha, tenta de novo só daqui a pouco. */
const RETRY = 5 * 60_000;

export type ValAgent = { id: string; /** cores do fundo do agente no jogo, "#rrggbb" */ colors: string[] };
export type ValIndex = { agents: Record<string, ValAgent>; maps: Record<string, string> };
type AgentList = { data?: { uuid: string; displayName: string; backgroundGradientColors?: string[] | null }[] };
type MapList = { data?: { uuid: string; displayName: string }[] };

/** "KAY/O" → "kayo", "Campo de treino" → "campodetreino". */
export const artKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** O app desktop chama o campo de treino em português; a lista de mapas, em inglês. */
const MAP_ALIASES: Record<string, string> = { campodetreino: 'therange' };

/** Índice nome → id a partir das listas de agentes e de mapas do valorant-api.com. */
export function buildValIndex(agents: AgentList, maps: MapList): ValIndex {
  const index: ValIndex = { agents: {}, maps: {} };
  for (const a of agents.data ?? [])
    index.agents[artKey(a.displayName)] = { id: a.uuid, colors: (a.backgroundGradientColors ?? []).map((c) => `#${c.slice(0, 6)}`) };
  // O primeiro com o nome fica (o campo de treino aparece duas vezes na lista).
  for (const m of maps.data ?? []) index.maps[artKey(m.displayName)] ??= m.uuid;
  return index;
}

/** Agente pelo nome que o jogo mostra; null sem índice ou se não conhecemos. */
export function agentArt(index: ValIndex | null, name: string): ValAgent | null {
  if (!index || !name) return null;
  return index.agents[artKey(name)] ?? null;
}

/** Id do mapa pelo nome que o jogo mostra; null sem índice ou se não conhecemos. */
export function mapId(index: ValIndex | null, name: string): string | null {
  if (!index || !name) return null;
  const key = artKey(name);
  return index.maps[MAP_ALIASES[key] ?? key] ?? null;
}

/** Rosto do agente (128×64, o retrato do placar de abates). */
export const agentIcon = (id: string) => `${MEDIA}/agents/${id}/killfeedportrait.png`;
/** Agente de corpo inteiro (fundo transparente). */
export const agentPortrait = (id: string) => `${MEDIA}/agents/${id}/fullportrait.png`;
/** Faixa do mapa (456×100). */
export const mapBanner = (id: string) => `${MEDIA}/maps/${id}/listviewicon.png`;

// ---------------------------------------------------------------------------
// Cores do cartão por agente, tiradas da ultimate de cada um

/** [cor principal, brilho] de cada agente, inspiradas na ultimate (nome em inglês, como no jogo). */
const ULT_COLORS: Record<string, [string, string]> = {
  astra: ['#b46cff', '#f2c14e'], // Cosmic Divide: parede roxa de estrelas com dourado
  breach: ['#ff9a3c', '#ffd27a'], // Rolling Thunder: terremoto laranja
  brimstone: ['#ff6a1f', '#ffb347'], // Orbital Strike: laser laranja do céu
  chamber: ['#e8c060', '#fff0b8'], // Tour de Force: o rifle dourado
  clove: ['#ff6fd0', '#9b6bff'], // Not Dead Yet: borboletas rosa e roxas
  cypher: ['#6fd3ff', '#e8f4ff'], // Neural Theft: o pulso azul que revela o time
  deadlock: ['#8ad8ff', '#e8f6ff'], // Annihilation: o casulo de nanofios branco e azul
  fade: ['#4fb3c9', '#26445a'], // Nightfall: a onda escura de pesadelo
  gekko: ['#b6f03a', '#ff5fc8'], // Thrash: a criatura verde-limão e rosa
  harbor: ['#1fc6c6', '#6fe9e0'], // Reckoning: a água azul-esverdeada
  iso: ['#8c5cff', '#c49bff'], // Kill Contract: a arena violeta
  jett: ['#9fe8ff', '#3fb6e6'], // Blade Storm: as facas de vento branco-azuladas
  kayo: ['#39c6ff', '#8be7ff'], // NULL/cmd: a descarga azul
  killjoy: ['#ffd23f', '#ffef8a'], // Lockdown: a cúpula amarela
  neon: ['#2fb8ff', '#f8f05a'], // Overdrive: raio azul e amarelo
  omen: ['#7a5cff', '#3a2a8f'], // From the Shadows: fumaça roxa e azul
  phoenix: ['#ff8a2a', '#ffcf4a'], // Run It Back: fogo laranja
  raze: ['#ffb020', '#ff5e3a'], // Showstopper: o foguete amarelo e laranja
  reyna: ['#c43cff', '#ff4fd8'], // Empress: roxo e magenta
  sage: ['#3fe0c5', '#8ef5e0'], // Resurrection: o jade da cura
  skye: ['#7fdc3c', '#c4f27a'], // Seekers: o verde da natureza
  sova: ['#3f8cff', '#8cc4ff'], // Hunter's Fury: os raios azuis
  tejo: ['#ff7a2f', '#ffc04d'], // Armageddon: a chuva de mísseis laranja
  viper: ['#5cf02a', '#b6ff5a'], // Viper's Pit: a nuvem verde tóxica
  vyse: ['#a36bff', '#d9d0ff'], // Steel Garden: o metal violeta e prata
  waylay: ['#ff7ac8', '#ffe27a'], // Convergent Paths: luz rosa e amarela
  yoru: ['#3b5bff', '#6fa0ff'], // Dimensional Drift: o azul da outra dimensão
};

/** Cores do Valorant (o vermelho do jogo), para quando não há agente. */
const DEFAULT_COLORS: [string, string] = ['#ff4655', '#ff8a7a'];

export type AgentTheme = { accent: string; glow: string; /** texto em cima da cor principal */ ink: string };

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** Luminância relativa (WCAG) de "#rrggbb". */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Clareia "#rrggbb" em direção ao branco (0 a 1). */
function lighten(hex: string, amount: number): string {
  return `#${rgb(hex)
    .map((c) => Math.round((c + (1 - c) * amount) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Cores do cartão para o agente: as da ultimate, se conhecemos; senão, a cor mais viva do fundo do
 * agente no jogo (agente novo); sem agente, o vermelho do Valorant.
 */
export function agentTheme(index: ValIndex | null, name: string): AgentTheme {
  let pair = ULT_COLORS[artKey(name ?? '')];
  if (!pair) {
    const colors = agentArt(index, name)?.colors ?? [];
    const best = [...colors].sort((a, b) => luminance(b) - luminance(a))[0];
    pair = best ? [luminance(best) < 0.18 ? lighten(best, 0.45) : best, colors.find((c) => c !== best) ?? best] : DEFAULT_COLORS;
  }
  const [accent, glow] = pair;
  // Texto escuro só nas cores claras (laranja, amarelo, verde, azul-claro); nas fortes, branco, como o
  // branco no vermelho do Valorant.
  return { accent, glow, ink: luminance(accent) > 0.3 ? '#0f1923' : '#ffffff' };
}

const TIERS = [
  ['ferro', 'Ferro', '#868986'],
  ['bronze', 'Bronze', '#a5855d'],
  ['prata', 'Prata', '#bbc2c2'],
  ['ouro', 'Ouro', '#eccf56'],
  ['platina', 'Platina', '#59a9b6'],
  ['diamante', 'Diamante', '#b489c4'],
  ['ascendente', 'Ascendente', '#6ae2af'],
  ['imortal', 'Imortal', '#bb3d65'],
] as const;

export type ValRank = { tier: number; name: string; division: number | null; color: string; icon: string };

/** "Ouro 2" → Ouro, divisão 2, elo 13 (o número do jogo), cor e ícone. "Radiante" não tem divisão. */
export function valRank(rank: string): ValRank | null {
  const m = /^\s*([^\d·]+?)\s*(\d)?\s*(?:·.*)?$/.exec(rank ?? '');
  if (!m) return null;
  const key = artKey(m[1]);
  const icon = (tier: number) => `${MEDIA}/competitivetiers/${TIER_SET}/${tier}/smallicon.png`;
  if (key === 'radiante') return { tier: 27, name: 'Radiante', division: null, color: '#ffffaa', icon: icon(27) };
  const i = TIERS.findIndex(([k]) => k === key);
  if (i < 0) return null;
  const division = m[2] ? Math.min(3, Math.max(1, Number(m[2]))) : 1;
  const tier = 3 + i * 3 + division - 1;
  return { tier, name: TIERS[i][1], division, color: TIERS[i][2], icon: icon(tier) };
}

// ---------------------------------------------------------------------------
// Índice guardado no navegador

const store = typeof localStorage === 'undefined' ? null : localStorage;
let index: (ValIndex & { at: number }) | null = (() => {
  try {
    return JSON.parse(store?.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
})();
let loading = false;
let failedAt = 0;
const subs = new Set<() => void>();

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`valorant-api ${r.status}`);
  return (await r.json()) as T;
}

function refresh() {
  if (loading || Date.now() - failedAt < RETRY) return;
  if (index && Date.now() - index.at < WEEK) return;
  loading = true;
  void (async () => {
    try {
      const [agents, maps] = await Promise.all([getJson<AgentList>(`${API}/agents?isPlayableCharacter=true`), getJson<MapList>(`${API}/maps`)]);
      index = { ...buildValIndex(agents, maps), at: Date.now() };
      try {
        store?.setItem(KEY, JSON.stringify(index));
      } catch {
        // sem espaço: fica só na memória
      }
      subs.forEach((fn) => fn());
    } catch {
      failedAt = Date.now();
    } finally {
      loading = false;
    }
  })();
}

/** Índice dos agentes e mapas (null enquanto não chegou); atualiza sozinho uma vez por semana. */
export function useValIndex(): ValIndex | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    subs.add(fn);
    refresh();
    return () => {
      subs.delete(fn);
    };
  }, []);
  return index;
}
