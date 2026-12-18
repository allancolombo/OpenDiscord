/**
 * U8: insígnias no app. O catálogo (nomes, níveis, limites) vem do servidor e fica guardado; o
 * desenho de cada uma fica em components/Badges.tsx. U10: as datas comemorativas também vêm no
 * catálogo, com a janela de cada uma.
 */
import { create } from 'zustand';
import { api } from './api';
import type { BadgeCatalog, BadgeDef, BadgeId, UserBadge } from './types';

let catalog: Promise<BadgeCatalog> | null = null;
let catalogAt = 0;
/** Diferença entre o relógio das datas (no servidor) e o deste computador. */
let eventOffset = 0;

/** Catálogo das insígnias (guardado por 5 min; `fresh` busca de novo, ex.: contagem de quem tem). */
export function loadBadgeCatalog(fresh = false): Promise<BadgeCatalog> {
  if (!catalog || fresh || Date.now() - catalogAt > 5 * 60_000) {
    catalogAt = Date.now();
    catalog = api<BadgeCatalog>('/badges').then(
      (c) => {
        eventOffset = c.eventNow - Date.now();
        return c;
      },
      (err) => {
        catalog = null;
        throw err;
      },
    );
  }
  return catalog;
}

/** Agora, no relógio das datas comemorativas (o do servidor). */
export const eventClock = () => Date.now() + eventOffset;

export const useBadgeCatalog = create<BadgeCatalog | null>(() => null);
/** Carrega uma vez para os componentes que só desenham (sem esperar). */
export function ensureBadgeCatalog(fresh = false) {
  void loadBadgeCatalog(fresh).then((c) => useBadgeCatalog.setState(c, true), () => undefined);
}

export const badgeDef = (c: BadgeCatalog | null, id: BadgeId): BadgeDef | undefined => c?.badges.find((b) => b.id === id);

/** "Veterano" (de nível) ou o nome da insígnia (especial). */
export function tierName(c: BadgeCatalog | null, def: BadgeDef | undefined, tier: number): string {
  if (!def || def.kind !== 'tiered') return def?.name ?? '';
  return c?.tiers[tier - 1] ?? `Nível ${tier}`;
}

/** Valor em horas, dias ou quantidade, do jeito que aparece na tela ("1.194 horas", "1 dia", "3 datas"). */
export function formatBadgeValue(def: BadgeDef, ms: number, opts: { short?: boolean } = {}): string {
  if (def.unit === 'count') {
    const [singular, plural] = def.noun ?? ['data', 'datas'];
    return opts.short ? ms.toLocaleString('pt-BR') : `${ms.toLocaleString('pt-BR')} ${ms === 1 ? singular : plural}`;
  }
  if (def.unit === 'days') {
    const d = Math.floor(ms / 86_400_000);
    return opts.short ? `${d.toLocaleString('pt-BR')} d` : `${d.toLocaleString('pt-BR')} ${d === 1 ? 'dia' : 'dias'}`;
  }
  const h = Math.floor(ms / 3_600_000);
  return opts.short ? `${h.toLocaleString('pt-BR')} h` : `${h.toLocaleString('pt-BR')} ${h === 1 ? 'hora' : 'horas'}`;
}

/** Texto curto da insígnia para dica ao passar o mouse: "Jogatina · Veterano". */
export function badgeLabel(c: BadgeCatalog | null, b: Pick<UserBadge, 'id' | 'tier'>): string {
  const def = badgeDef(c, b.id);
  if (!def) return '';
  return def.kind === 'tiered' ? `${def.name} · ${tierName(c, def, b.tier)}` : def.name;
}

// --- Datas comemorativas (U10) ----------------------------------------------------

export type EventPhase = 'soon' | 'live' | 'over';

/** Se a data ainda vai começar, está acontecendo ou já passou. */
export function eventPhase(def: BadgeDef | undefined, now = eventClock()): EventPhase | null {
  const e = def?.event;
  if (!e) return null;
  return now < e.start ? 'soon' : now < e.end ? 'live' : 'over';
}

/** "12 minutos", "5 horas", "3 dias". */
export function spanText(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  if (min < 60) return `${min} ${min === 1 ? 'minuto' : 'minutos'}`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} ${h === 1 ? 'hora' : 'horas'}`;
  return `${Math.floor(h / 24)} dias`;
}

const BRT = 3 * 3_600_000;
const pad = (n: number) => String(n).padStart(2, '0');
function brt(at: number) {
  const d = new Date(at - BRT);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}

/** A janela em poucas letras, no horário de Brasília: "24/12 a 25/12/2026", "24/12/2026 22h a 25/12 2h". */
export function eventDateText(e: NonNullable<BadgeDef['event']>): string {
  const a = brt(e.start);
  const b = brt(e.end);
  const last = brt(e.end - 1);
  const dm = (p: ReturnType<typeof brt>) => `${pad(p.d)}/${pad(p.m)}`;
  const hm = (p: ReturnType<typeof brt>) => (p.min ? `${p.h}h${pad(p.min)}` : `${p.h}h`);
  const midnight = (p: ReturnType<typeof brt>) => p.h === 0 && p.min === 0;
  if (midnight(a) && midnight(b)) {
    if (a.y === last.y && a.m === last.m && a.d === last.d) return `${dm(a)}/${a.y}`;
    return a.y === last.y ? `${dm(a)} a ${dm(last)}/${last.y}` : `${dm(a)}/${a.y} a ${dm(last)}/${last.y}`;
  }
  return `${dm(a)}/${a.y}${midnight(a) ? '' : ` ${hm(a)}`} a ${dm(b)} ${hm(b)}`;
}

/** O que fazer, curto: "Fique 15 min numa chamada". */
export function ruleText(def: BadgeDef): string {
  const r = def.event?.rule;
  if (!r) return '';
  switch (r.kind) {
    case 'online':
      return 'Basta entrar no Concord';
    case 'voice':
      return r.minutes > 0 ? `Fique ${r.minutes} min numa chamada` : 'Esteja numa chamada';
    case 'pair':
      return `Fique ${r.minutes} min numa chamada a dois`;
    case 'game':
      return `Jogue ${r.minutes} min um jogo reconhecido`;
  }
}

// --- Administração (superadmin) ------------------------------------------------

export async function grantBadge(userId: string, badge: BadgeId, note: string | null) {
  await api(`/admin/users/${userId}/badges/${badge}`, { method: 'PUT', body: { note } });
}

export async function revokeBadge(userId: string, badge: BadgeId) {
  await api(`/admin/users/${userId}/badges/${badge}`, { method: 'DELETE' });
}

// --- Aviso de insígnia nova ----------------------------------------------------------

export interface UnlockedNotice {
  badge: BadgeId;
  tier: number;
  key: number;
  /** U10: em vez de "você ganhou", avisa que uma data com regra (chamada, jogo) começou */
  hint?: boolean;
}

/** Fila de avisos "Você ganhou…" (uma por vez na tela). */
export const useBadgeNotices = create<UnlockedNotice[]>(() => []);
let noticeKey = 0;

export function pushBadgeNotice(badge: BadgeId, tier: number) {
  ensureBadgeCatalog();
  useBadgeNotices.setState((list) => {
    // Várias abas/avaliações podem repetir o mesmo aviso: um só. Ganhou: o convite da data sai.
    if (list.some((n) => n.badge === badge && n.tier === tier && !n.hint)) return list;
    return [...list.filter((n) => !(n.hint && n.badge === badge)), { badge, tier, key: ++noticeKey }];
  }, true);
}

const HINTS_KEY = 'opendiscord.badgeHints';

/** Datas que já foram avisadas neste computador (cada uma só uma vez). */
function hinted(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(HINTS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const wasHinted = (badge: BadgeId) => hinted().includes(badge);

/** "Começou o Dia dos Namorados: fique 30 min numa chamada a dois." Uma vez por data. */
export function pushEventHint(badge: BadgeId) {
  const list = hinted();
  if (list.includes(badge)) return;
  localStorage.setItem(HINTS_KEY, JSON.stringify([...list, badge].slice(-50)));
  useBadgeNotices.setState((l) => [...l, { badge, tier: 1, key: ++noticeKey, hint: true }], true);
}

export function dismissBadgeNotice(key: number) {
  useBadgeNotices.setState((list) => list.filter((n) => n.key !== key), true);
}
