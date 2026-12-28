/**
 * Convite direto para um servidor: a lista de amigos e o campo de @usuário (na janela de convidar),
 * o cartão na conversa e o pop-up de quem recebe.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { AtSign, Check, Clock, LoaderCircle, UserPlus, X } from 'lucide-react';
import { loadDetails, replyServerInvite, selectServer } from '../actions';
import { presenceOf } from '../presence';
import { answerLater, listDirectInvites, readServerInvite, sendDirectInvite, useServerInvites } from '../serverInvites';
import { toast, useApp } from '../state';
import type { Message, Presence, User } from '../types';
import { cls, errorMessage, initials } from '../util';
import { Avatar } from './Avatar';
import './MyGames.css';
import './ServerInvites.css';

type Friend = User & { online: boolean; status?: Presence };

function ServerIcon({ server }: { server: { name: string; icon: string | null } }) {
  return (
    <span className="si-icon" aria-hidden>
      {server.icon ? <img src={server.icon} alt="" /> : initials(server.name)}
    </span>
  );
}

/** Dentro da janela "Convidar para…": mandar o convite para um amigo ou para um @usuário. */
export function DirectInvite({ serverId }: { serverId: string }) {
  const relationships = useApp((s) => s.relationships);
  const members = useApp((s) => s.details[serverId]?.members);
  const [text, setText] = useState('');
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!useApp.getState().details[serverId]) void loadDetails(serverId);
    listDirectInvites(serverId).then(
      (ids) => alive && setInvited((s) => new Set([...s, ...ids])),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [serverId]);

  const memberIds = new Set(members?.map((m) => m.id));
  const typed = text.trim().replace(/^@/, '');
  const t = typed.toLowerCase();
  const online = (u: Friend) => presenceOf(u) !== 'offline';
  const friends = Object.values(relationships)
    .filter((r) => r.kind === 'friend' && !r.user.bot && !r.user.deleted)
    .map((r) => r.user as Friend)
    .filter((u) => !t || `${u.displayName} ${u.username}`.toLowerCase().includes(t))
    .sort(
      (a, b) =>
        Number(memberIds.has(a.id)) - Number(memberIds.has(b.id)) ||
        Number(online(b)) - Number(online(a)) ||
        a.displayName.localeCompare(b.displayName, 'pt-BR'),
    );
  const exact = friends.find((u) => u.username.toLowerCase() === t);

  async function invite(to: { userId: string } | { username: string }) {
    if (busy) return;
    setBusy('userId' in to ? to.userId : '@');
    setError(null);
    setSentTo(null);
    try {
      const { user } = await sendDirectInvite(serverId, to);
      setInvited((s) => new Set(s).add(user.id));
      setSentTo(user.displayName);
      if ('username' in to) setText('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!typed) return;
    if (exact && (memberIds.has(exact.id) || invited.has(exact.id))) return;
    void invite(exact ? { userId: exact.id } : { username: typed });
  }

  return (
    <form className="si-direct" onSubmit={submit}>
      <label className="friends-search">
        <AtSign size={16} className="dim" aria-hidden />
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          maxLength={65}
          placeholder="Busque um amigo ou digite um @usuário"
          aria-label="Buscar um amigo ou digitar um @usuário"
          autoComplete="off"
          spellCheck={false}
          autoFocus
        />
      </label>
      <ul className="si-list" aria-label="Quem convidar">
        {friends.map((u) => {
          const state = memberIds.has(u.id) ? 'Já está no servidor' : invited.has(u.id) ? 'Convidado' : null;
          return (
            <li key={u.id} className="si-row">
              <Avatar user={u} size={34} status={presenceOf(u)} />
              <span className="si-names">
                <strong className="truncate">{u.displayName}</strong>
                <span className="dim small truncate">@{u.username}</span>
              </span>
              {state ? (
                <span className="si-state">
                  <Check size={14} aria-hidden /> {state}
                </span>
              ) : (
                <button type="button" className="btn primary sm" onClick={() => void invite({ userId: u.id })} disabled={!!busy} aria-label={`Convidar ${u.displayName}`}>
                  {busy === u.id ? <LoaderCircle size={15} className="spin" aria-hidden /> : <UserPlus size={15} aria-hidden />} Convidar
                </button>
              )}
            </li>
          );
        })}
        {typed && !exact && (
          <li className="si-row">
            <span className="si-at" aria-hidden>
              <AtSign size={16} />
            </span>
            <span className="si-names">
              <strong className="truncate">@{typed}</strong>
              <span className="dim small truncate">Convidar pelo nome de usuário</span>
            </span>
            <button className="btn primary sm" disabled={!!busy} aria-label={`Convidar @${typed}`}>
              {busy === '@' ? <LoaderCircle size={15} className="spin" aria-hidden /> : <UserPlus size={15} aria-hidden />} Convidar
            </button>
          </li>
        )}
        {!typed && friends.length === 0 && <li className="dim small si-empty">Você ainda não tem amigos aqui. Digite o @usuário de quem quer convidar.</li>}
      </ul>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <p className="si-sent" role="status">
        {sentTo && (
          <>
            <Check size={14} aria-hidden /> Convite enviado para {sentTo}. A pessoa entra quando aceitar.
          </>
        )}
      </p>
    </form>
  );
}

/** Responder, com o botão certo ocupado; usado no cartão e no pop-up. */
function useAnswer(messageId: number) {
  const [busy, setBusy] = useState<string | null>(null);
  const answer = async (a: 'accepted' | 'declined' | 'canceled') => {
    setBusy(a);
    try {
      await replyServerInvite(messageId, a);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  return { busy, answer };
}

function AnswerButtons({ busy, answer }: ReturnType<typeof useAnswer>) {
  return (
    <>
      <button type="button" className="btn primary sm" onClick={() => void answer('accepted')} disabled={!!busy}>
        {busy === 'accepted' ? <LoaderCircle size={15} className="spin" aria-hidden /> : <Check size={15} aria-hidden />} Aceitar
      </button>
      <button type="button" className="btn ghost sm" onClick={() => void answer('declined')} disabled={!!busy}>
        {busy === 'declined' ? <LoaderCircle size={15} className="spin" aria-hidden /> : <X size={15} aria-hidden />} Recusar
      </button>
    </>
  );
}

/** Cartão do convite na conversa. */
export function ServerInviteCard({ message, author }: { message: Message; author: { displayName: string } }) {
  const meId = useApp((s) => s.me?.id);
  const other = useApp((s) => s.dms.find((d) => d.id === message.channelId)?.recipient);
  const invite = readServerInvite(message);
  const member = useApp((s) => !!invite && s.servers.some((x) => x.id === invite.server.id));
  const reply = useAnswer(message.id);
  if (!invite) return null;
  const { server, status } = invite;
  const mine = message.author.id === meId;
  const otherName = other?.displayName ?? 'a pessoa';

  const statusText = {
    pending: mine ? `Esperando ${otherName} responder` : null,
    accepted: mine ? `${otherName} aceitou` : 'Você aceitou',
    declined: mine ? `${otherName} recusou` : 'Você recusou',
    canceled: mine ? 'Você cancelou o convite' : `${author.displayName} cancelou o convite`,
    expired: 'Este convite não vale mais',
  }[status];
  const StatusIcon = status === 'accepted' ? Check : status === 'pending' ? Clock : X;

  return (
    <div id={`msg-${message.id}`} className="msg system game-invite">
      <article className={cls('gi-card', status)} aria-label={`Convite para o servidor ${server.name}`}>
        <ServerIcon server={server} />
        <div className="gi-card-body">
          <p className="gi-card-who">
            {mine ? (
              <>
                Você convidou <strong>{otherName}</strong> para o servidor
              </>
            ) : (
              <>
                <strong>{author.displayName}</strong> te convidou para o servidor
              </>
            )}
          </p>
          <p className="gi-card-game">{server.name}</p>
          <div className="gi-card-status" aria-live="polite">
            {statusText && (
              <span className={cls('gi-status', status)}>
                <StatusIcon size={14} aria-hidden /> {statusText}
              </span>
            )}
          </div>
          {status === 'pending' && (
            <div className="gi-card-actions">
              {mine ? (
                <button type="button" className="link-button" onClick={() => void reply.answer('canceled')} disabled={!!reply.busy}>
                  Cancelar convite
                </button>
              ) : (
                <AnswerButtons {...reply} />
              )}
            </div>
          )}
          {!mine && status === 'accepted' && member && (
            <div className="gi-card-actions">
              <button type="button" className="btn ghost sm" onClick={() => void selectServer(server.id).catch((err) => toast(errorMessage(err)))}>
                Ir para {server.name}
              </button>
            </div>
          )}
        </div>
      </article>
    </div>
  );
}

/** Pop-up de quem recebeu um convite: aceitar, recusar ou deixar para depois. */
export function ServerInvitePopup() {
  // Uma chamada tocando ocupa o mesmo lugar e tem pressa: o convite espera.
  const ringing = useApp((s) => !!s.incomingCall);
  const message = useServerInvites((s) => s.pending[0]);
  if (!message || ringing) return null;
  return <Popup key={message.id} message={message} />;
}

function Popup({ message }: { message: Message }) {
  const reply = useAnswer(message.id);
  const more = useServerInvites((s) => s.pending.length - 1);
  const invite = readServerInvite(message);
  if (!invite) return null;
  const { server } = invite;
  return (
    <div className="si-popup" role="dialog" aria-label={`Convite para o servidor ${server.name}`}>
      <button type="button" className="icon-btn xs si-later" onClick={() => answerLater(message.id)} title="Responder depois" aria-label="Responder depois">
        <X size={16} />
      </button>
      <ServerIcon server={server} />
      <div className="si-popup-text" role="status">
        <span className="si-popup-who">
          <Avatar user={message.author} size={20} />
          <span>
            <strong>{message.author.displayName}</strong> <span className="dim">@{message.author.username}</span> te convidou para o servidor
          </span>
        </span>
        <strong className="si-popup-name">{server.name}</strong>
        {more > 0 && <span className="dim small">{more === 1 ? 'Mais 1 convite esperando' : `Mais ${more} convites esperando`}</span>}
      </div>
      <div className="si-popup-actions">
        <AnswerButtons {...reply} />
      </div>
    </div>
  );
}
