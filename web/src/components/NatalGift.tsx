/** Presente de Natal: o tema já está ligado atrás da janela; aqui a pessoa decide se fica com ele. */
import { useState } from 'react';
import { decideNatal } from '../natalTheme';
import { closeModal } from '../state';
import { errorMessage } from '../util';
import { Logo } from './Logo';
import { Modal } from './Modals';

export function NatalGiftModal() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = async (keep: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await decideNatal(keep);
      closeModal();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal title="Feliz Natal! Este tema é seu" className="natal-gift">
      <div className="natal-gift-head">
        <Logo size={72} />
        <p>O Concord já está com o tema de Natal, com neve, luzinhas e gorro. Quer ficar com ele?</p>
      </div>
      <p className="dim">
        Quem resgatar até 31 de dezembro guarda o tema para sempre e liga ou desliga quando quiser, em Aparência e acessibilidade.
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void answer(false)}>
          Voltar ao meu tema
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void answer(true)} autoFocus>
          Ficar com o tema
        </button>
      </div>
    </Modal>
  );
}
