import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import {
  HeadphoneOff,
  Ellipsis,
  LoaderCircle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  PhoneCall,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Sparkles,
  TvMinimalPlay,
  Tv,
  Video,
  VideoOff,
  Volume2,
  SignalLow,
  MessageSquare,
  ChevronDown,
  Eye,
  EyeOff,
  Gamepad2,
  Music,
} from 'lucide-react';
import { can, Perm, useAccess } from '../permissions';
import { openModal, useApp } from '../state';
import { loadProfile, setVoiceChat } from '../actions';
import type { Channel, LiveCam, Member, ServerDetails, VoiceParticipant } from '../types';
import { cls } from '../util';
import { uiZoom, useAppearance } from '../appearance';
import { DecoratedAvatar } from './ProfileCard';
import {
  inboundVideoStats,
  setStreamQuality,
  setLiveCam,
  joinVoice,
  leaveVoice,
  setWatching,
  setWatchingOwnScreen,
  toggleCamera,
  toggleMute,
  toggleScreen,
  tvViewerName,
  YOUTUBE_TILE,
} from '../voice/engine';
import { presetById, STREAM_PRESETS } from '../voice/settings';
import { NET_LABEL } from '../voice/netStats';
import { useVoice, type RemoteView } from '../voice/store';
import { Avatar } from './Avatar';
import { VoiceStateIcon } from './ChannelSidebar';
import { VideoView } from './Media';
import { TileVolumeButton, UserVolumeBadge } from './UserVolume';
import { AndroidAudioRouteButton } from './AndroidAudioRoute';
import { canShareScreen, screenShareHint } from '../voice/androidMedia';
import { VoiceUserPopover } from './VoiceUserPopover';
import { profilePrefetchProps } from '../profilePrefetch';
import { ensureBotPanel, openBotPanel, useBotPanel } from '../botPanel';
import { TileHeadset } from './BotMusic';
import { BotPanel } from './BotPanel';
import { StreamDiagOptions, StreamDiagPanel, useStreamDiag } from './StreamDiag';
import { useSoft } from '../softSensor';
import { StreamViewers } from './StreamViewers';
import { matchPlayers, shortRank, useActivity, useNow, valorantResult, type LolInfo, type MatchPlayer, type ValorantInfo } from './GameActivity';
import { DeadlockHud } from './DeadlockPunk';
import { contextMenuProps, openMenuAt, type MenuEntry } from './ContextMenu';
import { voiceMemberMenu } from './menus';
import { openMicMenu, openMoreMenu, openSoundboard } from './voiceMenus';
import { YoutubePanel, YoutubeTile } from './Youtube';
import { ActivityTile } from './Activities';
import { ACTIVITY_TILE } from '../voice/activity';
import { MobileMenuButton } from './MobileMenuButton';
import { InkLayer } from './InkLayer';
import { RadioPanel, useRadioOn } from './Radio';
import { CallPrompts, ControlLayer, PerfBadge, TileExtraBadges } from './CallExtras';
import { CompanionOffer } from './Companion';

interface TileData {
  id: string;
  /** youtube: o vídeo do Assistir juntos (participant = quem passou); activity: o jogo do canal (participant = anfitrião) */
  kind: 'user' | 'screen' | 'youtube' | 'activity';
  participant: VoiceParticipant;
  member?: Member;
  isSelf: boolean;
  stream: MediaStream | null;
  /** quadro da live: a câmera de quem transmite (webcam junto da tela) */
  camStream?: MediaStream | null;
}

function pickRemoteStreams(remote: RemoteView | undefined, _p: VoiceParticipant) {
  return { user: remote?.user ?? null, screen: remote?.screen ?? null };
}

/** `embedded`: dentro da conversa privada (D5), sem cabeçalho e mais baixo. */
export function VoiceView({ details, channel, embedded }: { details: ServerDetails; channel: Channel; embedded?: boolean }) {
  const participants = details.voice[channel.id] ?? [];
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  const v = useVoice(
    useShallow((s) => ({
      status: s.status,
      reconnecting: s.reconnecting,
      channelId: s.channelId,
      selfId: s.selfId,
      localCam: s.localCam,
      localScreen: s.localScreen,
      remotes: s.remotes,
      speaking: s.speaking,
      focus: s.focus,
      version: s.version,
      youtube: s.youtube,
      activity: s.activity,
    })),
  );
  const joined = v.status !== 'idle' && v.channelId === channel.id;
  const canConnect = can(useAccess(channel.serverId, channel.id), Perm.CONNECT);

  const isDm = channel.type === 'dm';
  const header = embedded ? null : (
    <header className="main-header">
      <MobileMenuButton />
      <Volume2 size={22} className="dim" />
      <h1 className="truncate">{channel.name}</h1>
      <span className="dim small">
        {participants.length} {participants.length === 1 ? 'pessoa' : 'pessoas'}
      </span>
      <div className="spacer" />
      {!isDm && <VoiceChatButton channelId={channel.id} />}
    </header>
  );

  if (!joined) {
    return (
      <section className={cls('voice-view', embedded && 'embedded')}>
        {header}
        <div className="voice-lobby">
          <div className="voice-lobby-card">
            {!embedded && (
              <div className="lobby-icon">
                <Volume2 size={34} />
              </div>
            )}
            {!embedded && <h2>{channel.name}</h2>}
            <p className="dim">
              {isDm
                ? `Chamada em andamento com ${channel.name}`
                : participants.length === 0
                  ? 'Ninguém está aqui ainda. Entre e chame o pessoal!'
                  : `${participants.length} ${participants.length === 1 ? 'pessoa está' : 'pessoas estão'} na chamada`}
            </p>
            {participants.length > 0 && (
              <div className="lobby-avatars">
                {participants.map((p) => (
                  <div key={p.socketId} className="lobby-avatar" title={members.get(p.userId)?.displayName}>
                    <Avatar user={members.get(p.userId)} size={52} />
                    {p.screen && <span className="badge-live sm">LIVE</span>}
                    {p.youtube && !p.screen && <span className="badge-yt sm">YOUTUBE</span>}
                    {p.activity && !p.screen && !p.youtube && (
                      <span className="badge-game sm" title={`Jogando ${p.activity}`}>
                        JOGANDO
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <button
              className="btn primary lg"
              onClick={() => void joinVoice(channel.serverId, channel.id)}
              disabled={!canConnect}
            >
              Entrar na chamada
            </button>
            {!canConnect && <p className="dim small">Seu cargo não permite entrar em canais de voz neste servidor.</p>}
            <CompanionOffer participants={participants} />
          </div>
        </div>
      </section>
    );
  }

  const tiles: TileData[] = [];
  for (const p of participants) {
    const isSelf = p.socketId === v.selfId;
    // A minha câmera pode vir do celular (celular como câmera): chega como faixa remota com o meu id.
    const streams = isSelf
      ? { user: v.localCam ?? v.remotes[p.socketId]?.user ?? null, screen: v.localScreen }
      : pickRemoteStreams(v.remotes[p.socketId], p);
    const member = members.get(p.userId);
    if (p.screen) {
      tiles.push({ id: `${p.socketId}:screen`, kind: 'screen', participant: p, member, isSelf, stream: streams.screen, camStream: streams.user });
    }
    tiles.push({ id: `${p.socketId}:user`, kind: 'user', participant: p, member, isSelf, stream: streams.user });
  }
  // Assistir juntos: o vídeo do canal vira um quadro (de quem passou).
  const ytOwner = v.youtube ? participants.find((p) => p.socketId === v.youtube!.ownerSocketId) : undefined;
  if (v.youtube && ytOwner) {
    tiles.push({
      id: YOUTUBE_TILE,
      kind: 'youtube',
      participant: ytOwner,
      member: members.get(ytOwner.userId),
      isSelf: ytOwner.socketId === v.selfId,
      stream: null,
    });
  }
  // Atividades: o jogo do canal vira um quadro (do anfitrião).
  const act = v.activity;
  const actHost = act
    ? (participants.find((p) => p.socketId === act.hostSocketId) ??
      participants.find((p) => act.players.some((x) => x.socketId === p.socketId)))
    : undefined;
  if (act && actHost) {
    tiles.push({
      id: ACTIVITY_TILE,
      kind: 'activity',
      participant: actHost,
      member: members.get(actHost.userId),
      isSelf: actHost.socketId === v.selfId,
      stream: null,
    });
  }
  // Jogo e vídeo do YouTube primeiro, depois as transmissões, depois as pessoas.
  const RANK = { activity: 0, youtube: 1, screen: 2, user: 3 } as const;
  tiles.sort((a, b) => RANK[a.kind] - RANK[b.kind]);

  const focused = tiles.find((t) => t.id === v.focus);
  const toggleFocus = (id: string) => useVoice.setState({ focus: v.focus === id ? null : id });
  const renderTile = (t: TileData, isFocused = false) =>
    t.kind === 'youtube' ? (
      <YoutubeTile key={t.id} session={v.youtube!} owner={t.member} focused={isFocused} onToggleFocus={() => toggleFocus(t.id)} />
    ) : t.kind === 'activity' ? (
      <ActivityTile key={t.id} session={v.activity!} members={members} focused={isFocused} onToggleFocus={() => toggleFocus(t.id)} />
    ) : (
      <Tile
        key={t.id}
        tile={t}
        participants={participants}
        members={members}
        speaking={!!v.speaking[t.participant.socketId]}
        focused={isFocused}
        onClick={() => toggleFocus(t.id)}
      />
    );
  const cols = Math.max(1, Math.ceil(Math.sqrt(tiles.length)));
  const rows = Math.max(1, Math.ceil(tiles.length / cols));

  return (
    <section className={cls('voice-view in-call', embedded && 'embedded')}>
      {header}
      <div className="stage-wrap">
        {v.status === 'connecting' && (
          <div className="stage-overlay">
            <LoaderCircle size={22} className="spin" /> {v.reconnecting ? 'Reconectando à chamada…' : 'Conectando à chamada…'}
          </div>
        )}
        {isDm && v.status !== 'connecting' && participants.length === 1 && (
          <div className="stage-overlay calling">
            <PhoneCall size={18} /> Chamando {channel.name}…
          </div>
        )}
        {focused ? (
          <>
            <div className="stage-focus">{renderTile(focused, true)}</div>
            {tiles.length > 1 && (
              <div className="stage-strip">{tiles.filter((t) => t.id !== focused.id).map((t) => renderTile(t))}</div>
            )}
          </>
        ) : (
          <div className="stage" style={{ '--cols': cols, '--rows': rows } as CSSProperties}>
            {tiles.map((t) => renderTile(t))}
          </div>
        )}
        <BotPanels participants={participants} members={members} />
      </div>
      <CallPrompts participants={participants} members={members} />
      <CallControls />
    </section>
  );
}

/**
 * B3: bots na chamada com painel (o Groove). Pega o estado de cada um ao entrarem e mostra o painel
 * do bot que a pessoa abriu clicando no quadro dele.
 */
function BotPanels({ participants, members }: { participants: VoiceParticipant[]; members: Map<string, Member> }) {
  const botIds = participants.filter((p) => members.get(p.userId)?.bot).map((p) => p.userId);
  const key = botIds.join(',');
  useEffect(() => {
    for (const id of key ? key.split(',') : []) ensureBotPanel(id);
  }, [key]);
  const open = useBotPanel((s) => s.open);
  // O bot saiu da chamada: fecha.
  useEffect(() => {
    if (open && !botIds.includes(open)) openBotPanel(null);
  });
  if (!open || !botIds.includes(open)) return null;
  return <BotPanel botId={open} member={members.get(open)} />;
}

/** Decoração do perfil de quem está no quadro, só com a opção "Mostrar molduras nos quadros" ligada. */
function useCallDecoration(userId: string | undefined) {
  const on = useAppearance((s) => s.callDecorations);
  const [deco, setDeco] = useState<{ userId: string; value: string | null } | null>(null);
  useEffect(() => {
    if (!on || !userId) return;
    let alive = true;
    loadProfile(userId).then(
      (pr) => alive && setDeco({ userId, value: pr.style?.decoration ?? null }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [on, userId]);
  return on && userId && deco?.userId === userId ? deco.value : null;
}

/**
 * Tela cheia de um quadro. Usa a tela cheia do navegador quando ela funciona. No app de Android
 * (e em navegadores que não deixam pôr um elemento em tela cheia) o pedido falha ou não faz nada:
 * aí o quadro cobre a janela inteira por CSS (`pseudo`), e o botão voltar do aparelho sai dela.
 */
function useTileFullscreen(ref: RefObject<HTMLDivElement | null>) {
  const [real, setReal] = useState(false);
  const [pseudo, setPseudo] = useState(false);
  const pseudoRef = useRef(false);
  pseudoRef.current = pseudo;

  useEffect(() => {
    const onChange = () => setReal(!!ref.current && document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [ref]);

  useEffect(() => {
    if (!pseudo) return;
    const onPop = () => {
      if (!(history.state as { odFs?: boolean } | null)?.odFs) setPseudo(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePseudo();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
    };
  }, [pseudo]);

  // Se o quadro sai da tela (a pessoa parou de transmitir), não deixa a entrada no histórico para trás.
  useEffect(
    () => () => {
      if (pseudoRef.current && (history.state as { odFs?: boolean } | null)?.odFs) history.back();
    },
    [],
  );

  function openPseudo() {
    history.pushState({ ...((history.state as object | null) ?? {}), odFs: true }, '');
    setPseudo(true);
  }
  function closePseudo() {
    if ((history.state as { odFs?: boolean } | null)?.odFs) history.back();
    else setPseudo(false);
  }

  function toggle() {
    if (pseudo) return closePseudo();
    if (document.fullscreenElement) return void document.exitFullscreen();
    const el = ref.current;
    if (!el) return;
    if (!el.requestFullscreen || document.fullscreenEnabled === false) return openPseudo();
    let settled = false;
    el.requestFullscreen().then(
      () => (settled = true),
      () => {
        settled = true;
        openPseudo();
      },
    );
    // Alguns WebViews aceitam o pedido e não fazem nada (nem resolvem): confere logo depois.
    window.setTimeout(() => {
      if (!settled && document.fullscreenElement !== el) openPseudo();
    }, 600);
  }

  return { isFs: real || pseudo, pseudo, toggle };
}

function Tile({
  tile,
  participants,
  members,
  speaking,
  focused,
  onClick,
}: {
  tile: TileData;
  /** todos da chamada: para saber quem está assistindo a live */
  participants: VoiceParticipant[];
  members: Map<string, Member>;
  speaking: boolean;
  focused?: boolean;
  onClick: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { participant: p, kind, stream, isSelf, member } = tile;
  // Live dos outros só abre quando eu escolho assistir; a minha prévia aparece até eu fechar.
  const watching = useVoice((s) => (isSelf ? !s.hideOwnScreen : !!s.watching[p.socketId]));
  const selfId = useVoice((s) => s.selfId);
  /** Painel de sons: emoji do efeito que a pessoa acabou de tocar. */
  const effect = useVoice((s) => (kind === 'user' ? s.effects[p.socketId] : undefined));
  /** Jogo que a pessoa está jogando (app desktop): a imagem dele no canto do quadro. */
  const game = useActivity(kind === 'user' ? p.userId : undefined);
  /** Moldura da foto no quadro (opção em Aparência). */
  const decoration = useCallDecoration(kind === 'user' ? p.userId : undefined);
  /** Sensor de pinto mole ligado pelo superadmin: coroa em cima da foto. */
  const soft = useSoft((s) => !!s.users[p.userId]);
  const closedLive = kind === 'screen' && !watching;
  const videoTrack = stream?.getVideoTracks()[0];
  const hasAudio = !!stream?.getAudioTracks().some((t) => t.readyState === 'live');
  const wantsVideo = kind === 'screen' ? p.screen : p.camera || !!p.phoneCam;
  const showVideo = wantsVideo && !closedLive && !!videoTrack && videoTrack.readyState === 'live';
  const name = member?.displayName ?? 'Usuário';
  /** Cartão de perfil (com o volume) aberto pelo nome do quadro. */
  const [popAnchor, setPopAnchor] = useState<HTMLElement | null>(null);
  const closePop = useCallback(() => setPopAnchor(null), []);
  /** B3: bot com painel (o Groove): clicar no quadro abre os controles em vez de destacar. */
  const botNow = useBotPanel((s) => {
    const e = kind === 'user' && member?.bot ? s.panels[p.userId] : undefined;
    return e ? (e.state.current?.title ?? '') : null;
  });
  const botPaused = useBotPanel((s) => !!(kind === 'user' && member?.bot && s.panels[p.userId]?.state.paused));
  const hasBotPanel = botNow !== null;

  const { isFs, toggle: toggleFs, pseudo } = useTileFullscreen(ref);
  function fullscreen(e: MouseEvent) {
    e.stopPropagation();
    toggleFs();
  }

  return (
    <div
      ref={ref}
      // Botão direito no quadro: o mesmo menu da lista do canal (o meu tem silenciar e desativar áudio).
      {...(member ? contextMenuProps(() => voiceMemberMenu(member, p), name, { hideTitle: true }) : {})}
      className={cls('tile', kind, speaking && kind === 'user' && 'speaking', focused && 'focused', pseudo && 'pseudo-fs')}
      // Em tela cheia, tocar na imagem não muda o destaque (isso tiraria o quadro da tela cheia).
      onClick={isFs ? undefined : hasBotPanel ? () => openBotPanel(p.userId) : onClick}
      title={hasBotPanel ? `Clique para abrir os controles do ${name}` : focused ? 'Clique para sair do destaque' : 'Clique para destacar'}
    >
      {showVideo ? (
        <VideoView stream={stream!} mirror={isSelf && kind === 'user'} fit={kind === 'screen' ? 'contain' : 'cover'} />
      ) : closedLive ? (
        <div className="tile-placeholder live-closed">
          <Avatar user={member} size={focused ? 72 : 44} />
          <span className="truncate">{isSelf ? 'Você está ao vivo' : `${name} está ao vivo`}</span>
          {isSelf && <span className="live-closed-note dim small">Quem assiste continua vendo a sua tela.</span>}
          <button
            type="button"
            className="btn primary sm"
            onClick={(e) => {
              e.stopPropagation();
              if (isSelf) setWatchingOwnScreen(true);
              else setWatching(p.socketId, true);
            }}
          >
            <Eye size={16} /> {isSelf ? 'Ver minha transmissão' : 'Assistir transmissão'}
          </button>
        </div>
      ) : kind === 'screen' ? (
        <div className="tile-placeholder">
          <LoaderCircle size={22} className="spin" />
          <span>Carregando transmissão…</span>
        </div>
      ) : (
        <div className="tile-avatar" style={{ '--tile-color': member?.avatarColor ?? '#4b5263' } as CSSProperties}>
          {soft && (
            <span className="tile-crown" title="Sensor de pinto mole" aria-label="Sensor de pinto mole">
              👑
            </span>
          )}
          <DecoratedAvatar user={member} size={focused ? 112 : 76} speaking={speaking} decoration={decoration} />
          {/* Ouvindo a música do Groove (cada um no próprio player): o fone por cima da foto. */}
          {kind === 'user' && <TileHeadset userId={p.userId} />}
        </div>
      )}

      {kind === 'screen' && showVideo && <LiveCamPip p={p} stream={tile.camStream ?? null} isSelf={isSelf} />}

      {kind === 'screen' && showVideo && !isSelf && <ControlLayer streamer={p.socketId} />}

      {kind === 'screen' && showVideo && <InkLayer streamer={p.socketId} isSelf={isSelf} />}

      {kind === 'screen' && isSelf && <SelfStreamDiag />}

      <TileExtraBadges p={p} kind={kind} isSelf={isSelf} watching={watching && showVideo} />

      {kind === 'user' && <PerfBadge socketId={p.socketId} isSelf={isSelf} />}

      {hasBotPanel && (
        <button
          type="button"
          className="tile-bot-now"
          onClick={(e) => {
            e.stopPropagation();
            openBotPanel(p.userId);
          }}
          title={`Abrir os controles do ${name}`}
        >
          <Music size={13} />
          <span className="truncate">{botNow ? `${botPaused ? 'Pausado · ' : ''}${botNow}` : 'Abrir controles'}</span>
        </button>
      )}

      {effect && (
        <span key={effect.key} className="tile-effect" aria-hidden>
          {effect.emoji}
        </span>
      )}

      {kind === 'screen' && (
        <div className="tile-badges">
          <span className="badge-live">LIVE</span>
          <StreamViewers streamer={p} participants={participants} members={members} selfId={selfId} />
          {isSelf ? (
            <SelfStreamInfo />
          ) : (
            showVideo && videoTrack && <StreamStats socketId={p.socketId} track={videoTrack} />
          )}
          {watching && (
            <button
              type="button"
              className="tile-unwatch"
              onClick={(e) => {
                e.stopPropagation();
                if (isSelf) setWatchingOwnScreen(false);
                else setWatching(p.socketId, false);
              }}
              title={isSelf ? 'Parar de assistir (a transmissão continua para quem assiste)' : 'Parar de assistir'}
              aria-label={isSelf ? 'Parar de assistir a própria transmissão' : `Parar de assistir a transmissão de ${name}`}
            >
              <EyeOff size={14} />
              <span>Parar de assistir</span>
            </button>
          )}
        </div>
      )}

      {kind === 'screen' && isSelf && <TvWatchingCard members={members} />}

      <div className="tile-name">
        {kind === 'user' && <VoiceStateIcon p={p} />}
        {isSelf ? (
          <span className="truncate">
            {kind === 'screen' ? `Tela de ${name}` : name}
            {kind === 'user' ? ' (você)' : ''}
          </span>
        ) : (
          // Clicar no nome abre o perfil da pessoa: volume, a live dela e "Conversar com @nome".
          <button
            type="button"
            className="tile-name-btn truncate"
            onClick={(e) => {
              e.stopPropagation();
              const el = e.currentTarget;
              setPopAnchor((cur) => (cur ? null : el));
            }}
            title={`Perfil e volume de ${name}`}
            {...profilePrefetchProps(p.userId)}
            aria-haspopup="dialog"
            aria-expanded={!!popAnchor}
          >
            {soft && kind === 'user' && '👑 '}
            {kind === 'screen' ? `Tela de ${name}` : name}
          </button>
        )}
        {!isSelf && kind === 'user' && <TileNetBadge socketId={p.socketId} />}
        {!isSelf && <UserVolumeBadge userId={p.userId} kind={kind === 'screen' ? 'stream' : 'voice'} />}
      </div>

      {game?.valorant ? (
        <ValorantHud v={game.valorant} />
      ) : game?.lol ? (
        <LolHud l={game.lol} />
      ) : game?.deadlock ? (
        <DeadlockHud d={game.deadlock} />
      ) : (
        game?.detail && <TileScore detail={game.detail} color={game.color} />
      )}

      {game && (
        <span
          className="tile-game"
          style={{ '--game-color': game.color ?? '#5865f2' } as CSSProperties}
          title={`Jogando ${game.name}`}
          aria-label={`Jogando ${game.name}`}
        >
          {game.icon ? <img src={game.icon} alt="" draggable={false} /> : <Gamepad2 size={18} />}
        </span>
      )}

      {!isSelf && kind === 'user' && <TileVolumeButton userId={p.userId} />}
      {/* A live tem volume próprio, separado da voz de quem transmite. Só aparece se ela tiver áudio. */}
      {!isSelf && kind === 'screen' && hasAudio && <TileVolumeButton userId={p.userId} kind="stream" />}

      <button className="tile-fs" onClick={fullscreen} title={isFs ? 'Sair da tela cheia' : 'Tela cheia'} aria-label={isFs ? 'Sair da tela cheia' : 'Tela cheia'}>
        {isFs ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>

      {popAnchor && (
        <VoiceUserPopover anchor={popAnchor} participant={p} serverId={p.serverId} onClose={closePop} />
      )}
    </div>
  );
}

/**
 * Webcam junto da tela: a câmera de quem transmite num canto da live, no canto e tamanho que ele
 * escolheu. Não é misturada na imagem da tela: cada um recebe a câmera (que já chega sempre) e o app
 * desenha por cima, sem custo extra para quem transmite.
 */
function LiveCamPip({ p, stream, isSelf }: { p: VoiceParticipant; stream: MediaStream | null; isSelf: boolean }) {
  const cam = p.liveCam;
  const track = stream?.getVideoTracks()[0];
  if (!cam || !(p.camera || p.phoneCam) || !track || track.readyState !== 'live') return null;
  return (
    <div className={cls('live-cam', `at-${cam.corner}`, `size-${cam.size}`)} aria-hidden>
      <VideoView stream={stream!} mirror={isSelf && !p.phoneCam} fit="cover" />
    </div>
  );
}

/** Modo TV: o cartãozinho na minha live com quem está assistindo pela TV. */
function TvWatchingCard({ members }: { members: Map<string, Member> }) {
  const viewers = useVoice(useShallow((s) => [...new Set(Object.values(s.tvViewers))]));
  const me = useApp((s) => s.me);
  const meId = me?.id;
  if (!viewers.length) return null;
  // Os amigos primeiro; a minha própria TV (mesma conta) vem no fim.
  const others = viewers.filter((id) => id !== meId).map((id) => members.get(id)?.displayName ?? tvViewerName(id));
  const mine = viewers.includes(meId ?? '');
  const people =
    others.length > 1 ? `${others.slice(0, -1).join(', ')} e ${others.at(-1)} estão te assistindo pela TV` : `${others[0]} está te assistindo pela TV`;
  const text = !others.length ? 'Sua TV está assistindo' : mine ? `${people} (e a sua TV também)` : people;
  return (
    <div className="tv-watching-card" role="status" onClick={(e) => e.stopPropagation()}>
      <span className="tv-watching-icon" aria-hidden>
        <Tv size={15} />
      </span>
      <span className="tv-watching-avatars" aria-hidden>
        {viewers.slice(0, 3).map((id) => (
          <Avatar key={id} user={members.get(id) ?? (id === meId ? me : undefined)} size={20} />
        ))}
      </span>
      <span className="truncate">{text}</span>
    </div>
  );
}

/** O que está chegando de verdade: ajuda a saber se a lentidão é rede/CPU de quem transmite. */
function StreamStats({ socketId, track }: { socketId: string; track: MediaStreamTrack }) {
  const [stats, setStats] = useState<{ width: number; height: number; fps: number; codec: string; mbps: number | null } | null>(null);
  const buffer = useVoice((s) => s.buffers[socketId]);
  useEffect(() => {
    let alive = true;
    let prev: { bytes: number; at: number } | null = null;
    const poll = async () => {
      const s = await inboundVideoStats(socketId, track);
      if (!alive) return;
      // Bitrate que está chegando: bytes recebidos entre duas leituras.
      let mbps: number | null = null;
      if (s && prev && s.at > prev.at && s.bytes >= prev.bytes) mbps = ((s.bytes - prev.bytes) * 8) / ((s.at - prev.at) / 1000) / 1e6;
      prev = s ? { bytes: s.bytes, at: s.at } : null;
      setStats(s ? { width: s.width, height: s.height, fps: s.fps, codec: s.codec, mbps } : null);
    };
    void poll();
    const t = window.setInterval(poll, 1000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [socketId, track]);
  if (!stats || !stats.height) return null;
  const rate = stats.mbps === null ? '' : stats.mbps >= 1 ? ` · ${stats.mbps.toFixed(1).replace('.', ',')} Mbps` : ` · ${Math.round(stats.mbps * 1000)} kbps`;
  return (
    <span
      className={cls('stream-stats', stats.fps > 0 && stats.fps < 12 && 'low')}
      title={
        'O que está chegando agora: resolução, quadros por segundo, bitrate e codec.' +
        (buffer !== undefined
          ? ` Folga: a live espera ${buffer} ms antes de mostrar, conforme o ping e a perda com quem transmite, para dar tempo de os pacotes perdidos chegarem de novo e a imagem não travar (Configurações > Voz e vídeo).`
          : '')
      }
    >
      {stats.height}p · {stats.fps} fps{rate}
      {stats.codec ? ` · ${stats.codec}` : ''}
      {buffer !== undefined ? ` · folga ${buffer} ms` : ''}
    </span>
  );
}

/** Diagnóstico sobre a própria live, quando ligado no menu de qualidade. */
function SelfStreamDiag() {
  return useStreamDiag() ? <StreamDiagPanel /> : null;
}

/** Qualidade da própria transmissão; clicar abre a troca rápida (vale na hora). */
function SelfStreamInfo() {
  const quality = useVoice((s) => s.quality);
  const preset = presetById(quality);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // O menu sai do quadro (portal no #root): dentro dele ficava preso no empilhamento do quadro
  // (os outros quadros passavam por cima) e deslocado pelo `container-type` do palco.
  // Continua dentro do #root para acompanhar a escala da interface (I4).
  // Abaixo do botão; se não couber, acima. Sempre dentro da tela.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const btn = btnRef.current;
    const menu = menuRef.current;
    if (!btn || !menu) return;
    // Com a escala da interface, as medidas vêm em pixels da tela; o `top/left` do menu, em pixels da interface.
    const z = uiZoom();
    const a = btn.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const w = m.width / z;
    const h = m.height / z;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const below = a.bottom / z + 6;
    const top = below + h + 8 <= vh ? below : Math.max(8, a.top / z - h - 6);
    const left = Math.max(8, Math.min(a.left / z, vw - w - 8));
    setPos({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) =>
      t instanceof Node && (!!btnRef.current?.contains(t) || !!menuRef.current?.contains(t));
    const onDown = (e: Event) => {
      if (!inside(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) setOpen(false);
    };
    const onResize = () => setOpen(false);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  return (
    // Os cliques no menu (portal) ainda sobem pela árvore do React até aqui: não destacam o quadro.
    <span className="stream-quality" onClick={(e) => e.stopPropagation()}>
      <button
        ref={btnRef}
        className="stream-stats as-btn"
        onClick={() => setOpen((o) => !o)}
        aria-label="Mudar a qualidade da transmissão"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Mudar a qualidade da transmissão"
      >
        {preset.label} · {preset.height}p{preset.fps} <ChevronDown size={12} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="stream-quality-menu"
            role="menu"
            style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}
          >
            {STREAM_PRESETS.map((p) => (
              <button
                key={p.id}
                role="menuitemradio"
                aria-checked={p.id === quality}
                className={cls(p.id === quality && 'active')}
                onClick={() => {
                  void setStreamQuality(p.id);
                  setOpen(false);
                }}
              >
                <strong>{p.label}</strong>
                <small>{p.detail}</small>
              </button>
            ))}
            <LiveCamOptions />
            <StreamDiagOptions />
          </div>,
          document.getElementById('root') ?? document.body,
        )}
    </span>
  );
}

const CORNERS: { id: LiveCam['corner']; label: string }[] = [
  { id: 'tl', label: '↖' },
  { id: 'tr', label: '↗' },
  { id: 'bl', label: '↙' },
  { id: 'br', label: '↘' },
];
const SIZES: { id: LiveCam['size']; label: string }[] = [
  { id: 's', label: 'P' },
  { id: 'm', label: 'M' },
  { id: 'l', label: 'G' },
];

/** No menu da minha live: mostrar a webcam num canto da transmissão (canto e tamanho). */
function LiveCamOptions() {
  const liveCam = useVoice((s) => s.liveCam);
  const camOn = useVoice((s) => s.camera || s.phoneCam);
  const cur = liveCam ?? { corner: 'br' as const, size: 'm' as const };
  return (
    <div className="live-cam-options" role="group" aria-label="Câmera na live">
      <label className="live-cam-toggle">
        <input type="checkbox" checked={!!liveCam} onChange={(e) => setLiveCam(e.target.checked ? cur : null)} />
        <span>
          <strong>Câmera na live</strong>
          <small>{camOn ? 'Sua câmera aparece num canto da transmissão.' : 'Ligue a câmera para aparecer na transmissão.'}</small>
        </span>
      </label>
      {liveCam && (
        <div className="live-cam-pickers">
          <span className="live-cam-group" aria-label="Canto">
            {CORNERS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={cls(cur.corner === c.id && 'active')}
                aria-pressed={cur.corner === c.id}
                onClick={() => setLiveCam({ ...cur, corner: c.id })}
                title="Canto da câmera"
              >
                {c.label}
              </button>
            ))}
          </span>
          <span className="live-cam-group" aria-label="Tamanho">
            {SIZES.map((z) => (
              <button
                key={z.id}
                type="button"
                className={cls(cur.size === z.id && 'active')}
                aria-pressed={cur.size === z.id}
                onClick={() => setLiveCam({ ...cur, size: z.id })}
                title="Tamanho da câmera"
              >
                {z.label}
              </button>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

/** Para de assistir a todas as transmissões abertas de uma vez (a própria live continua indo). */
function stopWatchingAll() {
  for (const id of Object.keys(useVoice.getState().watching)) setWatching(id, false);
}

function CallControls() {
  const v = useVoice(
    useShallow((s) => ({
      status: s.status,
      serverId: s.serverId,
      channelId: s.channelId,
      muted: s.muted || s.serverMuted,
      deafened: s.deafened || s.serverDeafened,
      camera: s.camera,
      screen: s.screen,
      youtube: !!s.youtube,
      activity: !!s.activity,
    })),
  );
  const radioOn = useRadioOn();
  // Quantas transmissões de outras pessoas estou assistindo agora (a minha prévia não entra aqui).
  const watchingOthers = useVoice((s) => Object.keys(s.watching).length);
  const videoAllowed = can(useAccess(v.serverId, v.channelId), Perm.VIDEO);
  const ready = v.status === 'connected' && videoAllowed;
  const micOff = v.muted || v.deafened;
  // Bar enxuto: [microfone ▾ | câmera]  [tela | (parar de assistir) | …]  [desconectar]. Assistir
  // juntos, atividades e o painel de sons ficam dentro do "…".
  return (
    <div className="call-controls">
      <div className="call-group">
        <button
          className={cls('call-btn', micOff && 'off')}
          onClick={() => void toggleMute()}
          title={micOff ? 'Ativar microfone' : 'Silenciar microfone'}
          aria-label={micOff ? 'Ativar microfone' : 'Silenciar microfone'}
        >
          {micOff ? <MicOff size={22} /> : <Mic size={22} />}
        </button>
        <button
          className="call-btn caret"
          onClick={(e) => void openMicMenu(e.currentTarget)}
          title="Microfone, saída de áudio e supressão de ruído"
          aria-label="Opções do microfone"
          aria-haspopup="menu"
        >
          <ChevronDown size={16} />
        </button>
        <button
          className={cls('call-btn', v.camera && 'on')}
          onClick={() => void toggleCamera()}
          disabled={!ready}
          title={v.camera ? 'Desligar câmera' : 'Ligar câmera'}
          aria-label={v.camera ? 'Desligar câmera' : 'Ligar câmera'}
        >
          {v.camera ? <Video size={22} /> : <VideoOff size={22} />}
        </button>
      </div>
      <div className="call-group">
        <button
          className={cls('call-btn', v.screen && 'live')}
          onClick={() => void toggleScreen()}
          disabled={!ready || (!v.screen && !canShareScreen())}
          title={v.screen ? 'Parar de compartilhar a tela' : screenShareHint()}
          aria-label={v.screen ? 'Parar de compartilhar a tela' : 'Compartilhar a tela'}
        >
          {v.screen ? <ScreenShareOff size={22} /> : <ScreenShare size={22} />}
        </button>
        <AndroidAudioRouteButton />
        {watchingOthers > 0 && (
          <button
            className="call-btn"
            onClick={stopWatchingAll}
            title={watchingOthers === 1 ? 'Parar de assistir à transmissão' : 'Parar de assistir às transmissões'}
            aria-label="Parar de assistir às transmissões da chamada"
          >
            <EyeOff size={22} />
          </button>
        )}
        <button
          className={cls('call-btn', (v.youtube || radioOn || v.activity) && 'on-soft', v.deafened && 'off')}
          onClick={(e) => {
            const anchor = e.currentTarget;
            // Assistir juntos, atividades e sons agora moram aqui dentro, para o bar ficar enxuto.
            const leading: MenuEntry[] =
              v.status === 'connected'
                ? [
                    { label: 'Assistir e ouvir juntos', icon: <WatchListenIcon size={15} />, onClick: () => openMediaMenu(anchor) },
                    {
                      label: v.activity ? 'Atividade aberta no canal' : 'Atividades (jogos)',
                      icon: <Gamepad2 size={15} />,
                      onClick: () => v.serverId && openModal({ type: 'activities', serverId: v.serverId, channelId: v.channelId }),
                    },
                    { label: 'Painel de sons', icon: <Sparkles size={15} />, onClick: () => openSoundboard(anchor) },
                    'sep',
                  ]
                : [];
            openMoreMenu(anchor, leading);
          }}
          title="Mais opções"
          aria-label="Mais opções"
          aria-haspopup="menu"
        >
          {v.deafened ? <HeadphoneOff size={22} /> : <Ellipsis size={22} />}
        </button>
      </div>
      <button className="call-btn danger hangup" onClick={leaveVoice} title="Desconectar" aria-label="Desconectar da chamada">
        <PhoneOff size={22} />
      </button>
    </div>
  );
}

/** V5: aviso discreto quando a conexão com esta pessoa está instável ou ruim. */
function TileNetBadge({ socketId }: { socketId: string }) {
  const n = useVoice((s) => s.net[socketId]);
  if (!n || n.level === 'good') return null;
  const text = `Conexão ${NET_LABEL[n.level].toLowerCase()}: ${n.rtt ?? '–'} ms, ${n.loss}% de perda`;
  return (
    <span className={cls('tile-net', n.level)} title={text} aria-label={text}>
      <SignalLow size={14} />
    </span>
  );
}

/** V6: abre a conversa de texto do canal de voz ao lado da chamada. */
function VoiceChatButton({ channelId }: { channelId: string }) {
  const open = useApp((s) => s.voiceChat);
  const unread = useApp((s) => !s.voiceChat && !!s.unread[channelId]);
  return (
    <button
      className={cls('icon-btn', open && 'active', unread && 'has-dot')}
      onClick={() => setVoiceChat(!open)}
      title={open ? 'Fechar a conversa' : 'Abrir a conversa do canal'}
      aria-label={open ? 'Fechar a conversa do canal' : 'Abrir a conversa do canal'}
      aria-pressed={open}
    >
      <MessageSquare size={20} />
    </button>
  );
}

/** Placar da partida no topo do quadro (Valorant: "Competitivo · Ascent · 8–5"). Sem placar, só o texto. */
function TileScore({ detail, color }: { detail: string; color: string | null }) {
  const m = /^(.*?)\s*·?\s*(\d+)–(\d+)$/.exec(detail);
  const info = m ? m[1].replace(/\s*·\s*$/, '') : detail;
  return (
    <div className="tile-score" style={{ '--game-color': color ?? '#5865f2' } as CSSProperties} aria-label={`Partida: ${detail}`}>
      {m && (
        <span className="tile-score-nums">
          <b className="ally">{m[2]}</b>
          <span className="sep">:</span>
          <b className="enemy">{m[3]}</b>
        </span>
      )}
      {info && <span className="tile-score-info">{info}</span>}
    </div>
  );
}

/**
 * Placar no topo do quadro com cara de HUD do Valorant: seu time em verde-água, o outro em
 * vermelho, a fila e o mapa no meio; embaixo o elo e o grupo. No menu, o resultado da última partida.
 */
function ValorantHud({ v }: { v: ValorantInfo }) {
  const now = useNow(60_000);
  const sub = [v.rank, v.partySize > 1 ? `Grupo de ${v.partySize}` : 'Solo'].filter(Boolean).join(' · ');
  const recent = v.last && now - v.last.endedAt < 60 * 60_000 ? v.last : null;
  let body: ReactNode;
  if (v.state === 'INGAME') {
    body = (
      <div className="vhud-row">
        <span className="vhud-score ally">{v.ally}</span>
        <span className="vhud-mid">
          <span className="vhud-queue">{v.queue || 'Partida'}</span>
          {v.map && <span className="vhud-map">{v.map}</span>}
        </span>
        <span className="vhud-score enemy">{v.enemy}</span>
      </div>
    );
  } else if (v.state === 'PREGAME') {
    body = (
      <div className="vhud-row">
        <span className="vhud-mid wide">
          <span className="vhud-queue">Seleção de agente</span>
          {v.map && <span className="vhud-map">{v.map}</span>}
        </span>
      </div>
    );
  } else if (recent) {
    const r = valorantResult(recent);
    body = (
      <div className={cls('vhud-row vhud-result', r.tone)}>
        <span className="vhud-banner">{r.label}</span>
        <span className="vhud-mid">
          <span className="vhud-queue">
            {recent.ally} – {recent.enemy}
          </span>
          <span className="vhud-map">
            {recent.kills} / {recent.deaths} / {recent.assists}
          </span>
        </span>
      </div>
    );
  } else {
    body = (
      <div className="vhud-row">
        <span className="vhud-mid wide">
          <span className="vhud-queue">No menu</span>
        </span>
      </div>
    );
  }
  return (
    <div className="vhud" aria-label={`Valorant: ${sub}`}>
      {body}
      {sub && <div className="vhud-sub" title={v.party.length ? `Com ${v.party.join(', ')}` : undefined}>{sub}</div>}
      <HudPlayers players={matchPlayers({ valorant: v })} />
    </div>
  );
}

/** Placar do LoL no topo do quadro: abates do seu time (azul) e do outro (vermelho), tempo e modo. */
function LolHud({ l }: { l: LolInfo }) {
  const clock = `${Math.floor(l.time / 60)}:${String(l.time % 60).padStart(2, '0')}`;
  const me = [l.champion && `${l.champion} nv ${l.level}`, `${l.kills}/${l.deaths}/${l.assists}`, `${l.cs} CS`].filter(Boolean).join(' · ');
  return (
    <div className="lhud" aria-label={`League of Legends: ${me}`}>
      <div className="lhud-row">
        <span className="lhud-side ally">
          <b>{l.allyKills}</b>
          <small title="Torres e dragões">
            {l.allyTowers}T · {l.allyDragons}D
          </small>
        </span>
        <span className="lhud-mid">
          <span className="lhud-clock">{clock}</span>
          {l.mode && <span className="lhud-mode">{l.mode}</span>}
        </span>
        <span className="lhud-side enemy">
          <small title="Torres e dragões">
            {l.enemyTowers}T · {l.enemyDragons}D
          </small>
          <b>{l.enemyKills}</b>
        </span>
      </div>
      <div className="lhud-sub">{l.rank ? `${me} · ${l.rank}` : me}</div>
      <HudPlayers players={matchPlayers({ lol: l })} />
    </div>
  );
}

/** Versão compacta dos jogadores no HUD: campeão/agente e elo, aliados à esquerda e inimigos à direita. */
function HudPlayers({ players }: { players: MatchPlayer[] }) {
  if (players.length === 0) return null;
  const side = (list: MatchPlayer[], team: string) => (
    <span className={`hud-players-side ${team}`}>
      {list.map((p) => (
        <span key={p.key} className={cls('hud-player', p.me && 'me')} title={[p.name, p.rank].filter(Boolean).join(' · ')}>
          <b>{p.pick || '—'}</b>
          {p.rank && <small>{shortRank(p.rank)}</small>}
        </span>
      ))}
    </span>
  );
  const allies = players.filter((p) => p.ally);
  const enemies = players.filter((p) => !p.ally);
  return (
    <div className="hud-players">
      {side(allies, 'ally')}
      {enemies.length > 0 && side(enemies, 'enemy')}
    </div>
  );
}

/** Um botão só para assistir (YouTube) e ouvir (rádio) juntos: o card mostra os dois, em abas. */
function openMediaMenu(anchor: HTMLElement) {
  openMenuAt(anchor, [{ key: 'media', content: <MediaPanel /> }], 'Assistir e ouvir juntos');
}

function MediaPanel() {
  const youtubeOn = useVoice((s) => !!s.youtube);
  const radioOn = useRadioOn();
  const [tab, setTab] = useState<'youtube' | 'radio'>(radioOn && !youtubeOn ? 'radio' : 'youtube');
  return (
    <div className="media-panel">
      <div className="media-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'youtube'} className={cls(tab === 'youtube' && 'on')} onClick={() => setTab('youtube')}>
          <TvMinimalPlay size={16} /> Assistir{youtubeOn && <span className="media-dot" />}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'radio'} className={cls(tab === 'radio' && 'on')} onClick={() => setTab('radio')}>
          <Music size={16} /> Rádio{radioOn && <span className="media-dot" />}
        </button>
      </div>
      {tab === 'youtube' ? <YoutubePanel /> : <RadioPanel />}
    </div>
  );
}

/** Mistura dos ícones: a TV do "assistir" cortada à direita, com a nota da música no corte. */
function WatchListenIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3" />
      <path d="M7 21h6" />
      <path d="M8 7.5v5l4-2.5z" />
      <path d="M19 19.5V11l3-1" />
      <circle cx="17" cy="19.5" r="2" />
    </svg>
  );
}
