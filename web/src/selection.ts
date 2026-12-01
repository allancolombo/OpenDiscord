/**
 * MD5: seleção de mensagens para apagar em lote. Só um canal por vez; trocar de
 * canal ou apagar limpa a seleção.
 */
import { create } from 'zustand';

/** Limite do servidor por pedido. */
export const BULK_MAX = 100;

interface Selection {
  channelId: string | null;
  ids: number[];
}

export const useSelection = create<Selection>(() => ({ channelId: null, ids: [] }));

export function startSelection(channelId: string, firstId: number) {
  useSelection.setState({ channelId, ids: [firstId] });
}

export function toggleSelected(channelId: string, id: number): boolean {
  const s = useSelection.getState();
  if (s.channelId !== channelId) return false;
  if (s.ids.includes(id)) {
    useSelection.setState({ ids: s.ids.filter((x) => x !== id) });
    return true;
  }
  if (s.ids.length >= BULK_MAX) return false;
  useSelection.setState({ ids: [...s.ids, id] });
  return true;
}

export function clearSelection() {
  useSelection.setState({ channelId: null, ids: [] });
}

/** Tira da seleção o que já sumiu (apagado por outra pessoa, por exemplo). */
export function dropSelected(ids: number[]) {
  const s = useSelection.getState();
  if (!s.channelId) return;
  const gone = new Set(ids);
  if (s.ids.some((x) => gone.has(x))) useSelection.setState({ ids: s.ids.filter((x) => !gone.has(x)) });
}
