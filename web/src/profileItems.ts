/**
 * U9: itens de personalização cadastrados pelo superadmin (fontes, temas, degradês, decorações e
 * efeitos por imagem). O perfil guarda "c:<id>"; aqui fica o catálogo e o carregamento das fontes.
 */
import { create } from 'zustand';
import { api } from './api';

export type ProfileItemKind = 'font' | 'theme' | 'gradient' | 'decoration' | 'effect';
export interface ProfileItem {
  id: string;
  kind: ProfileItemKind;
  label: string;
  data: Record<string, unknown>;
  url: string | null;
  position: number;
  enabled: boolean;
  /** quem pode usar: normal (todos), turbo (quem tem Turbo; os outros veem bloqueado), superadmin */
  tier?: 'normal' | 'turbo' | 'superadmin';
}

export const useProfileItems = create<{ items: ProfileItem[]; loaded: boolean }>(() => ({ items: [], loaded: false }));

let loading: Promise<void> | null = null;
/** Busca o catálogo (uma vez; `force` depois que o admin muda algo). */
export function loadProfileItems(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = api<ProfileItem[]>('/profile-items')
    .then((items) => {
      useProfileItems.setState({ items, loaded: true });
      for (const it of items) if (it.kind === 'font') ensureFont(it.id);
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}

export const customId = (value: string | null | undefined) => (value?.startsWith('c:') ? value.slice(2) : null);
export const itemById = (id: string | null) => (id ? useProfileItems.getState().items.find((i) => i.id === id) : undefined);
export const itemsOf = (items: ProfileItem[], kind: ProfileItemKind) => items.filter((i) => i.kind === kind && i.enabled);

/** Nome da família CSS de uma fonte enviada. */
export const fontFamilyOf = (id: string) => `'concord-${id}', var(--font, sans-serif)`;

const fonts = new Set<string>();
/** Registra a fonte enviada (só baixa quando algum texto usa). */
export function ensureFont(id: string) {
  if (fonts.has(id) || typeof FontFace === 'undefined') return;
  const item = itemById(id);
  if (!item?.url) return;
  fonts.add(id);
  const face = new FontFace(`concord-${id}`, `url(${item.url})`, { display: 'swap' });
  document.fonts.add(face);
  void face.load().catch(() => fonts.delete(id));
}
