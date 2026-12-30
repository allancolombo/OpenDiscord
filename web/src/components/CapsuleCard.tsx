/**
 * Cápsula do tempo, dentro da mensagem do Concord: a caixa para responder, a cena do envelope sendo lacrado
 * e, no dia sorteado do ano seguinte, o envelope aberto. As regras ficam no servidor (concordCapsule.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, PencilLine, Stamp } from 'lucide-react';
import { api } from '../api';
import { calm } from '../motion';
import { cls, errorMessage } from '../util';
import { LiveLogo } from './LiveLogo';
import './concord.css';

interface Capsule {
  year: number;
  closesAt: number;
  editable: boolean;
  sealed: boolean;
  opened: boolean;
  answer: string | null;
  savedAt: number | null;
}

const MAX = 1000;
const SEAL_MS = 2300;

function Envelope({ state, text }: { state: 'sealing' | 'sealed' | 'opened'; text?: string | null }) {
  return (
    <div className={cls('capsule-env', state)} aria-hidden>
      <span className="capsule-back" />
      <span className="capsule-paper">{text?.slice(0, 160)}</span>
      <span className="capsule-front" />
      <span className="capsule-flap" />
      <span className="capsule-ring" />
      <span className="capsule-wax">
        <LiveLogo />
      </span>
    </div>
  );
}

export function CapsuleCard({ year }: { year: number }) {
  const root = useRef<HTMLDivElement>(null);
  // Mudou de altura: avisa a conversa como uma imagem que carregou, para ela continuar no fim (ChatView.tsx).
  useEffect(() => {
    const ro = new ResizeObserver(() => root.current?.dispatchEvent(new Event('load')));
    ro.observe(root.current!);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={root}>
      <CapsuleBody year={year} />
    </div>
  );
}

function CapsuleBody({ year }: { year: number }) {
  const [capsule, setCapsule] = useState<Capsule | null>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'busy' | 'sealing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef(0);
  const box = useRef<HTMLElement>(null);

  // A caixa era menor que o envelope: a cena inteira precisa caber na tela.
  useEffect(() => {
    if (phase === 'sealing') box.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [phase]);

  useEffect(() => {
    api<Capsule>(`/me/capsules/${year}`)
      .then((c) => {
        setCapsule(c);
        setDraft(c.answer ?? '');
      })
      .catch((err) => setError(errorMessage(err)));
    return () => clearTimeout(timer.current);
  }, [year]);

  async function seal() {
    setPhase('busy');
    setError(null);
    try {
      const saved = await api<Capsule>(`/me/capsules/${year}`, { method: 'PUT', body: { answer: draft } });
      setCapsule(saved);
      setEditing(false);
      if (calm()) return setPhase('idle');
      setPhase('sealing');
      timer.current = window.setTimeout(() => setPhase('idle'), SEAL_MS);
    } catch (err) {
      setError(errorMessage(err));
      setPhase('idle');
    }
  }

  if (!capsule) return <div className="capsule">{error ? <p className="form-error">{error}</p> : <LoaderCircle size={18} className="spin" />}</div>;
  const next = year + 1;

  if (capsule.opened) {
    return (
      <section className="capsule" aria-label={`Sua cápsula de ${year}`}>
        <Envelope state="opened" text={capsule.answer} />
        <h4>O que você queria mudar em {next}</h4>
        <blockquote className="capsule-answer">{capsule.answer}</blockquote>
        {capsule.savedAt && <small>Lacrado em {new Date(capsule.savedAt).toLocaleDateString('pt-BR')}. E aí, mudou?</small>}
      </section>
    );
  }

  if (capsule.sealed && !editing) {
    return (
      <section className="capsule" ref={box} aria-label={`Sua cápsula de ${year}, lacrada`}>
        <Envelope state={phase === 'sealing' ? 'sealing' : 'sealed'} text={capsule.answer} />
        <h4 role="status">{phase === 'sealing' ? 'Lacrando...' : 'Lacrada!'}</h4>
        <small>
          Abre num dia surpresa de {next}.{capsule.editable ? ' Dá para mudar até o fim do dia 31/12.' : ' Agora ninguém mexe mais.'}
        </small>
        {capsule.editable && phase === 'idle' && (
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            <PencilLine size={16} /> Mudar resposta
          </button>
        )}
      </section>
    );
  }

  if (!capsule.editable) {
    return (
      <section className="capsule">
        <h4>A cápsula de {year} já fechou</h4>
        <small>Você não deixou uma resposta desta vez. No próximo fim de ano tem mais.</small>
      </section>
    );
  }

  return (
    <form
      className="capsule"
      onSubmit={(e) => {
        e.preventDefault();
        void seal();
      }}
    >
      <label>
        <span>O que você quer mudar em {next}?</span>
        <textarea value={draft} maxLength={MAX} rows={4} placeholder={`Em ${next} eu quero...`} onChange={(e) => setDraft(e.target.value)} />
      </label>
      {error && <p className="form-error">{error}</p>}
      <div className="capsule-actions">
        <small>
          {draft.length}/{MAX} · o app não mostra a resposta a mais ninguém
        </small>
        {editing && (
          <button type="button" className="btn" onClick={() => setEditing(false)}>
            Cancelar
          </button>
        )}
        <button type="submit" className="btn primary" disabled={phase === 'busy' || !draft.trim()}>
          <Stamp size={16} /> Lacrar
        </button>
      </div>
    </form>
  );
}
