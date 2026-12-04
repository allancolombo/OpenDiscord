/**
 * U10: datas comemorativas. Cada data se repete todo ano e cada ano é uma insígnia própria
 * ("natal-2026", "virada-2027"…), que só se ganha dentro da janela daquela data. Tudo aqui é
 * cálculo puro (sem banco nem conexões), no horário de Brasília (-03:00, sem horário de verão).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Brasília está 3 horas atrás do UTC. */
const BRT = 3 * HOUR;

/** Momento (ms) de uma data e hora em Brasília. Dias fora do mês andam para o mês seguinte/anterior. */
export const brt = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) + BRT;

/** Ano de um momento, em Brasília. */
export const yearOf = (at: number) => new Date(at - BRT).getUTCFullYear();

/** Lançamento do Concord: não existe data comemorativa antes disso. */
export const LAUNCH_AT = brt(2026, 11, 29);

/** Domingo de Páscoa (mês, dia), pelo cálculo gregoriano (Meeus/Jones/Butcher). */
export function easter(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return [Math.floor(n / 31), (n % 31) + 1];
}

/** O que a pessoa precisa fazer dentro da janela. */
export type EventRule =
  /** estar conectada em algum momento */
  | { kind: 'online' }
  /** ficar esse tanto numa chamada (fora do canal de ausentes); 0 = basta estar */
  | { kind: 'voice'; minutes: number }
  /** ficar esse tanto numa chamada com exatamente duas pessoas */
  | { kind: 'pair'; minutes: number }
  /** jogar esse tanto um jogo reconhecido, sem estar ausente */
  | { kind: 'game'; minutes: number };

export interface EventEdition {
  /** "natal-2026": chave da data + ano da edição */
  id: string;
  key: string;
  year: number;
  name: string;
  /** a primeira edição de uma data que tem nome próprio (Primeiro Natal, Primeira Virada, 1 Ano) */
  first: boolean;
  /** janela em ms: começa em `start`, termina antes de `end` */
  start: number;
  end: number;
  rule: EventRule;
  description: string;
  how: string;
}

export interface CalendarOptions {
  /** fim do beta (BETA_ENDS_AT): a data "Fim do Beta" só existe se ele estiver definido */
  betaEndsAt: number | null;
}

interface EventSpec {
  key: string;
  name: (year: number) => string;
  /** nome da primeira edição (ela ganha a moldura especial) */
  firstName?: string;
  window: (year: number, opts: CalendarOptions) => [number, number] | null;
  rule: EventRule;
  description: (year: number) => string;
}

const ONLINE: EventRule = { kind: 'online' };
/** O dia inteiro (mês, dia). */
const day = (m: number, d: number) => (y: number) => [brt(y, m, d), brt(y, m, d + 1)] as [number, number];

const SPECS: EventSpec[] = [
  {
    key: 'natal',
    name: (y) => `Natal ${y}`,
    firstName: 'Primeiro Natal',
    window: (y) => [brt(y, 12, 24), brt(y, 12, 26)],
    rule: ONLINE,
    description: (y) => `Passou o Natal de ${y} no Concord.`,
  },
  {
    key: 'ceia',
    name: (y) => `Ceia na Call ${y}`,
    window: (y) => [brt(y, 12, 24, 22), brt(y, 12, 25, 2)],
    rule: { kind: 'voice', minutes: 15 },
    description: (y) => `Estava na chamada na noite de Natal de ${y}.`,
  },
  {
    key: 'virada',
    name: (y) => `Virada ${y}`,
    firstName: 'Primeira Virada',
    window: (y) => [brt(y - 1, 12, 31), brt(y, 1, 2)],
    rule: ONLINE,
    description: (y) => `Virou o ano de ${y - 1} para ${y} no Concord.`,
  },
  {
    key: 'virada-call',
    name: (y) => `Virada na Call ${y}`,
    window: (y) => [brt(y - 1, 12, 31, 23, 55), brt(y, 1, 1, 0, 5)],
    rule: { kind: 'voice', minutes: 0 },
    description: (y) => `Estava numa chamada na hora da virada para ${y}.`,
  },
  {
    key: 'carnaval',
    name: (y) => `Carnaval ${y}`,
    // Do sábado de Carnaval ao meio-dia da Quarta-feira de Cinzas (a terça é 47 dias antes da Páscoa).
    window: (y) => {
      const [m, d] = easter(y);
      return [brt(y, m, d - 50), brt(y, m, d - 46, 12)];
    },
    rule: ONLINE,
    description: (y) => `Pulou o Carnaval de ${y} no Concord.`,
  },
  {
    key: 'pascoa',
    name: (y) => `Páscoa ${y}`,
    window: (y) => {
      const [m, d] = easter(y);
      return [brt(y, m, d - 1), brt(y, m, d + 1)];
    },
    rule: ONLINE,
    description: (y) => `Passou a Páscoa de ${y} no Concord.`,
  },
  {
    key: 'orgulho-nerd',
    name: (y) => `Dia do Orgulho Nerd ${y}`,
    window: day(5, 25),
    rule: ONLINE,
    description: (y) => `Comemorou o Dia do Orgulho Nerd de ${y}.`,
  },
  {
    key: 'namorados',
    name: (y) => `Dia dos Namorados ${y}`,
    window: day(6, 12),
    rule: { kind: 'pair', minutes: 30 },
    description: (y) => `Passou o Dia dos Namorados de ${y} numa chamada a dois.`,
  },
  {
    key: 'arraia',
    name: (y) => `Arraiá ${y}`,
    window: (y) => [brt(y, 6, 23), brt(y, 6, 25)],
    rule: ONLINE,
    description: (y) => `Foi ao arraiá de São João de ${y} no Concord.`,
  },
  {
    key: 'fim-do-beta',
    name: () => 'Fim do Beta',
    // Um dia antes e um depois do fim do beta; só existe no ano em que ele acaba.
    window: (y, { betaEndsAt }) => (betaEndsAt !== null && yearOf(betaEndsAt) === y ? [betaEndsAt - DAY, betaEndsAt + DAY] : null),
    rule: ONLINE,
    description: () => 'Estava no Concord quando o beta terminou.',
  },
  {
    key: 'dia-do-gamer',
    name: (y) => `Dia do Gamer ${y}`,
    window: day(8, 29),
    rule: { kind: 'game', minutes: 60 },
    description: (y) => `Jogou no Dia do Gamer de ${y}.`,
  },
  {
    key: 'criancas',
    name: (y) => `Dia das Crianças ${y}`,
    window: day(10, 12),
    rule: ONLINE,
    description: (y) => `Comemorou o Dia das Crianças de ${y}.`,
  },
  {
    key: 'bruxas',
    name: (y) => `Dia das Bruxas ${y}`,
    window: day(10, 31),
    rule: ONLINE,
    description: (y) => `Apareceu no Dia das Bruxas de ${y}.`,
  },
  {
    key: 'aniversario',
    name: (y) => `${y - 2026} Anos de Concord`,
    firstName: '1 Ano de Concord',
    window: (y) => (y > 2026 ? day(11, 29)(y) : null),
    rule: ONLINE,
    description: (y) => (y - 2026 === 1 ? 'Comemorou o primeiro aniversário do Concord.' : `Comemorou ${y - 2026} anos de Concord.`),
  },
];

const specs = new Map(SPECS.map((s) => [s.key, s]));
export const EVENT_KEYS = SPECS.map((s) => s.key);

// --- Textos ------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');

function parts(at: number) {
  const d = new Date(at - BRT);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}

const dayText = (p: ReturnType<typeof parts>) => `${pad(p.d)}/${pad(p.m)}/${p.y}`;
const hourText = (p: ReturnType<typeof parts>) => (p.min ? `${p.h}h${pad(p.min)}` : `${p.h}h`);

/** "no dia 25/05/2027", "de 24/12/2026 a 25/12/2026" ou "de 24/12/2026 às 22h até 25/12/2026 às 2h". */
export function windowText(start: number, end: number): string {
  const a = parts(start);
  const b = parts(end);
  const midnight = (p: ReturnType<typeof parts>) => p.h === 0 && p.min === 0;
  if (midnight(a) && midnight(b)) {
    const last = parts(end - 1);
    return last.y === a.y && last.m === a.m && last.d === a.d ? `no dia ${dayText(a)}` : `de ${dayText(a)} a ${dayText(last)}`;
  }
  return `de ${dayText(a)}${midnight(a) ? '' : ` às ${hourText(a)}`} até ${dayText(b)} às ${hourText(b)}`;
}

function howText(rule: EventRule, start: number, end: number): string {
  const when = `${windowText(start, end)} (horário de Brasília)`;
  const after = ' Passou a data, não dá mais para ganhar.';
  switch (rule.kind) {
    case 'online':
      return `Entre no Concord ${when}. Basta estar conectado em algum momento.${after}`;
    case 'voice':
      return (
        (rule.minutes > 0 ? `Fique ${rule.minutes} minutos numa chamada ${when}.` : `Esteja numa chamada ${when}.`) +
        ` O canal de ausentes não conta.${after}`
      );
    case 'pair':
      return `Fique ${rule.minutes} minutos numa chamada a dois (só você e mais uma pessoa) ${when}.${after}`;
    case 'game':
      return `Jogue ${rule.minutes} minutos de um jogo reconhecido, com o app desktop do Concord aberto, ${when}. O tempo ausente não conta.${after}`;
  }
}

// --- Edições -------------------------------------------------------------------------

/** Primeiro ano em que a data existe (depois do lançamento). */
const firstYears = new Map<string, number>();

function rawWindow(spec: EventSpec, year: number, opts: CalendarOptions): [number, number] | null {
  const w = spec.window(year, opts);
  return w && w[0] >= LAUNCH_AT ? w : null;
}

function firstYear(spec: EventSpec, opts: CalendarOptions): number | null {
  // Fim do Beta depende da configuração: não guarda.
  if (spec.key !== 'fim-do-beta' && firstYears.has(spec.key)) return firstYears.get(spec.key)!;
  const launch = yearOf(LAUNCH_AT);
  for (let y = launch; y <= launch + 5; y++) {
    if (rawWindow(spec, y, opts)) {
      if (spec.key !== 'fim-do-beta') firstYears.set(spec.key, y);
      return y;
    }
  }
  return null;
}

function build(spec: EventSpec, year: number, opts: CalendarOptions): EventEdition | null {
  const w = rawWindow(spec, year, opts);
  if (!w) return null;
  const first = !!spec.firstName && firstYear(spec, opts) === year;
  return {
    id: `${spec.key}-${year}`,
    key: spec.key,
    year,
    name: first ? spec.firstName! : spec.name(year),
    first,
    start: w[0],
    end: w[1],
    rule: spec.rule,
    description: spec.description(year),
    how: howText(spec.rule, w[0], w[1]),
  };
}

/** Divide "virada-call-2027" em chave e ano (null se não tiver esse formato). */
function splitId(id: string): { key: string; year: number } | null {
  const m = /^([a-z]+(?:-[a-z]+)*)-(\d{4})$/.exec(id);
  return m ? { key: m[1], year: Number(m[2]) } : null;
}

/** Tem cara de insígnia de data (chave conhecida + ano), mesmo que a edição não exista. */
export function isEventId(id: string): boolean {
  const p = splitId(id);
  return !!p && specs.has(p.key);
}

/** A edição com este id, se ela existe. */
export function edition(id: string, opts: CalendarOptions): EventEdition | null {
  const p = splitId(id);
  const spec = p && specs.get(p.key);
  return spec && p.year >= 2000 && p.year <= 2200 ? build(spec, p.year, opts) : null;
}

/** Edições cuja janela encosta em [from, to), em ordem de início. */
export function editionsBetween(from: number, to: number, opts: CalendarOptions): EventEdition[] {
  const out: EventEdition[] = [];
  for (let y = Math.max(yearOf(from) - 1, yearOf(LAUNCH_AT)); y <= yearOf(to) + 1; y++) {
    for (const spec of SPECS) {
      const e = build(spec, y, opts);
      if (e && e.end > from && e.start < to) out.push(e);
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Datas acontecendo agora. */
export const activeEditions = (now: number, opts: CalendarOptions) => editionsBetween(now, now + 1, opts);

/** O que o app recebe no catálogo: tudo desde o lançamento e o próximo ano inteiro. */
export const listedEditions = (now: number, opts: CalendarOptions) => editionsBetween(LAUNCH_AT, now + 366 * DAY, opts);

// --- Tempo dentro da janela --------------------------------------------------------------

/** Tempo acumulado numa regra de minutos e a última amostra em que a regra valia. */
export interface Streak {
  ms: number;
  at: number | null;
}

/**
 * Uma amostra (o servidor olha a cada minuto): se a regra continua valendo desde a amostra anterior,
 * soma o intervalo. Uma falha longa entre amostras (servidor parado) não conta.
 */
export function sampleStreak(s: Streak, holds: boolean, now: number, maxGap = 150_000): Streak {
  if (!holds) return { ms: s.ms, at: null };
  const gap = s.at === null ? 0 : now - s.at;
  return { ms: s.ms + (gap > 0 && gap <= maxGap ? gap : 0), at: now };
}

/** A regra de minutos foi cumprida. */
export const ruleDone = (rule: EventRule, ms: number) => rule.kind === 'online' || ms >= rule.minutes * MINUTE;
