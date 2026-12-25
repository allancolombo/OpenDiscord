import { RefreshCw } from 'lucide-react';
import { updateNow, useUpdate } from '../appUpdate';

/** Aviso de que o app vai se atualizar sozinho (appUpdate.ts). */
export function UpdateBar() {
  const waiting = useUpdate((s) => s.waiting);
  if (!waiting) return null;
  return (
    <div className="update-bar" role="status">
      <RefreshCw size={16} aria-hidden />
      <span>{waiting === 'call' ? 'Versão nova do Concord: atualiza quando você sair da chamada.' : 'Versão nova do Concord: atualizando em instantes.'}</span>
      <button type="button" className="btn primary" onClick={updateNow}>
        Atualizar agora
      </button>
    </div>
  );
}
