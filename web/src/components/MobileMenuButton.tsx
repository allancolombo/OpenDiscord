import { Menu } from 'lucide-react';
import { showPane } from '../mobile';
import { useApp } from '../state';

/** No celular, abre a lista de servidores e canais (I1). Some no computador. */
export function MobileMenuButton() {
  const pending = useApp((s) => Object.keys(s.unread).length > 0);
  return (
    <button className="icon-btn mobile-only mobile-menu-btn" onClick={() => showPane('nav')} aria-label="Abrir servidores e canais" title="Servidores e canais">
      <Menu size={22} />
      {pending && <span className="mobile-menu-dot" aria-hidden />}
    </button>
  );
}
