/**
 * Realce de sintaxe leve e próprio para blocos de código (M6). Não tenta ser um
 * analisador completo: marca comentários, textos, números e palavras-chave das
 * linguagens mais comuns. Linguagem desconhecida: texto puro.
 */
import type { ReactNode } from 'react';

interface Lang {
  keywords: string[];
  literals?: string[];
  /** comentários de linha */
  line?: string[];
  /** comentário de bloco [abre, fecha] */
  block?: [string, string];
  /** aspas de texto */
  quotes?: string[];
}

const C_LIKE = {
  line: ['//'],
  block: ['/*', '*/'] as [string, string],
  quotes: ['"', "'"],
  literals: ['true', 'false', 'null'],
};

const JS: Lang = {
  ...C_LIKE,
  quotes: ['"', "'", '`'],
  literals: ['true', 'false', 'null', 'undefined', 'NaN', 'Infinity'],
  keywords:
    'async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield as interface type enum implements declare readonly private protected public abstract keyof satisfies'.split(
      ' ',
    ),
};

const LANGS: Record<string, Lang> = {
  js: JS,
  py: {
    line: ['#'],
    quotes: ['"""', "'''", '"', "'"],
    literals: ['True', 'False', 'None'],
    keywords:
      'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self'.split(' '),
  },
  go: {
    ...C_LIKE,
    quotes: ['"', "'", '`'],
    literals: ['true', 'false', 'nil', 'iota'],
    keywords: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'.split(' '),
  },
  rust: {
    ...C_LIKE,
    literals: ['true', 'false', 'None', 'Some', 'Ok', 'Err'],
    keywords: 'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'.split(' '),
  },
  java: {
    ...C_LIKE,
    keywords: 'abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static super switch synchronized this throw throws try var void volatile while record'.split(' '),
  },
  c: {
    ...C_LIKE,
    literals: ['true', 'false', 'NULL', 'nullptr'],
    keywords: 'auto break case char class const continue default delete do double else enum extern float for goto if include define inline int long namespace new private protected public return short signed sizeof static struct switch template this typedef union unsigned using virtual void volatile while bool'.split(' '),
  },
  cs: {
    ...C_LIKE,
    keywords: 'abstract as async await base bool break case catch class const continue decimal default do double else enum event explicit false finally float for foreach if implicit in int interface internal is lock long namespace new object operator out override params private protected public readonly ref return sealed short sizeof static string struct switch this throw try typeof uint using var virtual void while'.split(' '),
  },
  php: {
    ...C_LIKE,
    line: ['//', '#'],
    keywords: 'abstract and array as break case catch class const continue declare default do echo else elseif extends final finally fn for foreach function global if implements include interface namespace new or private protected public require return static switch throw trait try use var while yield'.split(' '),
  },
  rb: {
    line: ['#'],
    quotes: ['"', "'"],
    literals: ['true', 'false', 'nil'],
    keywords: 'alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return self super then unless until when while yield require attr_accessor'.split(' '),
  },
  sh: {
    line: ['#'],
    quotes: ['"', "'"],
    keywords: 'if then else elif fi for while do done case esac in function return local export echo exit set unset source sudo cd'.split(' '),
  },
  sql: {
    line: ['--'],
    block: ['/*', '*/'],
    quotes: ["'", '"'],
    literals: ['NULL', 'TRUE', 'FALSE'],
    keywords:
      'select from where and or not insert into values update set delete create table index view drop alter add column primary key foreign references join left right inner outer full on group by order having limit offset as distinct union all case when then else end in is like between exists returning default unique check constraint with begin commit rollback'.split(' '),
  },
  css: {
    block: ['/*', '*/'],
    quotes: ['"', "'"],
    keywords: ['@media', '@import', '@keyframes', '@supports', '@font-face', '!important'],
  },
  json: { quotes: ['"'], literals: ['true', 'false', 'null'], keywords: [] },
  yaml: { line: ['#'], quotes: ['"', "'"], literals: ['true', 'false', 'null', 'yes', 'no', '~'], keywords: [] },
  html: { block: ['<!--', '-->'], quotes: ['"', "'"], keywords: [] },
};

const ALIASES: Record<string, string> = {
  javascript: 'js', jsx: 'js', ts: 'js', tsx: 'js', typescript: 'js', mjs: 'js', cjs: 'js',
  python: 'py', py3: 'py', golang: 'go', rs: 'rust', kotlin: 'java', kt: 'java', scala: 'java', swift: 'java',
  cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', csharp: 'cs', 'c#': 'cs', ruby: 'rb',
  bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', ps1: 'sh', powershell: 'sh',
  postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql', scss: 'css', less: 'css',
  yml: 'yaml', toml: 'yaml', ini: 'yaml', xml: 'html', svg: 'html', vue: 'html',
};

export const languageOf = (lang: string): string | null => {
  const id = ALIASES[lang] ?? lang;
  return LANGS[id] || id === 'diff' ? id : null;
};

const NUMBER = /^(?:0x[\da-f]+|0b[01]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)/i;
const WORD = /^[@!]?[A-Za-z_$][\w$]*/;
const DASHED_WORD = /^[@!]?[A-Za-z_$][\w$-]*/;

export function highlight(code: string, lang: string): ReactNode {
  const id = languageOf(lang);
  if (!id) return code;
  if (id === 'diff') {
    return code.split('\n').map((line, i, all) => (
      <span key={i} className={line.startsWith('+') ? 'hl-add' : line.startsWith('-') ? 'hl-del' : line.startsWith('@@') ? 'hl-meta' : undefined}>
        {line}
        {i < all.length - 1 ? '\n' : ''}
      </span>
    ));
  }
  const L = LANGS[id]!;
  const kw = new Set(id === 'sql' ? L.keywords.map((k) => k.toLowerCase()) : L.keywords);
  const lit = new Set(L.literals ?? []);
  const out: ReactNode[] = [];
  let plain = '';
  let i = 0;
  let k = 0;
  const push = (cls: string, v: string) => {
    if (plain) out.push(plain);
    plain = '';
    out.push(
      <span key={k++} className={cls}>
        {v}
      </span>,
    );
  };
  // Limite de segurança: blocos enormes ficam sem realce.
  if (code.length > 20_000) return code;
  while (i < code.length) {
    const rest = code.slice(i);
    const lc = L.line?.find((p) => rest.startsWith(p));
    if (lc) {
      const end = code.indexOf('\n', i);
      const v = end < 0 ? rest : code.slice(i, end);
      push('hl-comment', v);
      i += v.length;
      continue;
    }
    if (L.block && rest.startsWith(L.block[0])) {
      const end = code.indexOf(L.block[1], i + L.block[0].length);
      const v = end < 0 ? rest : code.slice(i, end + L.block[1].length);
      push('hl-comment', v);
      i += v.length;
      continue;
    }
    const q = L.quotes?.find((p) => rest.startsWith(p));
    if (q) {
      let j = i + q.length;
      while (j < code.length && !code.startsWith(q, j)) {
        if (code[j] === '\\') j++;
        else if (q.length === 1 && q !== '`' && code[j] === '\n') break;
        j++;
      }
      const v = code.slice(i, Math.min(code.length, j + q.length));
      // Em JSON/YAML, texto seguido de ":" é uma chave.
      const isKey = (id === 'json' || id === 'yaml') && /^\s*:/.test(code.slice(i + v.length));
      push(isKey ? 'hl-key' : 'hl-string', v);
      i += v.length;
      continue;
    }
    const prev = code[i - 1];
    if (!prev || !/[\w$]/.test(prev)) {
      const n = NUMBER.exec(rest);
      if (n) {
        push('hl-number', n[0]);
        i += n[0].length;
        continue;
      }
      const w = (id === 'css' || id === 'html' || id === 'yaml' || id === 'sh' ? DASHED_WORD : WORD).exec(rest);
      if (w) {
        const word = w[0];
        const cmp = id === 'sql' ? word.toLowerCase() : word;
        if (kw.has(cmp)) push('hl-keyword', word);
        else if (lit.has(word) || (id === 'sql' && lit.has(word.toUpperCase()))) push('hl-literal', word);
        else if (/^\s*\(/.test(code.slice(i + word.length)) && id !== 'css') push('hl-func', word);
        else if (id === 'yaml' && /^\s*:/.test(code.slice(i + word.length))) push('hl-key', word);
        else plain += word;
        i += word.length;
        continue;
      }
    }
    plain += code[i];
    i++;
  }
  if (plain) out.push(plain);
  return out;
}
