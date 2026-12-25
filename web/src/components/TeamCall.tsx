/**
 * "Chamar pro time": o botão na caixa de mensagem, a janela que mostra quem tem o mesmo jogo e está
 * disponível, e o cartão no canal, com as vagas e "Entrar no time".
 */
import { useContext, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { Check, Gamepad2, LoaderCircle, LogOut, Trash, Users, Volume2, X } from 'lucide-react';
import { confirmDeleteMessage, openVoiceChannel } from '../actions';
import { closeModal, openModal, toast, useApp } from '../state';
import {
  answerTeamCall,
  isFree,
  isTeamOver,
  loadTeamOptions,
  readTeamCall,
  saveSlots,
  sendTeamCall,
  slotsFor,
  TEAM_SLOTS_MAX,
  type TeamOptions,
  type TeamPerson,
} from '../teamCall';
import type { Message } from '../types';
import { cls, errorMessage, formatDateTime } from '../util';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';
import { useActivity, useNow } from './GameActivity';
import { MentionContext, RichText } from './Markdown';
import { Modal } from './Modals';
import { GameCover } from './MyGames';
import './TeamCall.css';

export function TeamCallButton({ serverId, channelId }: { serverId: string; channelId: string }) {
  const meId = useApp((s) => s.me?.id);
  const playing = useActivity(meId);
  const label = playing ? `Chamar pro time de ${playing.name}` : 'Chamar pro time';
  return (
    <button
      type="button"
      className={cls('composer-btn', playing && 'team-live')}
      onClick={() => openModal({ type: 'teamCall', serverId, channelId })}
      title={label}
      aria-label={label}
    >
      <Gamepad2 size={22} />
    </button>
  );
}

const subText = (p: TeamPerson, game: string) =>
  p.withYou
    ? 'Já está na chamada com você'
    : p.playingNow
      ? `Jogando ${game} agora`
      : p.other
        ? `Jogando ${p.other}`
        : p.status === 'idle'
          ? 'Ausente'
          : 'Online';

/** Livres primeiro (quem já está no jogo na frente), depois os outros. */
const rank = (p: TeamPerson) => (isFree(p) ? (p.playingNow ? 0 : 1) : 2);

export function TeamCallModal({ serverId, channelId }: { serverId: string; channelId: string }) {
  const details = useApp((s) => s.details[serverId]);
  const [key, setKey] = useState<string | null>(null);
  const [data, setData] = useState<TeamOptions | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [slots, setSlots] = useState(4);
  const [voiceId, setVoiceId] = useState('');
  const [wait, setWait] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    loadTeamOptions(channelId, key)
      .then((d) => {
        if (!alive) return;
        // O canal de voz começa no que eu estou; trocar de jogo não mexe no que já escolhi.
        if (!data) setVoiceId(d.voiceChannelId ?? '');
        setData(d);
        setPicked(d.people.filter(isFree).map((p) => p.userId));
        setWait(Math.ceil(d.retryAfter / 1000));
        if (d.game) setSlots(slotsFor(d.game.key));
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [channelId, key]);

  // Espera entre uma chamada e outra.
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => window.clearInterval(t);
  }, [waiting]);

  const members = useMemo(() => new Map(details?.members.map((m) => [m.id, m])), [details?.members]);
  if (!details) return null;
  const channel = details.channels.find((c) => c.id === channelId);
  const voiceChannels = details.channels.filter((c) => c.type === 'voice');
  const game = data?.game ?? null;
  const people = [...(data?.people ?? [])]
    .filter((p) => members.has(p.userId))
    .sort((a, b) => rank(a) - rank(b) || members.get(a.userId)!.displayName.localeCompare(members.get(b.userId)!.displayName, 'pt-BR'));
  const chosen = picked.filter((id) => members.has(id));
  const all = people.length > 0 && chosen.length === people.length;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!game || !chosen.length) return;
    setBusy(true);
    setError(null);
    try {
      await sendTeamCall(channelId, { key: game.key, userIds: chosen.slice(0, 50), slots: slots || null, voiceChannelId: voiceId || null });
      saveSlots(game.key, slots);
      closeModal();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="Chamar pro time" hideTitle className="gi-modal team-modal">
      <form onSubmit={submit} noValidate>
        <header className="gi-head">
          {game ? <GameCover game={game} size="square" /> : <span className="team-icon"><Gamepad2 size={24} aria-hidden /></span>}
          <div>
            <h2 className="gi-title" aria-hidden>
              Chamar pro time
            </h2>
            <p className="gi-game truncate">
              {game ? (game.playingNow ? `Você está jogando ${game.name}` : game.name) : 'Marca no chat quem tem o mesmo jogo'}
            </p>
          </div>
        </header>

        {!data ? (
          !error && (
            <p className="dim small gi-empty" role="status">
              <LoaderCircle size={14} className="spin" aria-hidden /> Vendo qual jogo está aberto…
            </p>
          )
        ) : data.games.length === 0 ? (
          <div className="team-none">
            <p>Ainda não vi nenhum jogo seu. Adicione um para poder chamar a galera.</p>
            <button type="button" className="btn primary sm" onClick={() => openModal({ type: 'addGame' })}>
              Adicionar jogo
            </button>
          </div>
        ) : (
          <>
            <label className="field">
              <span>{game ? 'Jogo' : 'Não vi nenhum jogo aberto. Qual vai ser?'}</span>
              <select className="select" value={game?.key ?? ''} onChange={(e) => setKey(e.target.value || null)} disabled={busy}>
                {!game && <option value="">Escolha o jogo…</option>}
                {data.games.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.name}
                    {g.playingNow ? ' (jogando agora)' : ''}
                  </option>
                ))}
              </select>
            </label>

            {game && (
              <>
                <div className="gi-section">
                  <h3 id="team-people">
                    <Users size={13} aria-hidden /> Têm o jogo e estão aqui — {people.length}
                  </h3>
                  {people.length > 1 && (
                    <button type="button" className="link-button gi-all" onClick={() => setPicked(all ? [] : people.map((p) => p.userId))}>
                      {all ? 'Desmarcar todos' : 'Marcar todos'}
                    </button>
                  )}
                </div>
                <div className={cls('gi-list', loading && 'team-loading')} role="group" aria-labelledby="team-people" aria-busy={loading}>
                  {people.length === 0 ? (
                    <p className="dim small gi-empty">
                      Ninguém com {game.name} está disponível neste canal agora. Quem está offline ou em Não perturbe não é chamado.
                    </p>
                  ) : (
                    <ul>
                      {people.map((p) => {
                        const m = members.get(p.userId)!;
                        const on = picked.includes(p.userId);
                        const sub = subText(p, game.name);
                        return (
                          <li key={p.userId}>
                            <label className={cls('group-pick gi-pick', on && 'on')}>
                              <Avatar user={m} size={34} status={p.status} />
                              <span className="gi-pick-names">
                                <strong className="truncate">{m.displayName}</strong>
                                <span className={cls('gi-pick-sub truncate', p.playingNow && !p.withYou && 'live')}>{sub}</span>
                              </span>
                              <input type="checkbox" checked={on} onChange={() => toggle(p.userId)} aria-label={`${m.displayName}, ${sub}`} />
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <div className="gi-row">
                  <label className="field">
                    <span>Quantos faltam</span>
                    <select className="select" value={slots} onChange={(e) => setSlots(Number(e.target.value))} disabled={busy}>
                      {Array.from({ length: TEAM_SLOTS_MAX }, (_, i) => (
                        <option key={i} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                      <option value={0}>Sem limite</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Canal de voz</span>
                    <select className="select" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} disabled={busy}>
                      <option value="">Nenhum</option>
                      {voiceChannels.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          {!!data?.games.length && (
            <button type="submit" className="btn primary" disabled={!game || !chosen.length || busy || loading || waiting}>
              {waiting
                ? `Espere ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')} para chamar de novo`
                : chosen.length
                  ? `Chamar ${chosen.length === 1 ? '1 pessoa' : `${chosen.length} pessoas`}${channel ? ` em #${channel.name}` : ''}`
                  : 'Escolha quem chamar'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

const CALLED_SHOWN = 8;

export function TeamCallCard({ message, author, canDelete }: { message: Message; author: { displayName: string }; canDelete: boolean }) {
  const meId = useApp((s) => s.me?.id);
  const blocked = useApp((s) => s.relationships[message.author.id]?.kind === 'blocked');
  const details = useContext(MentionContext);
  const inVoice = useVoice((s) => (s.status === 'idle' ? null : s.channelId));
  const now = useNow(60_000);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const call = readTeamCall(message);
  if (!call || blocked) return null;

  const { game, slots, joined, called } = call;
  const mine = message.author.id === meId;
  const inside = !!meId && joined.includes(meId);
  const over = isTeamOver(call, now);
  const left = slots === null ? null : Math.max(0, slots - joined.length);
  const full = left === 0;
  const calledMe = !!meId && called.includes(meId);
  // O canal só aparece para quem o vê.
  const voice = call.voiceChannelId ? details?.channels.find((c) => c.id === call.voiceChannelId) : undefined;
  const person = (id: string) => details?.members.find((m) => m.id === id);
  const team = [message.author.id, ...joined];
  const shown = more ? called : called.slice(0, CALLED_SHOWN);

  const act = async (action: 'join' | 'leave' | 'close') => {
    setBusy(true);
    try {
      await answerTeamCall(message.id, action);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const status = over
    ? 'Chamada encerrada'
    : full
      ? 'Time completo!'
      : left === null
        ? 'Sem limite de vagas'
        : left === 1
          ? 'Falta 1'
          : `Faltam ${left}`;

  return (
    <div id={`msg-${message.id}`} className={cls('msg system game-invite team-call', calledMe && !over && 'mentions-me')}>
      <article
        className={cls('gi-card', over && 'canceled', full && !over && 'full')}
        style={{ '--game-color': game.color ?? '#5865f2' } as CSSProperties}
        aria-label={`Chamada pro time de ${game.name}`}
      >
        <GameCover game={game} size="square" />
        <div className="gi-card-body">
          <p className="gi-card-who">
            {mine ? 'Você está' : <><strong>{author.displayName}</strong> está</>} chamando pro time
            <span className="msg-time"> {formatDateTime(message.createdAt)}</span>
          </p>
          <p className="gi-card-game">{game.name}</p>
          <div className="team-called">
            <RichText text={shown.map((id) => `<@${id}>`).join(' ')} />
            {called.length > shown.length && (
              <button type="button" className="link-button" onClick={() => setMore(true)}>
                e mais {called.length - shown.length}
              </button>
            )}
          </div>
          <div className="team-row">
            <ul aria-label="No time">
              {team.map((id) => {
                const m = person(id) ?? (id === message.author.id ? { ...message.author, displayName: author.displayName } : undefined);
                const name = m?.displayName ?? 'Alguém';
                return (
                  <li key={id} title={name}>
                    <Avatar user={m} size={30} />
                    <span className="sr-only">{name}</span>
                  </li>
                );
              })}
              {!over &&
                Array.from({ length: Math.min(left ?? 0, 9) }, (_, i) => (
                  <li key={`vaga-${i}`} className="team-slot" aria-hidden />
                ))}
            </ul>
            <span className={cls('gi-status', full && !over && 'accepted')} aria-live="polite">
              {full && !over && <Check size={14} aria-hidden />}
              {status}
            </span>
          </div>
          <div className="gi-card-actions">
            {!over && !mine && !inside && !full && (
              <button type="button" className="btn primary sm" onClick={() => void act('join')} disabled={busy}>
                {busy ? <LoaderCircle size={15} className="spin" aria-hidden /> : <Check size={15} aria-hidden />} Entrar no time
              </button>
            )}
            {!over && voice && (mine || inside) && inVoice !== voice.id && (
              <button type="button" className="btn primary sm" onClick={() => void openVoiceChannel(message.serverId, voice.id).catch((err) => toast(errorMessage(err)))}>
                <Volume2 size={15} aria-hidden /> Entrar em {voice.name}
              </button>
            )}
            {!over && inside && (
              <button type="button" className="btn ghost sm" onClick={() => void act('leave')} disabled={busy}>
                <LogOut size={15} aria-hidden /> Sair do time
              </button>
            )}
            {!over && mine && (
              <button type="button" className="btn ghost sm" onClick={() => void act('close')} disabled={busy}>
                <X size={15} aria-hidden /> Encerrar
              </button>
            )}
          </div>
        </div>
        {(canDelete || mine) && (
          <button className="icon-btn xs team-delete" onClick={() => confirmDeleteMessage(message)} title="Apagar chamada" aria-label="Apagar chamada">
            <Trash size={14} />
          </button>
        )}
      </article>
    </div>
  );
}
