/**
 * Atividades (jogos web na chamada): o quadro do jogo no palco, o próprio jogo (um
 * <iframe> isolado que fica na raiz do app e segue o quadro, para não recarregar) e a
 * janela para escolher, abrir, enviar, adicionar por link e apagar jogos.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowUpLeft,
  Crown,
  ExternalLink,
  Gamepad2,
  Globe,
  Link2,
  LoaderCircle,
  LogOut,
  Maximize2,
  Minimize2,
  Square,
  Trash,
  Upload,
  Users,
} from 'lucide-react';
import { openDm, selectChannel } from '../actions';
import { uiZoom } from '../appearance';
import { can, Perm, useAccess } from '../permissions';
import { DM_SERVER, closeModal, toast, useApp } from '../state';
import type { Member } from '../types';
import { cls, errorMessage, formatBytes } from '../util';
import {
  ACTIVITY_TILE,
  addLinkGame,
  bindActivityFrame,
  canStopActivity,
  deleteGame,
  gameFileUrl,
  isPlaying,
  joinActivity,
  leaveActivity,
  linkUrl,
  loadGames,
  MAX_GAMES_PER_MEMBER,
  MAX_GAMES_PER_SERVER,
  MAX_UPLOAD_BYTES,
  nameFromLink,
  openOutside,
  opensInGameView,
  opensInside,
  opensOutside,
  startActivity,
  stopActivity,
  uploadGame,
  useActivityGames,
  useActivitySlot,
  type ActivityGame,
  type ActivitySession,
} from '../voice/activity';
import { attachGameView, useGameView, type GameView } from '../voice/gameView';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';
import { isAndroidApp, isDesktopApp } from './DesktopApp';
import { Modal } from './Modals';

/** Volta para a tela da chamada (canal de voz ou conversa privada) com o jogo em destaque. */
function showCall(serverId: string | null, channelId: string | null) {
  if (!serverId || !channelId) return;
  if (serverId === DM_SERVER) openDm(channelId);
  else selectChannel(serverId, channelId);
  useVoice.setState({ focus: ACTIVITY_TILE });
}

function GameIcon({ gameId, icon, size, link }: { gameId: string; icon: string | null; size: number; link?: boolean }) {
  const [broken, setBroken] = useState(false);
  const Fallback = link ? Globe : Gamepad2;
  return (
    <span className="act-icon" style={{ width: size, height: size }}>
      {icon && !broken ? (
        <img src={gameFileUrl(gameId, icon)} alt="" onError={() => setBroken(true)} />
      ) : (
        <Fallback size={Math.round(size * 0.55)} />
      )}
    </span>
  );
}

// --- Quadro no palco ----------------------------------------------------------------

/** O quadro da atividade no palco: convite para entrar ou o lugar onde o jogo aparece. */
export function ActivityTile({
  session,
  members,
  focused,
  onToggleFocus,
}: {
  session: ActivitySession;
  members: Map<string, Member>;
  focused?: boolean;
  onToggleFocus: () => void;
}) {
  const playing = useVoice(isPlaying);
  const slotRef = useRef<HTMLDivElement | null>(null);
  // O quadro avisa onde está; o ActivityFrame põe o jogo por cima dele.
  const setSlot = useCallback((el: HTMLDivElement | null) => {
    const prev = slotRef.current;
    slotRef.current = el;
    if (el) useActivitySlot.setState({ slot: el });
    else if (prev) useActivitySlot.setState((s) => (s.slot === prev ? { slot: null } : s));
  }, []);
  const ids = [...new Set(session.players.map((p) => p.userId))];
  const host = members.get(session.players.find((p) => p.socketId === session.hostSocketId)?.userId ?? '');
  const [joining, setJoining] = useState(false);

  return (
    <div
      className={cls('tile activity', focused && 'focused', playing && 'playing')}
      onClick={playing ? undefined : onToggleFocus}
      title={playing ? undefined : focused ? 'Clique para sair do destaque' : 'Clique para destacar'}
    >
      {playing ? (
        <div ref={setSlot} className="act-slot" />
      ) : (
        <div className="tile-placeholder act-closed">
          <GameIcon gameId={session.gameId} icon={session.icon} size={focused ? 64 : 40} link={!!session.url} />
          <strong className="act-closed-name truncate">{session.name}</strong>
          <span className="act-closed-players">
            <span className="act-avatars">
              {ids.slice(0, 5).map((id) => (
                <Avatar key={id} user={members.get(id)} size={20} />
              ))}
            </span>
            {ids.length} jogando
            {host ? ` · ${host.displayName} abriu` : ''}
          </span>
          <button
            type="button"
            className="btn primary sm"
            disabled={joining}
            onClick={(e) => {
              e.stopPropagation();
              setJoining(true);
              void joinActivity().finally(() => setJoining(false));
            }}
          >
            {joining ? <LoaderCircle size={16} className="spin" /> : <Gamepad2 size={16} />} Entrar no jogo
          </button>
        </div>
      )}
      <div className="tile-badges">
        <span className="badge-game">
          <Gamepad2 size={12} /> JOGO
        </span>
      </div>
      <div className="tile-name">
        <span className="truncate">{session.name}</span>
      </div>
    </div>
  );
}

// --- O jogo -------------------------------------------------------------------------

type FrameMode = 'docked' | 'mini' | 'pip';

/** O jogo de quem está jogando. Fica na raiz do app (App.tsx) e acompanha o quadro. */
export function ActivityFrame() {
  const v = useVoice(
    useShallow((s) => ({ playing: isPlaying(s), session: s.activity, serverId: s.serverId, channelId: s.channelId })),
  );
  if (!v.playing || !v.session) return null;
  return createPortal(
    <FrameBox key={v.session.id} session={v.session} serverId={v.serverId} channelId={v.channelId} />,
    document.getElementById('root') ?? document.body,
  );
}

function FrameBox({ session, serverId, channelId }: { session: ActivitySession; serverId: string | null; channelId: string | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const iframeEl = useRef<HTMLIFrameElement | null>(null);
  const slot = useActivitySlot((s) => s.slot);
  const [mode, setMode] = useState<FrameMode>('pip');
  const [fullscreen, setFullscreen] = useState(false);
  const canStop = useVoice((s) => canStopActivity(s));
  const players = new Set(session.players.map((p) => p.userId)).size;
  const meHost = useVoice((s) => s.activity?.hostSocketId === s.selfId);

  const { id: sessionId, gameId, entry, url } = session;
  const link = !!url;
  const inside = opensInside(session);
  // Jogo por link que o site não deixa abrir num iframe: no app para Windows, ele abre numa página
  // do app por cima do quadro; no navegador (ou se o app falhar), só o aviso e o jogo fica fora.
  const gameViewOk = useGameView((s) => s.supported);
  const [gameViewFailed, setGameViewFailed] = useState(false);
  const native = !gameViewFailed && opensInGameView(session, gameViewOk);
  // O endereço do jogo nunca muda nesta partida (mudar recarregaria o jogo).
  const src = useMemo(() => (url ? (linkUrl({ url })?.href ?? null) : gameFileUrl(gameId, entry)), [url, gameId, entry]);
  const iframeRef = useCallback(
    (el: HTMLIFrameElement | null) => {
      iframeEl.current = el;
      bindActivityFrame(el, el ? { id: sessionId, gameId } : null);
    },
    [sessionId, gameId],
  );

  // Segue o quadro a cada quadro de animação (rolar, redimensionar, trocar o destaque).
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const clear = () => {
      box.style.left = box.style.top = box.style.width = box.style.height = '';
    };
    if (!slot) {
      clear();
      setMode('pip');
      return;
    }
    let raf = 0;
    let last = '';
    const tick = () => {
      const r = slot.getBoundingClientRect();
      if (!slot.isConnected || r.width < 2 || r.height < 2) {
        if (last !== 'pip') {
          last = 'pip';
          clear();
          setMode('pip');
        }
      } else {
        // Com a escala da interface, as medidas vêm em pixels da tela; o estilo, em pixels da interface.
        const z = uiZoom();
        const key = `${r.left}|${r.top}|${r.width}|${r.height}|${z}`;
        if (key !== last) {
          last = key;
          box.style.left = `${r.left / z}px`;
          box.style.top = `${r.top / z}px`;
          box.style.width = `${r.width / z}px`;
          box.style.height = `${r.height / z}px`;
          setMode(r.height / z < 200 ? 'mini' : 'docked');
        }
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [slot]);

  useEffect(() => {
    const onChange = () => setFullscreen(!!boxRef.current && document.fullscreenElement === boxRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (boxRef.current && document.fullscreenElement === boxRef.current) void document.exitFullscreen();
    };
  }, []);

  function toggleFullscreen() {
    if (fullscreen) void document.exitFullscreen();
    else
      void boxRef.current
        ?.requestFullscreen?.()
        .then(() => iframeEl.current?.focus())
        .catch(() => {});
  }

  const shown: FrameMode = fullscreen ? 'docked' : mode;
  return (
    <div ref={boxRef} className={cls('act-frame', shown, fullscreen && 'fs')}>
      {inside && src && !link ? (
        <iframe
          ref={iframeRef}
          className="act-iframe"
          src={src}
          title={session.name}
          // Sem allow-same-origin: o jogo não lê o login nem nada do app.
          sandbox="allow-scripts allow-pointer-lock"
          allow="autoplay"
          referrerPolicy="no-referrer"
          onLoad={(e) => e.currentTarget.focus()}
        />
      ) : inside && src ? (
        <iframe
          ref={iframeRef}
          className="act-iframe"
          src={src}
          title={session.name}
          // O site roda na origem dele (outra que não a do app: não alcança o login). Sem
          // allow-top-navigation (não troca a página do app) e sem allow-modals (nada de
          // prompt() pedindo senha por cima do app). Links do jogo abrem numa janela à parte.
          sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups allow-popups-to-escape-sandbox"
          allow="autoplay; fullscreen; gamepad"
          referrerPolicy="no-referrer"
          onLoad={(e) => e.currentTarget.focus()}
        />
      ) : native && src ? (
        <NativeGame
          session={session}
          src={src}
          mini={shown === 'mini'}
          fullscreen={fullscreen}
          onFail={() => setGameViewFailed(true)}
        />
      ) : (
        <div className="act-outside">
          <GameIcon gameId={gameId} icon={session.icon} size={shown === 'mini' ? 28 : 48} link />
          {shown !== 'mini' && (
            <>
              <strong>{session.name} está aberto numa janela à parte</strong>
              <span className="dim small">
                {isDesktopApp() || isAndroidApp()
                  ? 'O site não deixa ser aberto dentro do app.'
                  : 'O site não deixa ser aberto dentro do navegador. No app para Windows, ele abre aqui.'}
              </span>
              <button type="button" className="btn primary sm" onClick={() => openOutside(session)}>
                <ExternalLink size={14} /> Abrir o jogo
              </button>
            </>
          )}
        </div>
      )}
      {shown === 'mini' ? (
        <button
          type="button"
          className="act-expand"
          onClick={() => useVoice.setState({ focus: ACTIVITY_TILE })}
          title="Pôr o jogo em destaque"
          aria-label="Pôr o jogo em destaque"
        >
          <Maximize2 size={14} />
        </button>
      ) : (
        <div className="act-bar">
          <GameIcon gameId={session.gameId} icon={session.icon} size={20} link={link} />
          <strong className="truncate">{session.name}</strong>
          <span className="act-bar-meta" title={meHost ? 'Você é o anfitrião da partida' : undefined}>
            {meHost && <Crown size={12} className="crown" />}
            <Users size={12} /> {players}
          </span>
          <span className="spacer" />
          {shown === 'pip' && (
            <button type="button" className="act-bar-btn" onClick={() => showCall(serverId, channelId)} title="Voltar para a chamada">
              <ArrowUpLeft size={15} />
              <span>Voltar para a chamada</span>
            </button>
          )}
          {link && (inside || native) && shown === 'docked' && !fullscreen && (
            <button
              type="button"
              className="act-bar-btn"
              onClick={() => openOutside(session)}
              title="Abrir o site numa janela à parte (se ele não funcionar aqui dentro)"
            >
              <ExternalLink size={15} />
              <span>Abrir fora</span>
            </button>
          )}
          {shown === 'docked' && (inside || native) && (
            <button type="button" className="act-bar-btn" onClick={toggleFullscreen} title={fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}>
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              <span>{fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}</span>
            </button>
          )}
          <button type="button" className="act-bar-btn" onClick={leaveActivity} title="Sair do jogo (a partida continua para os outros)">
            <LogOut size={15} />
            <span>Sair</span>
          </button>
          {canStop && shown === 'docked' && (
            <button type="button" className="act-bar-btn danger" onClick={stopActivity} title="Encerrar o jogo para todos">
              <Square size={14} />
              <span>Encerrar para todos</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** App para Windows: o jogo é outra página do app, por cima desta área (voice/gameView.ts). */
function NativeGame({
  session,
  src,
  mini,
  fullscreen,
  onFail,
}: {
  session: ActivitySession;
  src: string;
  mini: boolean;
  fullscreen: boolean;
  onFail: () => void;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const view = useRef<GameView | null>(null);
  const live = useRef({ mini, onFail });
  useEffect(() => {
    live.current = { mini, onFail };
  });
  // Abre uma vez por partida (o endereço não muda); mexer no quadro só move o jogo.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const v = attachGameView(area, src, { hidden: () => live.current.mini, onFail: () => live.current.onFail() });
    view.current = v;
    return () => {
      v.stop();
      view.current = null;
    };
  }, [src]);
  useEffect(() => {
    if (fullscreen) view.current?.focus();
  }, [fullscreen]);
  // Aparece só enquanto o jogo carrega ou fica escondido (algo do app por cima, quadro pequeno).
  return (
    <div ref={areaRef} className="act-native">
      <GameIcon gameId={session.gameId} icon={session.icon} size={mini ? 28 : 48} link />
      {!mini && <strong className="truncate">{session.name}</strong>}
    </div>
  );
}

// --- Janela de jogos -----------------------------------------------------------------

export function ActivitiesModal({ serverId, channelId }: { serverId: string; channelId: string | null }) {
  const games = useActivityGames((s) => s.byServer[serverId]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const meId = useApp((s) => s.me?.id);
  const details = useApp((s) => s.details[serverId]);
  const members = useMemo(() => new Map((details?.members ?? []).map((m) => [m.id, m])), [details?.members]);
  const v = useVoice(
    useShallow((s) => ({
      status: s.status,
      serverId: s.serverId,
      channelId: s.channelId,
      session: s.activity,
      playing: isPlaying(s),
      canStop: canStopActivity(s),
    })),
  );
  const isDm = serverId === DM_SERVER;
  const inCall = v.status === 'connected' && v.serverId === serverId && (!channelId || v.channelId === channelId);
  const canStart = can(useAccess(v.serverId, v.channelId), Perm.VIDEO);
  const canManage = can(useAccess(isDm ? null : serverId), Perm.MANAGE_SERVER);
  const [adding, setAdding] = useState<'file' | 'link' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    loadGames(serverId).catch((err) => setLoadError(errorMessage(err)));
  }, [serverId]);

  const uploaded = (games ?? []).filter((g) => !g.builtin);
  const mine = uploaded.filter((g) => g.createdBy === meId).length;
  const full = uploaded.length >= MAX_GAMES_PER_SERVER || mine >= MAX_GAMES_PER_MEMBER;
  const running = inCall ? v.session : null;

  async function play(game: ActivityGame) {
    setBusy(game.id);
    const ok = running?.gameId === game.id ? await joinActivity() : await startActivity(game);
    setBusy(null);
    if (!ok) return;
    closeModal();
    showCall(v.serverId, v.channelId);
  }

  return (
    <Modal
      title="Atividades"
      subtitle="Jogos que o pessoal da chamada abre e joga junto. Cada um joga no próprio app; o jogo aparece no palco da chamada."
      wide
      className="act-modal"
    >
      {!inCall && <p className="act-notice">Entre num canal de voz deste servidor para abrir um jogo.</p>}
      {running && (
        <div className="act-running">
          <GameIcon gameId={running.gameId} icon={running.icon} size={40} link={!!running.url} />
          <div className="act-running-text">
            <span className="dim small">Agora na chamada</span>
            <strong className="truncate">{running.name}</strong>
            <span className="dim small">
              {new Set(running.players.map((p) => p.userId)).size} jogando
            </span>
          </div>
          <span className="spacer" />
          {v.playing ? (
            <>
              <button type="button" className="btn ghost" onClick={() => {
                  closeModal();
                  showCall(v.serverId, v.channelId);
                }}
              >
                Voltar ao jogo
              </button>
              <button type="button" className="btn ghost" onClick={leaveActivity}>
                Sair
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn primary"
              disabled={busy !== null}
              onClick={() => {
                const g = games?.find((x) => x.id === running.gameId);
                if (g) void play(g);
                else
                  void joinActivity().then((ok) => {
                    if (!ok) return;
                    closeModal();
                    showCall(v.serverId, v.channelId);
                  });
              }}
            >
              <Gamepad2 size={16} /> Entrar
            </button>
          )}
          {v.canStop && (
            <button type="button" className="btn danger" onClick={stopActivity}>
              Encerrar para todos
            </button>
          )}
        </div>
      )}

      {loadError ? (
        <p className="form-error">{loadError}</p>
      ) : !games ? (
        <div className="act-loading">
          <LoaderCircle size={22} className="spin dim" />
        </div>
      ) : (
        <div className="act-grid">
          {games.map((g) => (
            <GameCard
              key={g.id}
              game={g}
              by={g.createdBy ? members.get(g.createdBy)?.displayName : undefined}
              running={running?.gameId === g.id}
              blocked={!!running && running.gameId !== g.id ? running.name : null}
              canPlay={inCall && (running?.gameId === g.id || canStart)}
              playTitle={!inCall ? 'Entre num canal de voz para jogar' : !canStart ? 'Seu cargo não permite abrir atividades neste canal' : undefined}
              canDelete={!g.builtin && (g.createdBy === meId || canManage)}
              busy={busy === g.id}
              onPlay={() => void play(g)}
            />
          ))}
        </div>
      )}

      {!isDm && (
        <div className="act-upload">
          <div className="emojis-head">
            <button
              // Com um dos formulários aberto, o outro botão fica apagado.
              className={cls('btn', adding === 'link' ? 'ghost' : 'primary')}
              onClick={() => setAdding((a) => (a === 'file' ? null : 'file'))}
              disabled={full && adding !== 'file'}
            >
              <Upload size={16} /> Enviar jogo
            </button>
            <button
              className={cls('btn', adding === 'file' ? 'ghost' : 'primary')}
              onClick={() => setAdding((a) => (a === 'link' ? null : 'link'))}
              disabled={full && adding !== 'link'}
              title="Um jogo que já está num site (ex.: https://lolidle.com/jogar)"
            >
              <Link2 size={16} /> Adicionar por link
            </button>
            <span className={cls('dim small', full && 'warn')}>
              {uploaded.length} de {MAX_GAMES_PER_SERVER} no servidor · você adicionou {mine} de {MAX_GAMES_PER_MEMBER}
            </span>
          </div>
          {adding === 'file' && <UploadForm serverId={serverId} onDone={() => setAdding(null)} />}
          {adding === 'link' && <LinkForm serverId={serverId} onDone={() => setAdding(null)} />}
        </div>
      )}
    </Modal>
  );
}

function GameCard({
  game,
  by,
  running,
  blocked,
  canPlay,
  playTitle,
  canDelete,
  busy,
  onPlay,
}: {
  game: ActivityGame;
  by?: string;
  running: boolean;
  /** outro jogo aberto na chamada (nome) */
  blocked: string | null;
  canPlay: boolean;
  playTitle?: string;
  canDelete: boolean;
  busy: boolean;
  onPlay: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  // Muda o "abre numa janela à parte" quando o app avisa que abre o jogo dentro dele.
  useGameView((s) => s.supported);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await deleteGame(game);
    } catch (err) {
      setError(errorMessage(err));
      setDeleting(false);
      setConfirming(false);
    }
  }

  return (
    <div className={cls('act-card', running && 'running')}>
      <GameIcon gameId={game.id} icon={game.icon} size={48} link={!!game.url} />
      <div className="act-card-text">
        <strong className="truncate">{game.name}</strong>
        {game.description && <p className="act-card-desc">{game.description}</p>}
        <span className="dim small" title={game.url ?? undefined}>
          {game.builtin
            ? 'Jogo de fábrica'
            : `${by ? `Por ${by} · ` : ''}${
                game.url ? `${linkUrl(game)?.hostname ?? 'Link'}${opensOutside(game) ? ' · abre numa janela à parte' : ''}` : formatBytes(game.size)
              }`}
        </span>
        {error && <span className="form-error small">{error}</span>}
      </div>
      <div className="act-card-actions">
        {confirming ? (
          <>
            <span className="dim small">Apagar este jogo?</span>
            <button type="button" className="btn danger sm" onClick={() => void remove()} disabled={deleting}>
              {deleting && <LoaderCircle size={14} className="spin" />} Apagar
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setConfirming(false)} disabled={deleting}>
              Cancelar
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn primary sm"
              onClick={onPlay}
              disabled={!canPlay || !!blocked || busy}
              title={blocked ? `Já tem ${blocked} aberto na chamada. Entre nele ou espere acabar.` : playTitle}
            >
              {busy ? <LoaderCircle size={14} className="spin" /> : <Gamepad2 size={14} />} {running ? 'Entrar' : 'Jogar'}
            </button>
            {canDelete && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setConfirming(true)}
                title="Apagar jogo"
                aria-label={`Apagar ${game.name}`}
              >
                <Trash size={16} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Nome a partir do arquivo: sem extensão, sem _ e -, até 40 letras. */
const nameFromFile = (file: string) =>
  file
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 40) || 'Jogo';

function UploadForm({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (!/\.(zip|html?)$/i.test(f.name)) return setError('Escolha um .zip com o jogo ou um arquivo .html.');
    if (f.size > MAX_UPLOAD_BYTES) return setError(`Arquivo grande demais: até ${formatBytes(MAX_UPLOAD_BYTES)}.`);
    setFile(f);
    if (!name.trim()) setName(nameFromFile(f.name));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError('Escolha o arquivo do jogo.');
    if (!name.trim()) return setError('Dê um nome ao jogo.');
    setError(null);
    setProgress(0);
    try {
      await uploadGame(serverId, file, { name: name.trim(), description: description.trim() }, (loaded) =>
        setProgress(Math.min(1, loaded / Math.max(1, file.size))),
      );
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setProgress(null);
    }
  }

  const busy = progress !== null;
  return (
    <form className="sound-form act-form" onSubmit={(e) => void submit(e)}>
      <p className="dim small">
        Um <strong>.zip</strong> com o jogo (com um <code>index.html</code>) ou um <strong>.html</strong> só, até{' '}
        {formatBytes(MAX_UPLOAD_BYTES)}. O jogo roda isolado do app. Para jogar junto, ele usa o SDK das atividades:{' '}
        <code>&lt;script src="/api/activities/sdk.js"&gt;&lt;/script&gt;</code>.
      </p>
      <div className="sound-form-file">
        <input
          ref={fileRef}
          type="file"
          accept=".zip,.html,.htm,application/zip,text/html"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()} disabled={busy}>
          <Upload size={16} /> {file ? 'Trocar arquivo' : 'Escolher arquivo'}
        </button>
        <span className="dim small truncate">{file ? `${file.name} · ${formatBytes(file.size)}` : 'Nenhum arquivo escolhido'}</span>
      </div>
      <label className="field">
        <span>Nome</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Corrida de Patos" />
      </label>
      <label className="field">
        <span>
          Descrição <span className="dim">(opcional)</span>
        </span>
        <input
          value={description}
          maxLength={200}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Do que se trata, quantas pessoas, controles…"
        />
      </label>
      {busy && (
        <div className="act-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="sound-form-actions">
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={onDone} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="btn primary" disabled={busy || !file}>
          {busy && <LoaderCircle size={16} className="spin" />} {busy && progress! >= 1 ? 'Conferindo…' : 'Enviar'}
        </button>
      </div>
    </form>
  );
}

/** Jogo que já está num site: o link, o nome (sugerido pelo endereço) e a descrição. */
function LinkForm({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  // Enquanto a pessoa não mexer no nome, ele acompanha o link.
  const [nameEdited, setNameEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    let link = url.trim();
    if (!link) return setError('Cole o link do jogo.');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(link)) link = `https://${link}`;
    if (!name.trim()) return setError('Dê um nome ao jogo.');
    setError(null);
    setBusy(true);
    try {
      const game = await addLinkGame(serverId, { url: link, name: name.trim(), description: description.trim() });
      if (opensOutside(game)) toast(`${game.name} não deixa ser aberto dentro do app: na hora de jogar, ele abre numa janela à parte.`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="sound-form act-form" onSubmit={(e) => void submit(e)}>
      <p className="dim small">
        O link de um jogo que já está na web. Ele abre dentro da chamada como os outros. Alguns sites não deixam: no app
        para Windows eles abrem aqui mesmo assim; no navegador, cada um joga numa janela à parte e a chamada mostra quem
        está jogando.
      </p>
      <label className="field">
        <span>Link</span>
        <input
          value={url}
          // texto (não "url"): "lolidle.com" sem https:// também vale, o https:// entra sozinho
          inputMode="url"
          spellCheck={false}
          autoComplete="off"
          maxLength={2000}
          autoFocus
          onChange={(e) => {
            setUrl(e.target.value);
            if (!nameEdited) setName(nameFromLink(e.target.value));
          }}
          placeholder="https://lolidle.com/jogar"
          disabled={busy}
        />
      </label>
      <label className="field">
        <span>Nome</span>
        <input
          value={name}
          maxLength={40}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(true);
          }}
          placeholder="Ex.: LoLdle"
          disabled={busy}
        />
      </label>
      <label className="field">
        <span>
          Descrição <span className="dim">(opcional)</span>
        </span>
        <input
          value={description}
          maxLength={200}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Do que se trata, quantas pessoas…"
          disabled={busy}
        />
      </label>
      {error && <div className="form-error">{error}</div>}
      <div className="sound-form-actions">
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={onDone} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="btn primary" disabled={busy || !url.trim()}>
          {busy && <LoaderCircle size={16} className="spin" />} {busy ? 'Conferindo o site…' : 'Adicionar'}
        </button>
      </div>
    </form>
  );
}
