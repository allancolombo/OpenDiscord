/** O que a pessoa estava escrevendo em cada canal. Fica na memória; só atravessa a atualização do app. */
const KEY = 'opendiscord.drafts';

function restored(): [string, string][] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as [string, string][];
    sessionStorage.removeItem(KEY);
    return Array.isArray(saved) ? saved.filter((d) => typeof d?.[0] === 'string' && typeof d[1] === 'string') : [];
  } catch {
    return [];
  }
}

export const drafts = new Map<string, string>(restored());

/** Guarda os rascunhos para depois de recarregar esta janela. */
export function keepDrafts() {
  try {
    const list = [...drafts].filter(([, text]) => text.trim());
    if (list.length) sessionStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Sem espaço ou sem permissão: segue sem guardar.
  }
}
