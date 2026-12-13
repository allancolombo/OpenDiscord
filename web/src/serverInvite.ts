/** Convite do servidor sobrevive à ida ao Google/GitHub na mesma aba. */
const KEY = 'concord.server-invite';
const MAX_AGE = 7 * 24 * 60 * 60_000;
let memory: { code: string; at: number } | null = null;

export function captureServerInvite(): string | null {
  const raw = new URL(window.location.href).searchParams.get('convite');
  const code = raw?.trim();
  if (raw !== null) {
    memory = null;
    try { sessionStorage.removeItem(KEY); } catch { /* armazenamento indisponível */ }
  }
  if (code && /^[A-Za-z0-9]{1,80}$/.test(code)) {
    memory = { code, at: Date.now() };
    try { sessionStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* mantém em memória */ }
  }
  return readServerInvite();
}

export function readServerInvite(): string | null {
  let saved = memory;
  try { const raw = sessionStorage.getItem(KEY); if (raw) saved = JSON.parse(raw); } catch { /* armazenamento indisponível */ }
  return saved && typeof saved.code === 'string' && /^[A-Za-z0-9]{1,80}$/.test(saved.code) &&
    Number.isFinite(saved.at) && Date.now() - saved.at >= 0 && Date.now() - saved.at < MAX_AGE ? saved.code : null;
}

export function consumeServerInvite(): string | null {
  const code = captureServerInvite();
  memory = null;
  try { sessionStorage.removeItem(KEY); } catch { /* armazenamento indisponível */ }
  const url = new URL(window.location.href);
  url.searchParams.delete('convite');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return code;
}
