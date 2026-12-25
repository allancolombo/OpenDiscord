/**
 * Janela "Novidades": aparece uma vez quando chega uma versão com novidades (changelog.ts).
 * Também abre pelo número da versão, embaixo da barra de servidores.
 */
import { useEffect } from 'react';
import { Sparkles } from 'lucide-react';
import { LATEST_RELEASE, RELEASES } from '../changelog';
import { LiveLogo } from './LiveLogo';
import { closeModal, openModal, useApp } from '../state';
import { readLocal, writeLocal } from '../util';
import { APP_VERSION } from '../version';
import { Modal } from './Modals';

const SEEN_KEY = 'opendiscord.whatsNewSeen';

const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

export function openWhatsNew() {
  writeLocal(SEEN_KEY, LATEST_RELEASE.id);
  openModal({ type: 'whatsNew' });
}

/** Mostra a janela uma vez por versão com novidades, quando nada mais está aberto. */
export function useWhatsNewOnce() {
  useEffect(() => {
    if (readLocal(SEEN_KEY) === LATEST_RELEASE.id) return;
    let tries = 0;
    // Espera o app assentar (e outra janela fechar) antes de abrir.
    const t = window.setInterval(() => {
      tries++;
      if (readLocal(SEEN_KEY) === LATEST_RELEASE.id || tries > 120) {
        window.clearInterval(t);
        return;
      }
      if (tries < 2 || useApp.getState().modal) return;
      window.clearInterval(t);
      openWhatsNew();
    }, 1000);
    return () => window.clearInterval(t);
  }, []);
}

export function WhatsNewModal() {
  const r = RELEASES[0]!;
  // Versão sem lista: só o nome, para deixar no ar.
  if (!r.items.length) {
    return (
      <Modal title={r.title} className="whats-new mystery">
        <LiveLogo dance />
        <div className="modal-actions whats-new-actions">
          <button type="button" className="btn primary" onClick={closeModal} autoFocus>
            ?
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Novidades do Concord" className="whats-new">
      <div className="whats-new-head">
        <span className="whats-new-icon" aria-hidden>
          <Sparkles size={22} />
        </span>
        <div>
          <strong>{r.title}</strong>
          <span className="dim small">
            Versão {APP_VERSION.version} · {fmtDate(r.date)}
          </span>
        </div>
      </div>
      <ul className="whats-new-list">
        {r.items.map((item) => (
          <li key={item.title}>
            <span className="whats-new-emoji" aria-hidden>
              {item.emoji}
            </span>
            <span>
              <strong>{item.title}</strong>
              <span>{item.text}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="modal-actions whats-new-actions">
        <button type="button" className="btn primary" onClick={closeModal} autoFocus>
          Entendi
        </button>
      </div>
    </Modal>
  );
}
