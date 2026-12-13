/**
 * Código de convite de cadastro guardado num cookie: o link /convite/CODIGO grava e a tela de
 * cadastro (inclusive a volta do Google/GitHub) lê. Some quando a conta é criada.
 */
const COOKIE = 'concord_signup_invite';
const MAX_AGE = 30 * 24 * 60 * 60;

export function readSignupInvite(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`));
  try { return m ? decodeURIComponent(m[1]!) : null; } catch { return null; }
}

/** Aceita o código ou o link de cadastro completo, sem confundir com o do servidor. */
export function signupInviteCode(value: string): string | null {
  const raw = value.trim();
  let code = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const match = new URL(raw).pathname.match(/^\/convite\/([A-Za-z0-9-]{8,12})\/?$/);
      if (!match) return null;
      code = match[1]!;
    } catch { return null; }
  }
  if (!/^[A-Za-z0-9\s-]+$/.test(code)) return null;
  const clean = code.toUpperCase().replace(/[\s-]/g, '');
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : null;
}

export function saveSignupInvite(code: string, maxAgeSeconds = MAX_AGE) {
  const v = code.trim();
  if (!v) return clearSignupInvite();
  document.cookie = `${COOKIE}=${encodeURIComponent(v)}; path=/; max-age=${Math.max(60, Math.floor(maxAgeSeconds))}; samesite=lax`;
}

export function clearSignupInvite() {
  document.cookie = `${COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Abriu /convite/CODIGO: guarda o código e limpa o endereço. Devolve true se havia um. */
export function captureSignupInviteFromUrl(): boolean {
  const m = window.location.pathname.match(/^\/convite\/([A-Za-z0-9-]{8,12})\/?$/);
  if (!m) return false;
  saveSignupInvite(m[1]!.toUpperCase());
  window.history.replaceState(null, '', '/' + window.location.search + window.location.hash);
  return true;
}

/** O servidor recusou por falta de convite? */
export const isInviteRequired = (err: unknown) =>
  !!err && typeof err === 'object' && 'data' in err && (err as { data?: { code?: string } }).data?.code === 'invite_required';
