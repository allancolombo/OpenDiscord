/** Status personalizado (U4): editor e a linha que aparece embaixo do nome. */
import { useState } from 'react';
import { Smile, X } from 'lucide-react';
import { clearCustomStatus, liveStatus, setCustomStatus, type StatusDuration } from '../actions';
import { EmojiPicker } from '../emoji/EmojiPicker';
import { closeModal, toast, useApp } from '../state';
import type { User } from '../types';
import { cls, errorMessage } from '../util';
import { Modal } from './Modals';

const DURATIONS: { value: StatusDuration; label: string }[] = [
  { value: '30m', label: '30 minutos' },
  { value: '1h', label: '1 hora' },
  { value: '4h', label: '4 horas' },
  { value: 'today', label: 'Hoje' },
  { value: 'never', label: 'Não apagar' },
];

/** "Jogando X" (app desktop) ou, sem jogo, o emoji e texto do status (some sozinho quando vence). */
export function StatusLine({ user, className }: { user: Pick<User, 'customStatus'> & { id?: string }; className?: string }) {
  const game = useApp((s) => (user.id ? s.activities[user.id] : undefined));
  const cs = liveStatus(user);
  if (game) {
    return (
      <span className={cls('status-line game-line truncate', className)} title={`Jogando ${game.name}${game.detail ? ` · ${game.detail}` : ''}`}>
        {game.icon && <img className="game-icon" src={game.icon} alt="" />}
        Jogando <strong>{game.name}</strong>
        {game.detail && <span className="game-line-detail"> · {game.detail}</span>}
      </span>
    );
  }
  if (!cs) return null;
  return (
    <span className={cls('status-line truncate', className)} title={`${cs.emoji ?? ''} ${cs.text}`.trim()}>
      {cs.emoji && <span className="status-emoji">{cs.emoji}</span>}
      {cs.text}
    </span>
  );
}

export function CustomStatusModal() {
  const me = useApp((s) => s.me)!;
  const current = liveStatus(me);
  const [text, setText] = useState(current?.text ?? '');
  const [emoji, setEmoji] = useState<string | null>(current?.emoji ?? null);
  const [duration, setDuration] = useState<StatusDuration>('today');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      closeModal();
    } catch (err) {
      toast(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="Status personalizado" subtitle="Aparece embaixo do seu nome na lista de membros e no seu cartão.">
      <div className="field">
        <span>O que está rolando?</span>
        <div className="status-input">
          <button
            type="button"
            className="icon-btn status-emoji-btn"
            onClick={() => setPicker((p) => !p)}
            aria-label={emoji ? `Emoji ${emoji}, trocar` : 'Escolher emoji'}
          >
            {emoji ?? <Smile size={20} />}
          </button>
          <input
            value={text}
            maxLength={128}
            placeholder="Ex.: estudando para a prova"
            aria-label="Texto do status"
            onChange={(e) => setText(e.target.value)}
            autoFocus
          />
          {(text || emoji) && (
            <button
              type="button"
              className="icon-btn xs"
              aria-label="Limpar"
              onClick={() => {
                setText('');
                setEmoji(null);
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        {picker && (
          <EmojiPicker
            className="status-picker"
            onClose={() => setPicker(false)}
            onPick={(e) => {
              setEmoji(e);
              setPicker(false);
            }}
          />
        )}
      </div>
      <label className="field">
        <span>Apagar depois de</span>
        <select className="select" value={duration} onChange={(e) => setDuration(e.target.value as StatusDuration)} aria-label="Apagar depois de">
          {DURATIONS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <div className="modal-actions">
        {current && (
          <button className="btn ghost danger-text" disabled={busy} onClick={() => void run(clearCustomStatus)}>
            Tirar status
          </button>
        )}
        <div className="spacer" />
        <button className="btn ghost" onClick={closeModal}>
          Cancelar
        </button>
        <button className="btn primary" disabled={busy || (!text.trim() && !emoji)} onClick={() => void run(() => setCustomStatus(text, emoji, duration))}>
          Salvar
        </button>
      </div>
    </Modal>
  );
}
