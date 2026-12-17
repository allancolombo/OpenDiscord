/**
 * LoL: retratos e splash dos campeões e cores do elo, para o visual Hextech (LolHextech.tsx).
 *
 * As imagens vêm do Data Dragon, o servidor público de imagens da Riot (ddragon.leagueoflegends.com,
 * liberado para projetos de fã). O app desktop manda o nome do campeão como o jogo mostra ("Lee Sin",
 * "Nunu e Willump", "Bardo"); o Data Dragon usa ids ("LeeSin", "Nunu", "Bard"). O índice nome → id sai
 * das listas de campeões em português e em inglês e fica guardado por uma semana no navegador.
 */
import { useEffect, useState } from 'react';

const DD = 'https://ddragon.leagueoflegends.com';
const KEY = 'concord.lol.champs.v1';
const WEEK = 7 * 24 * 60 * 60_000;
/** Depois de uma falha, tenta de novo só daqui a pouco. */
const RETRY = 5 * 60_000;

export type ChampIndex = { version: string; ids: Record<string, string> };
type ChampList = { data?: Record<string, { id: string; name: string }> };

/** "Kai'Sa" → "kaisa", "Nunu e Willump" → "nunuewillump", "Grão" → "grao". */
export const champKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Índice nome → id a partir das listas `champion.json` do Data Dragon (um idioma por lista). */
export function buildChampIndex(version: string, lists: ChampList[]): ChampIndex {
  const ids: Record<string, string> = {};
  for (const list of lists)
    for (const c of Object.values(list.data ?? {})) {
      ids[champKey(c.id)] = c.id;
      ids[champKey(c.name)] = c.id;
    }
  return { version, ids };
}

/** Id do Data Dragon para o nome do campeão; null sem índice ou nome desconhecido. */
export function champId(index: ChampIndex | null, name: string): string | null {
  if (!index || !name) return null;
  return index.ids[champKey(name)] ?? null;
}

/** Retrato quadrado (120 px). */
export const champIcon = (index: ChampIndex, id: string) => `${DD}/cdn/${index.version}/img/champion/${id}.png`;
/** Splash centralizado (para o topo do cartão). */
export const champSplash = (id: string) => `${DD}/cdn/img/champion/centered/${id}_0.jpg`;

// ---------------------------------------------------------------------------
// Elo

export type RankTier = { key: string; color: string; name: string; division: string; lp: string };

const TIERS: [string, string, string][] = [
  ['ferro', 'iron', '#8c7b73'],
  ['bronze', 'bronze', '#b8774f'],
  ['prata', 'silver', '#aab6c0'],
  ['ouro', 'gold', '#e0b45a'],
  ['platina', 'platinum', '#4cc3b0'],
  ['esmeralda', 'emerald', '#35c47a'],
  ['diamante', 'diamond', '#7d9bff'],
  ['mestre', 'master', '#c06ae8'],
  ['grao-mestre', 'grandmaster', '#ef5a5f'],
  ['desafiante', 'challenger', '#f4d77c'],
];

/** "Ouro II · 47 PdL" → { key: 'gold', name: 'Ouro', division: 'II', lp: '47 PdL' }; null sem elo. */
export function rankTier(rank: string): RankTier | null {
  const [head, lp = ''] = rank.split(' · ');
  const m = /^(.+?)(?:\s+(I{1,3}|IV))?$/.exec((head ?? '').trim());
  if (!m) return null;
  const name = m[1];
  const norm = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const t = TIERS.find(([pt]) => pt === norm);
  if (!t) return null;
  return { key: t[1], color: t[2], name, division: m[2] ?? '', lp: lp.trim() };
}

/** "Ranqueada Solo/Duo" → "Solo/Duo", "Ranqueada Flex" → "Flex"; o resto fica igual. */
export const shortMode = (mode: string) => mode.replace(/^Ranqueada\s+/i, '');

// ---------------------------------------------------------------------------
// Índice guardado no navegador

const store = typeof localStorage === 'undefined' ? null : localStorage;
let index: (ChampIndex & { at: number }) | null = (() => {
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
  if (!r.ok) throw new Error(`ddragon ${r.status}`);
  return (await r.json()) as T;
}

function refresh() {
  if (loading || Date.now() - failedAt < RETRY) return;
  if (index && Date.now() - index.at < WEEK) return;
  loading = true;
  void (async () => {
    try {
      const [version] = await getJson<string[]>(`${DD}/api/versions.json`);
      const lists = await Promise.all(['pt_BR', 'en_US'].map((l) => getJson<ChampList>(`${DD}/cdn/${version}/data/${l}/champion.json`)));
      index = { ...buildChampIndex(version, lists), at: Date.now() };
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

/** Índice dos campeões (null enquanto não chegou); atualiza sozinho uma vez por semana. */
export function useChampIndex(): ChampIndex | null {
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
