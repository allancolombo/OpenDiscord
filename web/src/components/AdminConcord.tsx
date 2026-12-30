/** Painel de admin: escrever uma mensagem privada como o perfil oficial do Concord. */
import { useEffect, useState } from 'react';
import { LoaderCircle, Megaphone, Send } from 'lucide-react';
import { api } from '../api';
import { toast, useApp } from '../state';
import { errorMessage } from '../util';
import { RichText } from './Markdown';
import './concord.css';

interface Notice {
  id: string;
  content: string;
  author: string | null;
  everyone: boolean;
  nag: boolean;
  createdAt: number;
  done: boolean;
  sent: number;
  read: number;
}

const MAX = 4000;

export function AdminConcordPanel() {
  const me = useApp((s) => s.me);
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [reach, setReach] = useState(0);
  const [text, setText] = useState('');
  const [everyone, setEveryone] = useState(true);
  const [names, setNames] = useState('');
  const [nag, setNag] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api<{ notices: Notice[]; reach: number }>('/admin/concord-notices')
      .then((r) => {
        setNotices(r.notices);
        setReach(r.reach);
      })
      .catch((err) => setError(errorMessage(err)));
  useEffect(() => void load(), []);

  const list = [...new Set(names.split(/[\s,;]+/).map((n) => n.replace(/^@/, '').toLowerCase()).filter(Boolean))];
  const ready = !!text.trim() && (everyone || list.length > 0);

  async function send(to: string[] | null, test = false) {
    setBusy(true);
    setError(null);
    try {
      await api('/admin/concord-notices', { method: 'POST', body: { text, to, nag } });
      toast(test ? 'Teste enviado para você.' : 'O Concord está entregando a mensagem.');
      if (!test) setText('');
      setConfirming(false);
      setTimeout(() => void load(), 1200);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-concord">
      <header className="admin-games-head">
        <h3>
          <Megaphone size={18} /> Mensagem do Concord
        </h3>
        <p className="settings-help">Sai do perfil oficial, no privado de cada pessoa. Quem bloqueou o Concord não recebe.</p>
      </header>

      <label className="field">
        <span>Mensagem</span>
        <textarea rows={6} maxLength={MAX} value={text} onChange={(e) => (setText(e.target.value), setConfirming(false))} placeholder="Oi! Aqui é o Concord..." />
      </label>
      {text.trim() && (
        <div className="admin-concord-preview" aria-label="Prévia">
          <RichText text={text} />
        </div>
      )}

      <fieldset className="admin-concord-to">
        <legend>Para quem</legend>
        <label>
          <input type="radio" name="concord-to" checked={everyone} onChange={() => (setEveryone(true), setConfirming(false))} /> Todo mundo ({reach})
        </label>
        <label>
          <input type="radio" name="concord-to" checked={!everyone} onChange={() => (setEveryone(false), setConfirming(false))} /> Só algumas pessoas
        </label>
        {!everyone && (
          <input
            aria-label="Nomes de usuário"
            value={names}
            onChange={(e) => (setNames(e.target.value), setConfirming(false))}
            placeholder="@ana, @beto"
          />
        )}
      </fieldset>
      <label className="admin-concord-nag">
        <input type="checkbox" checked={nag} onChange={(e) => setNag(e.target.checked)} />
        <span>
          Cobrar quem não ler <small>O Concord insiste por um dia, com drama. De madrugada ele dorme.</small>
        </span>
      </label>

      {error && <div className="form-error">{error}</div>}
      <div className="admin-concord-actions">
        <button type="button" className="btn" disabled={busy || !text.trim() || !me} onClick={() => void send([me!.username], true)}>
          Testar só em mim
        </button>
        {confirming ? (
          <button type="button" className="btn danger" disabled={busy || !ready} onClick={() => void send(everyone ? null : list)}>
            {busy ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}
            Confirmar: {everyone ? `${reach} pessoas` : `${list.length} ${list.length === 1 ? 'pessoa' : 'pessoas'}`}
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={busy || !ready} onClick={() => setConfirming(true)}>
            <Send size={16} /> Enviar
          </button>
        )}
      </div>

      <h4>Últimas mensagens</h4>
      {notices?.length === 0 && <p className="settings-help">Nenhuma ainda.</p>}
      <ul className="admin-concord-list">
        {notices?.map((n) => (
          <li key={n.id}>
            <p>{n.content}</p>
            <small>
              {new Date(n.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
              {n.author && ` · por ${n.author}`} · {n.everyone ? 'todo mundo' : 'escolhidos'} · {n.done ? `${n.sent} receberam` : `enviando (${n.sent})`} · {n.read} leram
            </small>
          </li>
        ))}
      </ul>
    </div>
  );
}
