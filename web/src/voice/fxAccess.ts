/**
 * Modificador de voz é exclusivo de quem tem Turbo ou é admin.
 *
 * O efeito roda no próprio aparelho, então a trava é no app: sem acesso, o microfone sai sem efeito
 * (a escolha salva fica guardada e volta a valer se o acesso voltar).
 */
import { useApp } from '../state';
import { loadTurbo, useTurbo } from '../turbo';
import { NO_FX, type VoiceFx } from './voiceFx';

export function canUseVoiceFx(): boolean {
  const turbo = useTurbo.getState().status;
  return useApp.getState().isAdmin || !!turbo?.active || !!turbo?.superadmin;
}

/** Hook para a interface (re-renderiza quando o Turbo ou o admin muda). */
export function useCanUseVoiceFx(): boolean {
  const isAdmin = useApp((s) => s.isAdmin);
  const turbo = useTurbo((s) => s.status);
  return isAdmin || !!turbo?.active || !!turbo?.superadmin;
}

/** Efeito que o app põe por cima da escolha da pessoa (o mestre falando por uma fichinha da mesa); não pede Turbo. */
let override: VoiceFx | null = null;
export const overrideFx = (fx: VoiceFx | null) => void (override = fx);

/** O efeito que de fato vai para o microfone. */
export const effectiveFx = (fx: VoiceFx): VoiceFx => override ?? (canUseVoiceFx() ? fx : NO_FX);

/** Garante que o status do Turbo foi carregado (sem ele, ninguém teria acesso). */
export const ensureFxAccessLoaded = () => loadTurbo();
