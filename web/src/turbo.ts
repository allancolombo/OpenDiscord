/**
 * Turbo: o plano que libera os itens de personalização de nível "turbo". A assinatura ainda não
 * abriu; por enquanto a administração dá (Configurações > Admin > Turbo). O servidor avisa pelo
 * evento `turbo:changed` quando a pessoa ganha ou perde.
 */
import { create } from 'zustand';
import { api } from './api';
import type { ProfileItem } from './profileItems';

export type ItemTier = 'normal' | 'turbo' | 'superadmin';

export interface TurboStatus {
  active: boolean;
  /** superadmin usa os itens de todos os níveis */
  superadmin: boolean;
  since: number | null;
  /** até quando vale (null: sem prazo) */
  until: number | null;
  grantedBy: string | null;
  note: string | null;
  /** som de entrada próprio na chamada (null: o espirro do turbo); guardado mesmo sem Turbo */
  sound: string | null;
}

export const useTurbo = create<{ status: TurboStatus | null }>(() => ({ status: null }));

let loading: Promise<void> | null = null;
export function loadTurbo(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = api<TurboStatus>('/turbo/me')
    .then((status) => useTurbo.setState({ status }))
    .catch(() => {
      loading = null;
    });
  return loading;
}

export const setTurboStatus = (status: TurboStatus) => useTurbo.setState({ status });

/** Som de entrada na chamada: WAV de até 2 s (recortado pelo app). */
export async function uploadTurboSound(wav: Blob) {
  setTurboStatus(await api<TurboStatus>('/turbo/sound', { method: 'PUT', file: wav }));
}
/** Volta ao espirro do turbo. */
export async function clearTurboSound() {
  setTurboStatus(await api<TurboStatus>('/turbo/sound', { method: 'DELETE' }));
}

export const TIER_LABEL: Record<ItemTier, string> = { normal: 'Normal', turbo: 'Turbo', superadmin: 'SuperAdmin' };

/** Nível do item (os antigos, sem o campo, são normais). */
export const tierOf = (item: Pick<ProfileItem, 'tier'> | undefined): ItemTier => item?.tier ?? 'normal';

/** A pessoa pode aplicar o item? (o servidor confere de novo ao salvar) */
export function canUseItem(item: Pick<ProfileItem, 'tier'> | undefined, status: TurboStatus | null): boolean {
  const tier = tierOf(item);
  if (tier === 'normal') return true;
  if (status?.superadmin) return true;
  return tier === 'turbo' && !!status?.active;
}
