/**
 * U8: insígnias no app. O catálogo (nomes, níveis, limites) vem do servidor e fica guardado; o
 * desenho de cada uma fica em components/Badges.tsx.
 */
import { create } from 'zustand';
import { api } from './api';
import type { BadgeCatalog, BadgeDef, BadgeId, UserBadge } from './types';

let catalog: Promise<BadgeCatalog> | null = null;
let catalogAt = 0;

/** Catálogo das insígnias (guardado por 5 min; `fresh` busca de novo, ex.: contagem de quem tem). */
export function loadBadgeCatalog(fresh = false): Promise<BadgeCatalog> {
  if (!catalog || fresh || Date.now() - catalogAt > 5 * 60_000) {
    catalogAt = Date.now();
    catalog = api<BadgeCatalog>('/badges').catch((err) => {
      catalog = null;
      throw err;
    });
  }
  return catalog;
}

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

/** Valor em horas ou dias, do jeito que aparece na tela ("1.194 horas", "1 dia"). */
export function formatBadgeValue(def: BadgeDef, ms: number, opts: { short?: boolean } = {}): string {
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
}

/** Fila de avisos "Você ganhou…" (uma por vez na tela). */
export const useBadgeNotices = create<UnlockedNotice[]>(() => []);
let noticeKey = 0;

export function pushBadgeNotice(badge: BadgeId, tier: number) {
  ensureBadgeCatalog();
  useBadgeNotices.setState((list) => {
    // Várias abas/avaliações podem repetir o mesmo aviso: um só.
    if (list.some((n) => n.badge === badge && n.tier === tier)) return list;
    return [...list, { badge, tier, key: ++noticeKey }];
  }, true);
}

export function dismissBadgeNotice(key: number) {
  useBadgeNotices.setState((list) => list.filter((n) => n.key !== key), true);
}
