/** O Concord na tela, cobrando quem ainda não leu a mensagem dele. Dá para encolher, mas ele não vai embora. */
import { ChevronDown, MessageCircleHeart } from 'lucide-react';
import { openConcordNag } from '../actions';
import { useConcordNag } from '../concordNag';
import { useApp } from '../state';
import { cls } from '../util';
import { LiveLogo } from './LiveLogo';
import './concord.css';

/** Barra falsa de "excluindo": só enfeite da piada. */
const FAKE_PROGRESS: Record<number, number> = { 4: 3, 5: 99 };

export function ConcordBubble() {
  const { nag, small } = useConcordNag();
  const dnd = useApp((s) => s.myStatus === 'dnd');
  if (!nag || dnd) return null;
  const progress = FAKE_PROGRESS[nag.step];
  return (
    <aside className={cls('concord-nag', small && 'small', nag.joke && 'angry')} aria-label="Aviso do Concord" key={`${nag.messageId}-${nag.step}`}>
      {!small && (
        <div className="concord-nag-bubble" role="status">
          <button type="button" className="concord-nag-min" aria-label="Encolher o aviso" onClick={() => useConcordNag.setState({ small: true })}>
            <ChevronDown size={16} />
          </button>
          <strong>{nag.title}</strong>
          <p>{nag.text}</p>
          {progress !== undefined && <i className="concord-nag-bar" style={{ '--at': `${progress}%` } as React.CSSProperties} aria-hidden />}
          <button type="button" className="btn primary" onClick={() => void openConcordNag(nag)}>
            <MessageCircleHeart size={16} /> Ver mensagem
          </button>
          {nag.joke && <small>É brincadeira: o Concord não mexe nos seus arquivos.</small>}
        </div>
      )}
      <button
        type="button"
        className="concord-nag-face"
        aria-label={small ? 'Mostrar o aviso do Concord' : 'Ver a mensagem do Concord'}
        onClick={() => (small ? useConcordNag.setState({ small: false }) : void openConcordNag(nag))}
      >
        <LiveLogo follow dance />
        <b aria-hidden>!</b>
      </button>
    </aside>
  );
}
