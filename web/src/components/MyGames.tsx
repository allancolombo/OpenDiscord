/**
 * Início › Meus games: os jogos que eu jogo (detectados pelo app, da Steam ou postos à mão).
 * Clicar num jogo mostra "Chamar pra jogar", que abre a lista de amigos (primeiro os que também
 * jogam), com dia/hora e lugar (servidor e canal de voz) opcionais. O convite chega como um card
 * na conversa com cada amigo (GameInviteCard), com Aceitar e Recusar.
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  CalendarClock,
  Check,
  Clock,
  Gamepad2,
  LoaderCircle,
  MonitorDown,
  Plus,
  Search,
  Server,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { loadDetails, openVoiceChannel, selectServer } from '../actions';
import {
  addMyGame,
  answerGameInvite,
  hourText,
  inviteSentence,
  loadMyGames,
  loadPlayers,
  readInvite,
  removeMyGame,
  searchCatalog,
  sendGameInvite,
  steamHeader,
  useMyGames,
  whenText,
  type CatalogGame,
  type GamePlayer,
  type GameSource,
  type InviteGame,
  type MyGame,
} from '../myGames';
import { presenceOf } from '../presence';
import { closeModal, openModal, toast, useApp } from '../state';
import type { Message, Presence, User } from '../types';
import { cls, errorMessage, initials } from '../util';
import { Avatar } from './Avatar';
import { contextMenuProps } from './ContextMenu';
import { formatLong } from './GameActivity';
import { Modal } from './Modals';
import './MyGames.css';


const SOURCE_LABEL: Record<GameSource, string> = {
  app: 'Detectado pelo app',
  steam: 'Steam',
  manual: 'Adicionado por você',
};

/** "há 5 min", "há 3 h", "ontem", "há 4 dias", "há 2 meses". */
function agoText(ms: number, now = Date.now()): string {
  const min = Math.floor((now - ms) / 60000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'ontem';
  if (d < 45) return `há ${d} dias`;
  const m = Math.round(d / 30);
  return m < 12 ? `há ${m} meses` : `há mais de ${Math.floor(m / 12) === 1 ? 'um ano' : `${Math.floor(m / 12)} anos`}`;
}

/** Capa do jogo: a larga da Steam, senão o ícone sobre a cor do jogo. */
export function GameCover({ game, size = 'wide' }: { game: InviteGame; size?: 'wide' | 'square' }) {
  const [step, setStep] = useState(0);
  const color = game.color ?? '#5865f2';
  // Steam: capa fixa da loja; se não existir, a do servidor (jogos novos); depois o ícone.
  const steam = size === 'wide' && game.appid && step < 2 ? (step === 0 ? steamHeader(game.appid) : `/api/steam/cover/${game.appid}`) : null;
  return (
    <span className={cls('mg-cover', size, steam && 'photo')} style={{ '--game-color': color } as CSSProperties} aria-hidden>
      {steam ? (
        <img src={steam} alt="" loading="lazy" draggable={false} onError={() => setStep((s) => s + 1)} />
      ) : game.icon ? (
        <img className="mg-cover-icon" src={game.icon} alt="" loading="lazy" draggable={false} />
      ) : (
        <Gamepad2 size={size === 'wide' ? 34 : 20} />
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Aba "Meus games"
// ---------------------------------------------------------------------------

export function MyGamesView() {
  const { games, loading, error } = useMyGames();
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    void loadMyGames();
  }, []);
  // Esc fecha as ações do jogo aberto.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !useApp.getState().modal && setOpen(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const shown = useMemo(() => {
    const t = filter.trim().toLowerCase();
    return (games ?? []).filter((g) => !t || g.name.toLowerCase().includes(t));
  }, [games, filter]);

  return (
    <section className="mg" aria-labelledby="mg-title">
      <div className="mg-head">
        <h2 id="mg-title" className="friends-count mg-title">
          Meus games{games ? ` — ${games.length}` : ''}
        </h2>
        <div className="mg-tools">
          {!!games?.length && (
            <label className="friends-search mg-search">
              <Search size={16} className="dim" aria-hidden />
              <input placeholder="Buscar nos meus jogos" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Buscar nos meus jogos" />
            </label>
          )}
          <button type="button" className="btn primary mg-add" onClick={() => openModal({ type: 'addGame' })}>
            <Plus size={16} aria-hidden /> Adicionar jogo
          </button>
        </div>
      </div>
      <p className="mg-note dim">
        Jogos que o app do Concord no computador viu você jogar, os da sua Steam e os que você adicionou. Clique num jogo para
        chamar amigos.
      </p>

      {error && !games ? (
        <div className="mg-empty" role="alert">
          <p>{error}</p>
          <button type="button" className="btn ghost" onClick={() => void loadMyGames()}>
            Tentar de novo
          </button>
        </div>
      ) : !games ? (
        <div className="mg-loading" role="status">
          <LoaderCircle size={20} className="spin" aria-hidden /> Carregando seus jogos…
        </div>
      ) : games.length === 0 ? (
        <div className="mg-empty">
          <span className="mg-empty-icon" aria-hidden>
            <Gamepad2 size={34} />
          </span>
          <h3>Nenhum jogo por aqui ainda</h3>
          <p className="dim">
            Seus jogos aparecem sozinhos quando o app do Concord no computador vê você jogando ou quando você conecta a Steam.
            Também dá para adicionar um agora.
          </p>
          <div className="welcome-actions">
            <button type="button" className="btn primary" onClick={() => openModal({ type: 'addGame' })}>
              <Plus size={16} aria-hidden /> Adicionar jogo
            </button>
            <button type="button" className="btn ghost" onClick={() => openModal({ type: 'voiceSettings', tab: 'connections' })}>
              <MonitorDown size={16} aria-hidden /> Conectar a Steam
            </button>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <p className="dim mg-none">Nenhum jogo com esse nome.</p>
      ) : (
        <ul className="mg-grid" aria-busy={loading}>
          {shown.map((g) => (
            <GameTile key={g.key} game={g} open={open === g.key} onToggle={() => setOpen((k) => (k === g.key ? null : g.key))} />
          ))}
        </ul>
      )}
    </section>
  );
}

function GameTile({ game, open, onToggle }: { game: MyGame; open: boolean; onToggle: () => void }) {
  const relationships = useApp((s) => s.relationships);
  const id = useId();
  const firstAction = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const friends = game.friends.map((fid) => relationships[fid]?.user).filter((u): u is NonNullable<typeof u> => !!u);
  useEffect(() => {
    if (open) firstAction.current?.focus();
    // Fechou (Esc) com o foco nas ações que sumiram: volta para o jogo.
    else if (wasOpen.current && (document.activeElement === document.body || !document.activeElement)) main.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const invite = () => openModal({ type: 'gameInvite', game: pickInviteGame(game) });
  const remove = () =>
    openModal({
      type: 'confirm',
      title: `Tirar ${game.name}`,
      message: game.sources.includes('manual') && game.sources.length === 1
        ? `${game.name} sai de Meus games. Você pode adicionar de novo quando quiser.`
        : `${game.name} sai de Meus games e não volta sozinho, mesmo que você jogue de novo. Para trazer de volta, use "Adicionar jogo".`,
      confirmLabel: 'Tirar da lista',
      danger: true,
      onConfirm: () => removeMyGame(game.key).then(() => toast(`${game.name} saiu de Meus games.`)),
    });

  const when = game.playingNow
    ? 'Jogando agora'
    : game.lastPlayed
      ? `Jogado ${agoText(game.lastPlayed)}`
      : game.addedAt
        ? 'Adicionado por você'
        : null;

  return (
    <li className={cls('mg-tile', open && 'open', game.playingNow && 'live')} style={{ '--game-color': game.color ?? '#5865f2' } as CSSProperties}>
      <button
        ref={main}
        type="button"
        className="mg-tile-main"
        aria-expanded={open}
        aria-controls={`${id}-actions`}
        onClick={onToggle}
        {...contextMenuProps(
          () => [
            { label: 'Chamar pra jogar', onClick: invite },
            'sep',
            { label: 'Tirar da lista', danger: true, onClick: remove },
          ],
          game.name,
        )}
      >
        <GameCover game={game} />
        <span className="mg-tile-body">
          <span className="mg-tile-name truncate" title={game.name}>
            {game.name}
          </span>
          {when && <span className={cls('mg-tile-when', game.playingNow && 'live')}>{when}</span>}
          <span className="mg-tile-meta">
            {game.totalMs >= 60_000 && (
              <span>
                <Clock size={12} aria-hidden /> {formatLong(game.totalMs)}
              </span>
            )}
            <span className="sr-only">Fontes: {game.sources.map((s) => SOURCE_LABEL[s]).join(', ')}.</span>
            <span className="mg-sources" aria-hidden>
              {game.sources.map((s) => (
                <span key={s} className={cls('mg-source', `src-${s}`)} title={SOURCE_LABEL[s]}>
                  {s === 'app' ? 'App' : s === 'steam' ? 'Steam' : 'Manual'}
                </span>
              ))}
            </span>
          </span>
          {friends.length > 0 && (
            <span className="mg-tile-friends">
              <span className="mg-faces" aria-hidden>
                {friends.slice(0, 3).map((u) => (
                  <Avatar key={u.id} user={u} size={20} />
                ))}
              </span>
              <span>
                {friends.length === 1 ? `${friends[0]!.displayName} também joga` : `${friends.length} amigos jogam`}
                {game.friendsNow.length > 0 && <strong className="mg-now"> · {game.friendsNow.length} agora</strong>}
              </span>
            </span>
          )}
        </span>
      </button>
      {open && (
        <div id={`${id}-actions`} className="mg-tile-actions" role="group" aria-label={`Ações de ${game.name}`}>
          <button ref={firstAction} type="button" className="btn primary" onClick={invite}>
            <UserPlus size={16} aria-hidden /> Chamar pra jogar
          </button>
          <button type="button" className="icon-btn mg-remove" onClick={remove} title="Tirar da lista" aria-label={`Tirar ${game.name} da lista`}>
            <Trash2 size={17} aria-hidden />
            <span className="mg-remove-text" aria-hidden>
              Tirar da lista
            </span>
          </button>
        </div>
      )}
    </li>
  );
}

const pickInviteGame = (g: InviteGame): InviteGame => ({ key: g.key, name: g.name, icon: g.icon, color: g.color, appid: g.appid });

// ---------------------------------------------------------------------------
// Adicionar jogo (catálogo)
// ---------------------------------------------------------------------------

export function AddGameModal() {
  const mine = useMyGames((s) => s.games);
  const [text, setText] = useState('');
  const [results, setResults] = useState<CatalogGame[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const have = useMemo(() => new Set(mine?.map((g) => g.key) ?? []), [mine]);

  useEffect(() => {
    const t = text.trim();
    if (t.length < 2) {
      setResults(null);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchCatalog(t)
        .then((list) => alive && setResults(list))
        .catch((err) => alive && toast(errorMessage(err)))
        .finally(() => alive && setSearching(false));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [text]);

  const add = async (g: CatalogGame) => {
    setBusy(g.key);
    try {
      await addMyGame(g.key);
      toast(`${g.name} entrou em Meus games.`);
      closeModal();
    } catch (err) {
      toast(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <Modal title="Adicionar jogo" subtitle="Procure no catálogo do Concord. O jogo entra na sua lista e seus amigos veem que você joga.">
      <label className="friends-search mg-modal-search">
        <Search size={16} className="dim" aria-hidden />
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Nome do jogo (ex.: Valorant)"
          aria-label="Nome do jogo"
          aria-describedby="mg-add-status"
        />
        {searching && <LoaderCircle size={16} className="spin dim" aria-hidden />}
      </label>
      <p id="mg-add-status" className="sr-only" aria-live="polite">
        {results ? `${results.length} jogos encontrados` : ''}
      </p>
      <ul className="mg-results">
        {results?.length === 0 && <li className="dim small mg-results-empty">Nenhum jogo com esse nome no catálogo.</li>}
        {results?.map((g) => {
          const added = have.has(g.key);
          return (
            <li key={g.key}>
              <button type="button" className="mg-result" onClick={() => void add(g)} disabled={added || !!busy}>
                <GameCover game={{ ...g, appid: null }} size="square" />
                <span className="truncate">{g.name}</span>
                {busy === g.key ? (
                  <LoaderCircle size={16} className="spin" aria-hidden />
                ) : added ? (
                  <span className="mg-result-tag">
                    <Check size={14} aria-hidden /> Na lista
                  </span>
                ) : (
                  <Plus size={16} className="dim" aria-hidden />
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={closeModal}>
          Fechar
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Chamar pra jogar
// ---------------------------------------------------------------------------

type Friend = User & { online: boolean; status?: Presence };

/** Próxima hora cheia (ou meia hora), para começar o seletor num horário que faz sentido. */
function nextSlot(): Date {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  return d;
}
const pad = (n: number) => String(n).padStart(2, '0');
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function GameInviteModal({ game, preselect = [] }: { game: InviteGame; preselect?: string[] }) {
  const relationships = useApp((s) => s.relationships);
  const servers = useApp((s) => s.servers);
  const details = useApp((s) => s.details);
  const [players, setPlayers] = useState<Map<string, GamePlayer> | null>(null);
  const [picked, setPicked] = useState<string[]>(preselect);
  const [filter, setFilter] = useState('');
  const [scheduled, setScheduled] = useState(false);
  const slot = useMemo(nextSlot, []);
  const [date, setDate] = useState(dateValue(slot));
  const [time, setTime] = useState(timeValue(slot));
  const [serverId, setServerId] = useState('');
  const [channelId, setChannelId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();

  useEffect(() => {
    let alive = true;
    loadPlayers(game.key)
      .then((list) => alive && setPlayers(new Map(list.map((p) => [p.userId, p]))))
      .catch(() => alive && setPlayers(new Map()));
    return () => {
      alive = false;
    };
  }, [game.key]);

  // Canais de voz do servidor escolhido (carrega o servidor se ainda não abri).
  useEffect(() => {
    setChannelId('');
    if (serverId && !useApp.getState().details[serverId]) void loadDetails(serverId);
  }, [serverId]);
  const voiceChannels = serverId ? (details[serverId]?.channels ?? []).filter((c) => c.type === 'voice') : [];
  const channelsLoading = !!serverId && !details[serverId];

  const friends = useMemo(
    () => Object.values(relationships).filter((r) => r.kind === 'friend' && !r.user.bot && !r.user.deleted).map((r) => r.user as Friend),
    [relationships],
  );
  const online = (u: Friend) => presenceOf(u) !== 'offline';
  const byName = (a: Friend, b: Friend) => a.displayName.localeCompare(b.displayName, 'pt-BR');
  const t = filter.trim().toLowerCase();
  const match = (u: Friend) => !t || `${u.displayName} ${u.username}`.toLowerCase().includes(t);
  const playing = friends
    .filter((u) => players?.has(u.id))
    .sort((a, b) => Number(players!.get(b.id)!.playingNow) - Number(players!.get(a.id)!.playingNow) || Number(online(b)) - Number(online(a)) || byName(a, b));
  const others = friends.filter((u) => !players?.has(u.id)).sort((a, b) => Number(online(b)) - Number(online(a)) || byName(a, b));

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 25 ? p : [...p, id]));
  const allPlaying = playing.length > 0 && playing.every((u) => picked.includes(u.id));

  const at = scheduled && date && time ? new Date(`${date}T${time}`).getTime() : null;
  const server = servers.find((s) => s.id === serverId) ?? null;
  const channel = voiceChannels.find((c) => c.id === channelId) ?? null;
  const sentence = inviteSentence(game.name, at, server ? { serverName: server.name, channelName: channel?.name ?? null } : null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!picked.length) return setError('Escolha pelo menos um amigo.');
    if (scheduled && (!at || Number.isNaN(at))) return setError('Escolha o dia e a hora.');
    if (at && at < Date.now() - 60_000) return setError('Esse horário já passou. Escolha outro.');
    setBusy(true);
    try {
      const res = await sendGameInvite({ key: game.key, userIds: picked, at, serverId: serverId || null, channelId: channelId || null });
      const name = (id: string) => relationships[id]?.user.displayName ?? 'alguém';
      const okText = res.sent.length === 1 ? `Convite enviado para ${name(res.sent[0]!.userId)}.` : `Convite enviado para ${res.sent.length} amigos.`;
      const failText = res.failed.length ? ` ${res.failed.map((f) => `${name(f.userId)}: ${f.error}`).join(' ')}` : '';
      toast(okText + failText);
      closeModal();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const row = (u: Friend) => {
    const p = players?.get(u.id);
    const on = picked.includes(u.id);
    const sub = p
      ? p.playingNow
        ? `Jogando ${game.name} agora`
        : p.totalMs >= 60_000
          ? `Joga ${game.name} · ${formatLong(p.totalMs)}`
          : `Joga ${game.name}`
      : online(u)
        ? 'Online'
        : 'Offline';
    return (
      <li key={u.id}>
        <label className={cls('group-pick gi-pick', on && 'on')}>
          <Avatar user={u} size={34} status={presenceOf(u)} />
          <span className="gi-pick-names">
            <strong className="truncate">{u.displayName}</strong>
            <span className={cls('gi-pick-sub truncate', p?.playingNow && 'live')}>{sub}</span>
          </span>
          {p && (
            <span className="gi-plays" aria-hidden>
              <Gamepad2 size={12} /> Joga
            </span>
          )}
          <input type="checkbox" checked={on} onChange={() => toggle(u.id)} aria-label={`${u.displayName}${p ? `, também joga ${game.name}` : ''}`} />
        </label>
      </li>
    );
  };

  return (
    <Modal title={`Chamar pra jogar ${game.name}`} hideTitle className="gi-modal">
      <form onSubmit={submit} noValidate>
        <header className="gi-head">
          <GameCover game={game} size="square" />
          <div>
            <h2 className="gi-title" aria-hidden>
              Chamar pra jogar
            </h2>
            <p className="gi-game truncate">{game.name}</p>
          </div>
        </header>

        <label className="friends-search gi-search">
          <Search size={16} className="dim" aria-hidden />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Buscar amigos" aria-label="Buscar amigos" autoFocus />
        </label>

        <div className="gi-list" role="group" aria-label="Amigos para chamar">
          {friends.length === 0 ? (
            <p className="dim small gi-empty">Você ainda não tem amigos para chamar. Adicione alguém na aba Adicionar amigo.</p>
          ) : players === null ? (
            <p className="dim small gi-empty" role="status">
              <LoaderCircle size={14} className="spin" aria-hidden /> Vendo quem também joga…
            </p>
          ) : (
            <>
              {playing.length > 0 && (
                <>
                  <div className="gi-section">
                    <h3 id={`${ids}-plays`}>
                      <Gamepad2 size={13} aria-hidden /> Também jogam {game.name} — {playing.length}
                    </h3>
                    <button
                      type="button"
                      className="link-button gi-all"
                      onClick={() =>
                        setPicked((p) =>
                          allPlaying ? p.filter((x) => !playing.some((u) => u.id === x)) : [...new Set([...p, ...playing.map((u) => u.id)])].slice(0, 25),
                        )
                      }
                    >
                      {allPlaying ? 'Desmarcar todos' : 'Marcar todos'}
                    </button>
                  </div>
                  <ul aria-labelledby={`${ids}-plays`}>{playing.filter(match).map(row)}</ul>
                </>
              )}
              {others.length > 0 && (
                <>
                  <div className="gi-section">
                    <h3 id={`${ids}-others`}>
                      <Users size={13} aria-hidden /> {playing.length ? 'Outros amigos' : 'Amigos'} — {others.length}
                    </h3>
                  </div>
                  <ul aria-labelledby={`${ids}-others`}>{others.filter(match).map(row)}</ul>
                </>
              )}
              {t && ![...playing, ...others].some(match) && <p className="dim small gi-empty">Nenhum amigo com esse nome.</p>}
            </>
          )}
        </div>

        <fieldset className="gi-options">
          <legend>
            Detalhes <em>(opcional)</em>
          </legend>
          <div className="gi-when" role="radiogroup" aria-label="Quando">
            <label className={cls('gi-chip', !scheduled && 'on')}>
              <input type="radio" name={`${ids}-when`} checked={!scheduled} onChange={() => setScheduled(false)} />
              <Gamepad2 size={14} aria-hidden /> Agora
            </label>
            <label className={cls('gi-chip', scheduled && 'on')}>
              <input type="radio" name={`${ids}-when`} checked={scheduled} onChange={() => setScheduled(true)} />
              <CalendarClock size={14} aria-hidden /> Marcar dia e hora
            </label>
          </div>
          {scheduled && (
            <div className="gi-row">
              <label className="field">
                <span>Dia</span>
                <input type="date" value={date} min={dateValue(new Date())} onChange={(e) => setDate(e.target.value)} required />
              </label>
              <label className="field">
                <span>Hora</span>
                <input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} required />
              </label>
            </div>
          )}
          <div className="gi-row">
            <label className="field">
              <span>Servidor</span>
              <select className="select" value={serverId} onChange={(e) => setServerId(e.target.value)}>
                <option value="">Sem servidor</option>
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Canal de voz</span>
              <select
                className="select"
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                disabled={!serverId || channelsLoading || voiceChannels.length === 0}
                aria-describedby={`${ids}-channel-note`}
              >
                <option value="">{!serverId ? 'Escolha um servidor' : channelsLoading ? 'Carregando…' : voiceChannels.length ? 'Só o servidor' : 'Sem canais de voz'}</option>
                {voiceChannels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p id={`${ids}-channel-note`} className="sr-only">
            O canal de voz é opcional.
          </p>
        </fieldset>

        <p className="gi-preview" aria-live="polite">
          <span className="sr-only">Prévia do convite: </span>
          {sentence}
        </p>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !picked.length}>
            {busy ? <LoaderCircle size={16} className="spin" aria-hidden /> : <UserPlus size={16} aria-hidden />}
            {picked.length > 1 ? `Chamar ${picked.length} amigos` : 'Chamar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Card do convite na conversa
// ---------------------------------------------------------------------------

export function GameInviteCard({ message, author }: { message: Message; author: { displayName: string } }) {
  const meId = useApp((s) => s.me?.id);
  const other = useApp((s) => s.dms.find((d) => d.id === message.channelId)?.recipient);
  const member = useApp((s) => {
    const sid = readInvite(message)?.place?.serverId;
    return !!sid && s.servers.some((x) => x.id === sid);
  });
  const channelVisible = useApp((s) => {
    const place = readInvite(message)?.place;
    const d = place?.channelId ? s.details[place.serverId] : undefined;
    return d ? d.channels.some((c) => c.id === place!.channelId) : null;
  });
  const [busy, setBusy] = useState<string | null>(null);
  const invite = readInvite(message);
  if (!invite) return null;
  const { game, at, place, status } = invite;
  const mine = message.author.id === meId;
  const otherName = other?.displayName ?? 'seu amigo';

  const answer = async (a: 'accepted' | 'declined' | 'canceled') => {
    setBusy(a);
    try {
      await answerGameInvite(message.id, a);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const goServer = async () => {
    if (!place) return;
    await selectServer(place.serverId);
  };
  const goChannel = async () => {
    if (!place?.channelId) return;
    const d = useApp.getState().details[place.serverId] ?? (await loadDetails(place.serverId));
    if (!d?.channels.some((c) => c.id === place.channelId)) {
      toast('Você não tem acesso a esse canal de voz.');
      await selectServer(place.serverId);
      return;
    }
    await openVoiceChannel(place.serverId, place.channelId);
  };

  const title = mine ? (
    <>
      Você chamou <strong>{otherName}</strong> pra jogar
    </>
  ) : (
    <>
      <strong>{author.displayName}</strong> te chamou pra jogar
    </>
  );

  const answeredAt = invite.answeredAt ? ` às ${hourText(new Date(invite.answeredAt))}` : '';
  const statusText =
    status === 'accepted'
      ? mine
        ? `${otherName} aceitou${answeredAt}`
        : `Você aceitou${answeredAt}`
      : status === 'declined'
        ? mine
          ? `${otherName} recusou${answeredAt}`
          : `Você recusou${answeredAt}`
        : status === 'canceled'
          ? mine
            ? 'Você cancelou o convite'
            : `${author.displayName} cancelou o convite`
          : mine
            ? `Esperando ${otherName} responder`
            : null;

  // Ir para o servidor/canal: quando foi aceito e eu estou no servidor (o canal, só se eu vejo).
  const showPlace = status === 'accepted' && place && member;
  const passed = status === 'pending' && at && at < Date.now() - 3 * 3600_000;

  return (
    <div id={`msg-${message.id}`} className="msg system game-invite">
      <article
        className={cls('gi-card', status)}
        style={{ '--game-color': game.color ?? '#5865f2' } as CSSProperties}
        aria-label={`Convite pra jogar ${game.name}`}
      >
        <GameCover game={game} size="square" />
        <div className="gi-card-body">
          <p className="gi-card-who">{title}</p>
          <p className="gi-card-game">{game.name}</p>
          <ul className="gi-card-facts">
            <li>
              <Clock size={14} aria-hidden /> {at ? whenText(at) : 'Agora'}
            </li>
            {place && (
              <li>
                <Server size={14} aria-hidden />
                <span className="truncate">{place.serverName}</span>
                {place.channelName && (
                  <>
                    <span aria-hidden>·</span>
                    <Volume2 size={14} aria-hidden />
                    <span className="truncate">
                      <span className="sr-only">canal de voz </span>
                      {place.channelName}
                    </span>
                  </>
                )}
              </li>
            )}
          </ul>
          <div className="gi-card-status" aria-live="polite">
            {statusText && (
              <span className={cls('gi-status', status)}>
                {status === 'accepted' ? <Check size={14} aria-hidden /> : status === 'declined' || status === 'canceled' ? <X size={14} aria-hidden /> : <Clock size={14} aria-hidden />}
                {statusText}
              </span>
            )}
            {passed && <span className="gi-status passed">O horário já passou</span>}
          </div>
          {status === 'pending' && !mine && (
            <div className="gi-card-actions">
              <button type="button" className="btn primary sm" onClick={() => void answer('accepted')} disabled={!!busy}>
                {busy === 'accepted' ? <LoaderCircle size={15} className="spin" aria-hidden /> : <Check size={15} aria-hidden />} Aceitar
              </button>
              <button type="button" className="btn ghost sm" onClick={() => void answer('declined')} disabled={!!busy}>
                {busy === 'declined' ? <LoaderCircle size={15} className="spin" aria-hidden /> : <X size={15} aria-hidden />} Recusar
              </button>
            </div>
          )}
          {status === 'pending' && mine && (
            <div className="gi-card-actions">
              <button type="button" className="link-button" onClick={() => void answer('canceled')} disabled={!!busy}>
                Cancelar convite
              </button>
            </div>
          )}
          {showPlace && (
            <div className="gi-card-actions">
              {place.channelId && channelVisible !== false && (
                <button type="button" className="btn primary sm" onClick={() => void goChannel().catch((err) => toast(errorMessage(err)))}>
                  <Volume2 size={15} aria-hidden /> Entrar em {place.channelName}
                </button>
              )}
              <button type="button" className="btn ghost sm" onClick={() => void goServer().catch((err) => toast(errorMessage(err)))}>
                <span className="gi-server-icon" aria-hidden>
                  {place.serverIcon ? <img src={place.serverIcon} alt="" /> : initials(place.serverName)}
                </span>
                Ir para {place.serverName}
              </button>
            </div>
          )}
          {status === 'accepted' && place && !member && <p className="gi-card-note dim">Você não está no servidor {place.serverName}.</p>}
        </div>
      </article>
    </div>
  );
}
