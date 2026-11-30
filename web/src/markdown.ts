/**
 * Formatação das mensagens (M6). Parser próprio, pequeno, que gera elementos React
 * (nunca HTML cru). Sintaxe:
 *
 *   blocos   ```linguagem … ```   # título   ## título   ### título
 *            > citação   >>> citação até o fim   - item   * item   1. item
 *   trechos  **negrito**  *itálico*  _itálico_  __sublinhado__  ~~tachado~~
 *            ||spoiler||  `código`  [texto](https://…)  <https://… sem prévia>
 *            <t:1700000000:R>  (data no fuso de quem lê)   \* (escapa)
 *            menções <@id> <@&id> <#id> @everyone @here
 */
import type { ServerDetails } from './types';

// ---------------------------------------------------------------------------
// Árvore
// ---------------------------------------------------------------------------

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'b' | 'i' | 'u' | 's' | 'spoiler'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[]; masked: boolean; embed: boolean }
  | { t: 'time'; at: number; style: TimeStyle }
  | { t: 'user'; id: string }
  | { t: 'role'; id: string }
  | { t: 'channel'; id: string }
  | { t: 'everyone'; v: 'everyone' | 'here' }
  | { t: 'emoji'; name: string; id: string; animated: boolean };

export type Block =
  | { t: 'p'; c: Inline[]; suffix?: unknown }
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'quote'; c: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { t: 'pre'; lang: string; v: string };

export type TimeStyle = 't' | 'T' | 'd' | 'D' | 'f' | 'F' | 'R';

// ---------------------------------------------------------------------------
// Trechos
// ---------------------------------------------------------------------------

const URL_RE = /https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/y;
const RULES: { re: RegExp; make: (m: RegExpExecArray) => Inline | null; wordStart?: boolean }[] = [
  { re: /\\([\\`*_~|<>#[\]()>-])/y, make: (m) => ({ t: 'text', v: m[1]! }) },
  { re: /(`+)([\s\S]*?[^`])\1(?!`)/y, make: (m) => ({ t: 'code', v: m[2]!.replace(/^ (.*) $/s, '$1') }) },
  { re: /<(https?:\/\/[^\s>]+)>/y, make: (m) => ({ t: 'link', href: m[1]!, c: [{ t: 'text', v: m[1]! }], masked: false, embed: false }) },
  {
    re: /\[([^\]\n]+)\]\(<?(https?:\/\/[^\s)>]+)>?\)/y,
    make: (m) => ({ t: 'link', href: m[2]!, c: parseInline(m[1]!), masked: true, embed: false }),
  },
  { re: URL_RE, make: (m) => ({ t: 'link', href: m[0], c: [{ t: 'text', v: m[0] }], masked: false, embed: true }) },
  {
    re: /<t:(-?\d{1,13})(?::([tTdDfFR]))?>/y,
    make: (m) => ({ t: 'time', at: Number(m[1]) * 1000, style: (m[2] as TimeStyle) ?? 'f' }),
  },
  { re: /<@!?([0-9a-zA-Z-]{1,64})>/y, make: (m) => ({ t: 'user', id: m[1]! }) },
  { re: /<@&([0-9a-zA-Z-]{1,64})>/y, make: (m) => ({ t: 'role', id: m[1]! }) },
  { re: /<(a?):([A-Za-z0-9_]{2,32}):([a-f0-9]{32})>/y, make: (m) => ({ t: 'emoji', name: m[2]!, id: m[3]!, animated: m[1] === 'a' }) },
  { re: /<#([0-9a-zA-Z-]{1,64})>/y, make: (m) => ({ t: 'channel', id: m[1]! }) },
  { re: /@(everyone|here)\b/y, make: (m) => ({ t: 'everyone', v: m[1] as 'everyone' | 'here' }), wordStart: true },
  { re: /\|\|([\s\S]+?)\|\|/y, make: (m) => ({ t: 'spoiler', c: parseInline(m[1]!) }) },
  { re: /\*\*\*(?=\S)([\s\S]+?)\*\*\*(?!\*)/y, make: (m) => ({ t: 'b', c: [{ t: 'i', c: parseInline(m[1]!) }] }) },
  { re: /\*\*(?=\S)([\s\S]+?)\*\*(?!\*)/y, make: (m) => ({ t: 'b', c: parseInline(m[1]!) }) },
  { re: /__(?=\S)([\s\S]+?)__(?!_)/y, make: (m) => ({ t: 'u', c: parseInline(m[1]!) }) },
  { re: /\*(?=[^\s*])([\s\S]*?[^\s\\])\*(?!\*)/y, make: (m) => ({ t: 'i', c: parseInline(m[1]!) }) },
  { re: /_(?=\S)([\s\S]*?\S)_(?![\p{L}\p{N}_])/uy, make: (m) => ({ t: 'i', c: parseInline(m[1]!) }), wordStart: true },
  { re: /~~(?=\S)([\s\S]+?)~~/y, make: (m) => ({ t: 's', c: parseInline(m[1]!) }) },
];
/** Caracteres onde pode começar alguma regra (o resto é texto e passa direto). */
const STARTERS = new Set(['\\', '`', '<', '[', 'h', '@', '|', '*', '_', '~']);

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  let i = 0;
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  outer: while (i < text.length) {
    const ch = text[i]!;
    if (STARTERS.has(ch)) {
      for (const rule of RULES) {
        if (rule.wordStart && isWordChar(text[i - 1])) continue;
        rule.re.lastIndex = i;
        const m = rule.re.exec(text);
        if (!m) continue;
        const node = rule.make(m);
        if (!node) continue;
        flush();
        out.push(node);
        i += m[0].length;
        continue outer;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Blocos
// ---------------------------------------------------------------------------

const FENCE = /```([a-zA-Z0-9+#.-]*)\n?([\s\S]*?)```/g;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let last = 0;
  FENCE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FENCE.exec(text))) {
    if (m.index > last) blocks.push(...parseLines(text.slice(last, m.index)));
    // ```texto sem quebra``` não tem linguagem: o "nome" faz parte do código
    const hasLang = !!m[1] && m[0].startsWith('```' + m[1] + '\n');
    blocks.push({ t: 'pre', lang: hasLang ? m[1]!.toLowerCase() : '', v: (hasLang ? m[2]! : m[1]! + m[2]!).replace(/\n$/, '') });
    last = m.index + m[0].length;
  }
  if (last < text.length) blocks.push(...parseLines(text.slice(last)));
  return blocks;
}

const LIST_ITEM = /^\s{0,3}(?:([-*])|(\d{1,9})[.)])\s+(.*)$/;
const HEADING = /^(#{1,3})\s+(\S.*)$/;

function parseLines(chunk: string): Block[] {
  // Quebra de linha logo depois de um bloco de código não vira linha vazia.
  const lines = chunk.replace(/^\n/, '').replace(/\n$/, '').split('\n');
  if (chunk === '\n' || chunk === '') return [];
  const out: Block[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push({ t: 'p', c: parseInline(para.join('\n')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('>>> ')) {
      flushPara();
      out.push({ t: 'quote', c: parseLines([line.slice(4), ...lines.slice(i + 1)].join('\n')) });
      return out;
    }
    if (line.startsWith('> ') || line === '>') {
      flushPara();
      const q: string[] = [];
      while (i < lines.length && (lines[i]!.startsWith('> ') || lines[i] === '>')) q.push(lines[i++]!.replace(/^> ?/, ''));
      i--;
      out.push({ t: 'quote', c: parseLines(q.join('\n')) });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flushPara();
      out.push({ t: 'h', level: h[1]!.length as 1 | 2 | 3, c: parseInline(h[2]!) });
      continue;
    }
    const li = LIST_ITEM.exec(line);
    if (li) {
      flushPara();
      const ordered = !!li[2];
      const items: Inline[][] = [];
      const start = ordered ? Number(li[2]) : 1;
      while (i < lines.length) {
        const x = LIST_ITEM.exec(lines[i]!);
        if (!x || !!x[2] !== ordered) break;
        items.push(parseInline(x[3]!));
        i++;
      }
      i--;
      out.push({ t: 'list', ordered, start, items });
      continue;
    }
    para.push(line);
  }
  flushPara();
  return out;
}

// ---------------------------------------------------------------------------
// Texto puro (prévia de resposta, notificações, cabeçalho)
// ---------------------------------------------------------------------------

function inlineToPlain(nodes: Inline[], names: (n: Inline) => string): string {
  return nodes
    .map((n) => {
      switch (n.t) {
        case 'text':
        case 'code':
          return n.v;
        case 'spoiler':
          return '▒▒▒';
        case 'b':
        case 'i':
        case 'u':
        case 's':
        case 'link':
          return inlineToPlain(n.c, names);
        case 'time':
          return formatTimestamp(n.at, n.style);
        default:
          return names(n);
      }
    })
    .join('');
}

/** A mensagem sem marcações (os nomes das menções vêm de `details`). */
export function toPlainText(text: string, details: ServerDetails | null | undefined): string {
  const names = (n: Inline) =>
    n.t === 'user'
      ? `@${details?.members.find((x) => x.id === n.id)?.displayName ?? 'usuário'}`
      : n.t === 'role'
        ? `@${details?.roles.find((x) => x.id === n.id)?.name ?? 'cargo'}`
        : n.t === 'channel'
          ? `#${details?.channels.find((x) => x.id === n.id)?.name ?? 'canal'}`
          : n.t === 'everyone'
            ? `@${n.v}`
            : n.t === 'emoji'
              ? `:${n.name}:`
              : '';
  return parseBlocks(text)
    .map((b) =>
      b.t === 'pre'
        ? b.v
        : b.t === 'list'
          ? b.items.map((it) => inlineToPlain(it, names)).join(' ')
          : b.t === 'quote'
            ? b.c.map((x) => (x.t === 'p' || x.t === 'h' ? inlineToPlain(x.c, names) : '')).join(' ')
            : inlineToPlain(b.c, names),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Datas <t:…>
// ---------------------------------------------------------------------------

const TIME_FORMATS: Record<Exclude<TimeStyle, 'R'>, Intl.DateTimeFormatOptions> = {
  t: { hour: '2-digit', minute: '2-digit' },
  T: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  d: { day: '2-digit', month: '2-digit', year: 'numeric' },
  D: { day: 'numeric', month: 'long', year: 'numeric' },
  f: { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  F: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' },
};

export function formatTimestamp(at: number, style: TimeStyle, now = Date.now()): string {
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) return 'data inválida';
  if (style !== 'R') return new Intl.DateTimeFormat('pt-BR', TIME_FORMATS[style]).format(at);
  const diff = (at - now) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'second'],
    [3600, 'minute'],
    [86400, 'hour'],
    [86400 * 30, 'day'],
    [86400 * 365, 'month'],
    [Infinity, 'year'],
  ];
  const divs: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400, month: 86400 * 30, year: 86400 * 365 };
  const unit = steps.find(([lim]) => abs < lim)![1];
  return rtf.format(Math.round(diff / divs[unit]!), unit);
}


// ---------------------------------------------------------------------------
// Emojis personalizados (M13)
// ---------------------------------------------------------------------------

/** Texto que vai na mensagem para um emoji do servidor. */
export const customEmojiToken = (e: { name: string; id: string; animated?: boolean }) =>
  `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;

/** Chave da reação: c:<id> para emojis do servidor, o próprio caractere para Unicode. */
export function reactionKey(picked: string): string {
  const m = /^<a?:[A-Za-z0-9_]{2,32}:([a-f0-9]{32})>$/.exec(picked);
  return m ? `c:${m[1]}` : picked;
}

export const customEmojiUrl = (id: string) => `/api/media/${id}`;

/** A mensagem é só emoji (até 27)? Aí eles aparecem grandes. */
export function isEmojiOnly(text: string): boolean {
  const rest = text.replace(/<a?:[A-Za-z0-9_]{2,32}:[a-f0-9]{32}>/g, '\u0001');
  const stripped = rest.replace(/\s+/g, '');
  if (!stripped) return false;
  const units = stripped.match(/\u0001|(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu);
  return !!units && units.join('') === stripped && units.length <= 27;
}
