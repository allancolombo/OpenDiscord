/**
 * Dados de emoji (Unicode/CLDR via emojibase-data, licença MIT), carregados sob demanda
 * para não pesar no carregamento inicial do app.
 */

export interface EmojiEntry {
  /** emoji sem tom de pele */
  unicode: string;
  label: string;
  group: number;
  order: number;
  /** tom 1..5 -> emoji */
  skins: string[] | null;
  shortcodes: string[];
  /** texto normalizado usado na busca */
  search: string;
}

export interface EmojiGroup {
  id: number;
  label: string;
  emojis: EmojiEntry[];
}

export interface EmojiData {
  groups: EmojiGroup[];
  byShortcode: Map<string, EmojiEntry>;
  byUnicode: Map<string, EmojiEntry>;
  all: EmojiEntry[];
}

/** Grupo "componentes" (só modificadores de tom e cabelo): fica de fora do painel. */
const COMPONENT_GROUP = 2;

export const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

let promise: Promise<EmojiData> | null = null;
let loaded: EmojiData | null = null;

export const emojiDataSync = () => loaded;

export function loadEmojiData(): Promise<EmojiData> {
  promise ??= (async () => {
    const [compact, messages, ptCodes, enCodes] = await Promise.all([
      import('emojibase-data/pt/data.json'),
      import('emojibase-data/pt/messages.json'),
      import('emojibase-data/pt/shortcodes/cldr.json'),
      import('emojibase-data/en/shortcodes/emojibase.json'),
    ]);
    const codesFor = (hex: string): string[] => {
      const out: string[] = [];
      for (const src of [ptCodes.default, enCodes.default] as Record<string, string | string[]>[]) {
        const v = src[hex];
        if (Array.isArray(v)) out.push(...v);
        else if (v) out.push(v);
      }
      return [...new Set(out.map(normalize))];
    };

    const maxVersion = supportedEmojiVersion();
    const all: EmojiEntry[] = [];
    for (const e of compact.default) {
      if (e.group === undefined || e.group === COMPONENT_GROUP || e.order === undefined) continue;
      if (e.version > maxVersion) continue;
      const shortcodes = codesFor(e.hexcode);
      all.push({
        unicode: e.emoji,
        label: e.label,
        group: e.group,
        order: e.order,
        skins: e.skins && e.skins.length >= 5 ? e.skins.slice(0, 5).map((s) => s.emoji) : null,
        shortcodes,
        search: normalize([e.label, ...(e.tags ?? []), ...shortcodes].join(' ')),
      });
    }
    all.sort((a, b) => a.order - b.order);

    const groups: EmojiGroup[] = messages.default.groups
      .filter((g) => g.order !== COMPONENT_GROUP)
      .map((g) => ({
        id: g.order,
        label: g.message.charAt(0).toUpperCase() + g.message.slice(1),
        emojis: all.filter((e) => e.group === g.order),
      }))
      .filter((g) => g.emojis.length > 0);

    const byShortcode = new Map<string, EmojiEntry>();
    const byUnicode = new Map<string, EmojiEntry>();
    for (const e of all) {
      byUnicode.set(e.unicode, e);
      for (const c of e.shortcodes) if (!byShortcode.has(c)) byShortcode.set(c, e);
    }
    loaded = { groups, byShortcode, byUnicode, all };
    return loaded;
  })();
  return promise;
}

// ---------------------------------------------------------------------------
// Suporte do sistema: emojis novos aparecem como quadradinhos em sistemas antigos
// ---------------------------------------------------------------------------

/** Um emoji de cada versão do padrão, da mais nova para a mais antiga. */
const VERSION_PROBES: [number, string][] = [
  [16, '\u{1FAE9}'],
  [15.1, '\u{1F642}\u200D\u2194\uFE0F'],
  [15, '\u{1FAE8}'],
  [14, '\u{1FAE0}'],
  [13.1, '\u2764\uFE0F\u200D\u{1F525}'],
  [13, '\u{1F972}'],
  [12, '\u{1F971}'],
  [11, '\u{1F970}'],
];

function supportedEmojiVersion(): number {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 40;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 99;
  ctx.font = '32px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  ctx.textBaseline = 'top';
  const base = ctx.measureText('\u{1F600}').width;
  const renders = (emoji: string) => {
    // Sequência não suportada vira dois desenhos lado a lado (mais larga que um emoji).
    if (ctx.measureText(emoji).width > base * 1.4) return false;
    ctx.clearRect(0, 0, 40, 40);
    ctx.fillText(emoji, 0, 0);
    // Quadradinho de caractere ausente é monocromático; emoji de verdade é colorido.
    const px = ctx.getImageData(0, 0, 40, 40).data;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3]! > 0 && (Math.abs(px[i]! - px[i + 1]!) > 20 || Math.abs(px[i + 1]! - px[i + 2]!) > 20)) return true;
    }
    return false;
  };
  for (const [version, probe] of VERSION_PROBES) if (renders(probe)) return version;
  return 10;
}

/** Busca simples: primeiro quem tem código curto começando pelo termo, depois quem contém o termo. */
export function searchEmoji(data: EmojiData, query: string, limit = 120): EmojiEntry[] {
  const q = normalize(query.trim().replace(/^:|:$/g, ''));
  if (!q) return [];
  const starts: EmojiEntry[] = [];
  const contains: EmojiEntry[] = [];
  for (const e of data.all) {
    if (e.shortcodes.some((c) => c.startsWith(q))) starts.push(e);
    else if (e.search.includes(q)) contains.push(e);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Preferências locais: tom de pele e recentes
// ---------------------------------------------------------------------------

const SKIN_KEY = 'opendiscord.emoji.skin';
const RECENT_KEY = 'opendiscord.emoji.recent';
const MAX_RECENT = 24;

/** 0 = padrão (sem tom), 1..5 = do mais claro ao mais escuro */
export function getSkinTone(): number {
  const n = Number(localStorage.getItem(SKIN_KEY));
  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 0;
}

export function setSkinTone(tone: number) {
  localStorage.setItem(SKIN_KEY, String(tone));
}

export const withSkin = (e: EmojiEntry, tone: number) => (tone > 0 && e.skins ? e.skins[tone - 1]! : e.unicode);

export function getRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** Guarda o emoji base (sem tom) para o recente seguir o tom escolhido depois. */
export function pushRecent(unicode: string) {
  const list = [unicode, ...getRecent().filter((x) => x !== unicode)].slice(0, MAX_RECENT);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

/** Volta um emoji com tom para o emoji base, se existir. */
export function baseEmoji(data: EmojiData, unicode: string): EmojiEntry | undefined {
  const direct = data.byUnicode.get(unicode);
  if (direct) return direct;
  return data.all.find((e) => e.skins?.includes(unicode));
}
