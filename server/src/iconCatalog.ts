/**
 * Catálogo de ícones para as insígnias (pelo conector do Claude): busca e baixa ícones das coleções
 * abertas do Iconify (api.iconify.design). Só as coleções de ICON_SETS, todas de licença livre; nas
 * CC BY o crédito é obrigatório, fica gravado na insígnia e aparece na tela dela. A busca leva só a
 * palavra pesquisada, nada das pessoas. O ícone baixado passa pelo mesmo filtro dos SVG desenhados
 * (svg.ts) e fica guardado no banco: a insígnia não depende do Iconify depois de criada.
 * ICONIFY_API troca o endereço (os testes usam um catálogo falso).
 */
import { HttpError } from './http.js';
import { checkSvg } from './svg.js';

const api = () => (process.env.ICONIFY_API ?? 'https://api.iconify.design').replace(/\/+$/, '');

export interface IconSet {
  name: string;
  license: string;
  /** crédito que a licença pede (null: não pede) */
  credit: string | null;
  /** para o Claude escolher a coleção */
  style: string;
}

/** Coleções liberadas (prefixo do Iconify → dados). */
export const ICON_SETS: Record<string, IconSet> = {
  'game-icons': {
    name: 'Game Icons',
    license: 'CC BY 3.0',
    credit: 'Game Icons (game-icons.net), licença CC BY 3.0',
    style: 'mais de 4 mil ícones de jogo e RPG (armas, monstros, poções, magia), preenchidos e detalhados',
  },
  tabler: { name: 'Tabler Icons', license: 'MIT', credit: null, style: 'traço fino, uso geral, mais de 5 mil' },
  lucide: { name: 'Lucide', license: 'ISC', credit: null, style: 'traço, uso geral (o estilo dos símbolos de hoje)' },
  ph: { name: 'Phosphor', license: 'MIT', credit: null, style: 'traço ou preenchido (sufixo -fill), uso geral' },
  'material-symbols': { name: 'Material Symbols', license: 'Apache 2.0', credit: null, style: 'preenchido ou contorno, uso geral' },
  mdi: { name: 'Material Design Icons', license: 'Apache 2.0', credit: null, style: 'preenchido, muitos objetos, bichos e símbolos' },
  ri: { name: 'Remix Icon', license: 'Apache 2.0', credit: null, style: 'traço ou preenchido (sufixo -fill), uso geral' },
};

const PART = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ID_RE = new RegExp(`^(${PART}):(${PART})$`);

export interface IconHit {
  id: string;
  set: string;
  name: string;
}

/** "game-icons:dragon-head" → coleção e nome (null se o formato não bate). */
export function parseIconId(id: string): IconHit | null {
  const m = ID_RE.exec(id.trim().toLowerCase());
  return m ? { id: `${m[1]}:${m[2]}`, set: m[1]!, name: m[2]! } : null;
}

/** Cache curto (1 h, até 500 entradas): a busca do painel vai a cada tecla e o catálogo muda pouco. */
const TTL = 3_600_000;
function lru<T>() {
  const map = new Map<string, { at: number; value: T }>();
  return {
    get(key: string): T | undefined {
      const hit = map.get(key);
      if (!hit || Date.now() - hit.at > TTL) return undefined;
      map.delete(key);
      map.set(key, hit);
      return hit.value;
    },
    set(key: string, value: T) {
      map.delete(key);
      map.set(key, { at: Date.now(), value });
      if (map.size > 500) map.delete(map.keys().next().value!);
    },
  };
}
const searchCache = lru<string[]>();
const previewCache = lru<string>();

async function get(path: string): Promise<Response> {
  const res = await fetch(api() + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: { 'User-Agent': 'Concord (busca de icones para insignias)' },
  }).catch(() => null);
  if (!res) throw new HttpError(502, 'Não consegui falar com o catálogo de ícones (Iconify).');
  return res;
}

/** Busca por palavra (em inglês acha mais) nas coleções liberadas, ou só numa delas. */
export async function searchIcons(query: string, opts: { set?: string; limit?: number } = {}): Promise<IconHit[]> {
  const words = query.trim();
  if (words.length < 2 || words.length > 60) throw new HttpError(400, 'Busque com 2 a 60 caracteres (em inglês acha mais: "dragon", "sword").');
  if (opts.set && !ICON_SETS[opts.set]) {
    throw new HttpError(400, `A coleção "${opts.set}" não está liberada. Use uma destas: ${Object.keys(ICON_SETS).join(', ')}.`);
  }
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 20), 1), 60);
  const prefixes = opts.set ?? Object.keys(ICON_SETS).join(',');
  const key = `${words.toLowerCase()}|${prefixes}`;
  let ids = searchCache.get(key);
  if (!ids) {
    // Pede sempre 64 (o Iconify devolve no mínimo 32) e corta aqui: o cache serve para qualquer quantidade.
    const res = await get(`/search?query=${encodeURIComponent(words)}&limit=64&prefixes=${prefixes}`);
    if (!res.ok) throw new HttpError(502, `O catálogo de ícones respondeu ${res.status}.`);
    const data = (await res.json().catch(() => null)) as { icons?: unknown } | null;
    ids = Array.isArray(data?.icons) ? data.icons.filter((x): x is string => typeof x === 'string') : [];
    searchCache.set(key, ids);
  }
  return ids
    .map(parseIconId)
    .filter((h): h is IconHit => !!h && !!ICON_SETS[h.set] && (!opts.set || h.set === opts.set))
    .slice(0, limit);
}

/** Baixa um ícone das coleções liberadas, já conferido. */
export async function fetchIcon(id: string): Promise<{ svg: Buffer; ref: string; credit: string | null }> {
  const hit = parseIconId(id);
  if (!hit) throw new HttpError(400, `Ícone inválido: "${id}". Use "colecao:nome" como veio de buscar_icone (ex.: "game-icons:dragon-head").`);
  const set = ICON_SETS[hit.set];
  if (!set) throw new HttpError(400, `A coleção "${hit.set}" não está liberada. Use uma destas: ${Object.keys(ICON_SETS).join(', ')}.`);
  const res = await get(`/${hit.set}/${hit.name}.svg`);
  if (res.status === 404) throw new HttpError(404, `Ícone "${hit.id}" não encontrado. Procure com buscar_icone.`);
  if (!res.ok) throw new HttpError(502, `O catálogo de ícones respondeu ${res.status}.`);
  const svg = checkSvg(await res.text());
  if (!svg.ok) throw new HttpError(502, `O ícone "${hit.id}" veio num formato que não aceito (${svg.error}).`);
  return { svg: svg.data, ref: hit.id, credit: set.credit };
}

type IconData = { body?: string; width?: number; height?: number; left?: number; top?: number };
type SetJson = IconData & {
  icons?: Record<string, IconData>;
  aliases?: Record<string, { parent: string; rotate?: number; hFlip?: boolean; vFlip?: boolean }>;
};

/**
 * Prévia (SVG pronto e conferido) de cada ícone, para o catálogo do painel: um pedido por coleção
 * (/<coleção>.json?icons=a,b,c) em vez de um por ícone. O que não vier fica de fora.
 */
export async function iconPreviews(hits: IconHit[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const bySet = new Map<string, string[]>();
  for (const h of hits) {
    const cached = previewCache.get(h.id);
    if (cached) out.set(h.id, cached);
    else if (ICON_SETS[h.set]) bySet.set(h.set, [...(bySet.get(h.set) ?? []), h.name]);
  }
  await Promise.all(
    [...bySet].map(async ([set, names]) => {
      const res = await get(`/${set}.json?icons=${names.join(',')}`).catch(() => null);
      if (!res?.ok) return;
      const data = (await res.json().catch(() => null)) as SetJson | null;
      if (!data?.icons) return;
      for (const name of names) {
        let icon = data.icons[name];
        const alias = data.aliases?.[name];
        // Apelido de outro ícone (sem girar nem espelhar): usa o desenho do original.
        if (!icon && alias && !alias.rotate && !alias.hFlip && !alias.vFlip) icon = data.icons[alias.parent];
        if (!icon?.body) continue;
        const [l, t] = [icon.left ?? data.left ?? 0, icon.top ?? data.top ?? 0];
        const [w, h] = [icon.width ?? data.width ?? 16, icon.height ?? data.height ?? 16];
        const svg = checkSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${l} ${t} ${w} ${h}">${icon.body}</svg>`);
        if (!svg.ok) continue;
        const text = svg.data.toString('utf8');
        previewCache.set(`${set}:${name}`, text);
        out.set(`${set}:${name}`, text);
      }
    }),
  );
  return out;
}

/** As coleções liberadas, para o painel e para o Claude. */
export const iconSets = () => Object.entries(ICON_SETS).map(([id, s]) => ({ id, ...s }));
