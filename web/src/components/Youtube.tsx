/**
 * Assistir juntos (YouTube): o quadro do vídeo no palco da chamada e o painel para
 * passar um vídeo. Cada pessoa escolhe se assiste; só quem passou controla.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Eye, EyeOff, Maximize2, Minimize2, Pause, Play, Square, TvMinimalPlay, Volume2, VolumeX } from 'lucide-react';
import { can, myAccess, Perm, useAccess } from '../permissions';
import { useApp } from '../state';
import type { Member } from '../types';
import { cls } from '../util';
import { setWatchingYoutube, startYoutube, stopYoutube, youtubeControl } from '../voice/engine';
import { useVoice } from '../voice/store';
import {
  connectPlayer,
  embedUrl,
  expectedPosition,
  setYoutubeVolume,
  useYoutubeVolume,
  YT,
  youtubeThumb,
  type PlayerControl,
  type PlayerInfo,
  type YoutubeState,
} from '../voice/youtube';
import { Avatar } from './Avatar';
import { closeContextMenu, openMenuAt } from './ContextMenu';

/** Encerrar o vídeo dos outros: quem modera a voz do canal (mover membros). */
function useCanStop(session: YoutubeState | null) {
  const v = useVoice(useShallow((s) => ({ selfId: s.selfId, serverId: s.serverId, channelId: s.channelId })));
  const access = useAccess(v.serverId, v.channelId);
  return !!session && (session.ownerSocketId === v.selfId || can(access, Perm.MOVE_MEMBERS));
}

/** Quadro do vídeo no palco: chamada para assistir ou o player sincronizado. */
export function YoutubeTile({
  session,
  owner,
  focused,
  onToggleFocus,
}: {
  session: YoutubeState;
  owner?: Member;
  focused?: boolean;
  onToggleFocus: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { watching, selfId } = useVoice(useShallow((s) => ({ watching: s.watchingYoutube, selfId: s.selfId })));
  const isOwner = session.ownerSocketId === selfId;
  const canStop = useCanStop(session);
  const ownerName = owner?.displayName ?? 'Alguém';

  function fullscreen(e: MouseEvent) {
    e.stopPropagation();
    if (document.fullscreenElement) void document.exitFullscreen();
    else void ref.current?.requestFullscreen?.();
  }

  return (
    // Com o vídeo aberto, clicar nele não troca o destaque (mudar de lugar recarregaria o player).
    <div
      ref={ref}
      className={cls('tile youtube', focused && 'focused', watching && 'watching')}
      onClick={watching ? undefined : onToggleFocus}
      title={watching ? undefined : focused ? 'Clique para sair do destaque' : 'Clique para destacar'}
    >
      {watching ? (
        <YoutubePlayer session={session} isOwner={isOwner} />
      ) : (
        <div className="tile-placeholder yt-closed" style={{ '--yt-thumb': `url(${youtubeThumb(session.videoId)})` } as CSSProperties}>
          <span className="yt-closed-badge">
            <TvMinimalPlay size={14} /> YouTube
          </span>
          <strong className="yt-closed-title">{session.title ?? 'Vídeo do YouTube'}</strong>
          <span className="yt-closed-by">
            <Avatar user={owner} size={20} /> {ownerName} está passando
          </span>
          <button
            type="button"
            className="btn primary sm"
            onClick={(e) => {
              e.stopPropagation();
              setWatchingYoutube(true);
            }}
          >
            <Eye size={16} /> Assistir vídeo
          </button>
        </div>
      )}

      <div className="tile-badges">
        <span className="badge-yt">
          <TvMinimalPlay size={12} /> YOUTUBE
        </span>
        {watching && <span className="stream-stats truncate yt-title-badge">{session.title ?? ''}</span>}
      </div>

      {watching && (
        <div className="yt-bar" onClick={(e) => e.stopPropagation()}>
          <YoutubeVolume />
          <span className="spacer" />
          {isOwner && (
            <button
              type="button"
              className="yt-bar-btn"
              onClick={() => youtubeControl({ playing: !session.playing, position: expectedPosition(session) })}
              title={session.playing ? 'Pausar para todos' : 'Continuar para todos'}
            >
              {session.playing ? <Pause size={15} /> : <Play size={15} />}
              <span>{session.playing ? 'Pausar' : 'Continuar'}</span>
            </button>
          )}
          {canStop && (
            <button type="button" className="yt-bar-btn danger" onClick={stopYoutube} title="Encerrar o vídeo para todos">
              <Square size={14} />
              <span>Encerrar</span>
            </button>
          )}
          <button type="button" className="yt-bar-btn" onClick={() => setWatchingYoutube(false)} title="Fechar o vídeo só para você">
            <EyeOff size={15} />
            <span>Parar de assistir</span>
          </button>
        </div>
      )}

      <div className="tile-name">
        <span className="truncate">YouTube de {ownerName}</span>
      </div>

      <button className="tile-fs" onClick={fullscreen} title="Tela cheia" aria-label="Tela cheia">
        {document.fullscreenElement === ref.current && ref.current ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>
    </div>
  );
}

function YoutubeVolume() {
  const volume = useYoutubeVolume((s) => s.volume);
  return (
    <label className="yt-volume" title="Volume do vídeo (só para você)">
      {volume > 0 ? <Volume2 size={15} /> : <VolumeX size={15} />}
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={volume}
        aria-label="Volume do vídeo"
        onChange={(e) => setYoutubeVolume(Number(e.target.value))}
      />
    </label>
  );
}

/**
 * O player sincronizado. Quem assiste é corrigido quando se distancia do estado do
 * canal; o dono usa os controles do YouTube e o que ele faz (pausar, pular,
 * continuar) vira o estado do canal para todos.
 */
function YoutubePlayer({ session, isOwner }: { session: YoutubeState; isOwner: boolean }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ctl = useRef<PlayerControl | null>(null);
  const info = useRef<PlayerInfo | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const volume = useYoutubeVolume((s) => s.volume);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  /** Quando eu mesmo mandei um comando ao player (para não confundir com ação do dono). */
  const lastCmd = useRef(0);
  const titleSent = useRef(false);

  // O endereço só muda com outro vídeo (ou outro dono): mudar à toa recarregaria o player.
  const src = useMemo(
    () => embedUrl(session.videoId, { start: expectedPosition(session), controls: isOwner }),
    [session.videoId, session.ownerSocketId, isOwner],
  );

  useEffect(() => {
    const f = iframeRef.current;
    if (!f) return;
    titleSent.current = false;
    let readyOnce = false;
    const c = connectPlayer(f, (next) => {
      const before = info.current;
      info.current = next;
      if (next.ready && !readyOnce) {
        readyOnce = true;
        c.volume(volumeRef.current);
        sync();
      }
      if (!isOwner) return;
      const s = sessionRef.current;
      if (next.title && !s.title && !titleSent.current) {
        titleSent.current = true;
        youtubeControl({ title: next.title });
      }
      // O dono apertou play/pause (ou o vídeo acabou) no player do YouTube: vale para todos.
      if (before && before.state !== next.state && performance.now() - lastCmd.current > 1500) {
        if (next.state === YT.PLAYING && !s.playing) youtubeControl({ playing: true, position: next.time });
        else if ((next.state === YT.PAUSED || next.state === YT.ENDED) && s.playing) youtubeControl({ playing: false, position: next.time });
      }
    });
    ctl.current = c;
    return () => {
      c.dispose();
      ctl.current = null;
      info.current = null;
    };
  }, [src]);

  /** Acerta o player pelo estado do canal (e, no dono, avisa se ele pulou para outro ponto). */
  function sync() {
    const c = ctl.current;
    const i = info.current;
    if (!c || !i?.ready) return;
    const s = sessionRef.current;
    const exp = expectedPosition(s);
    const settled = i.state === YT.PLAYING || i.state === YT.PAUSED;
    if (isOwner) {
      // Comando que veio dos botões do quadro (Pausar/Continuar): o player do dono obedece.
      if (!s.playing && i.state === YT.PLAYING && performance.now() - lastCmd.current > 800) {
        lastCmd.current = performance.now();
        c.pause();
        return;
      }
      if (s.playing && i.state === YT.PAUSED && performance.now() - lastCmd.current > 800) {
        lastCmd.current = performance.now();
        c.play();
        return;
      }
      // Pulou pela barra do YouTube: o novo ponto vale para todos.
      if (settled && performance.now() - lastCmd.current > 1500 && Math.abs(i.time - exp) > (s.playing ? 2 : 1)) {
        youtubeControl({ playing: i.state === YT.PLAYING, position: i.time });
      }
      return;
    }
    const tooFar = i.duration > 0 && exp > i.duration;
    if (s.playing && !tooFar) {
      if (i.state !== YT.PLAYING && i.state !== YT.BUFFERING) {
        lastCmd.current = performance.now();
        c.play();
      }
      if (Math.abs(i.time - exp) > 2) c.seek(exp);
    } else {
      if (i.state === YT.PLAYING || i.state === YT.BUFFERING) c.pause();
      if (Math.abs(i.time - s.position) > 1) c.seek(s.position);
    }
  }

  // Confere a cada segundo e logo que o estado do canal muda.
  useEffect(() => {
    const t = window.setInterval(sync, 1000);
    return () => window.clearInterval(t);
  }, [src]);
  useEffect(() => {
    sync();
  }, [session.playing, session.position, session.atLocal]);
  useEffect(() => {
    ctl.current?.volume(volume);
  }, [volume]);

  return (
    <div className="yt-player">
      <iframe
        ref={iframeRef}
        key={src}
        src={src}
        title={session.title ?? 'Vídeo do YouTube'}
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {/* Quem só assiste não mexe no player (pausar/pular é de quem passou o vídeo). */}
      {!isOwner && <div className="yt-shield" title="Só quem passou o vídeo controla" />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Painel do botão "Assistir juntos"
// ---------------------------------------------------------------------------

export function openYoutubeMenu(anchor: HTMLElement) {
  openMenuAt(anchor, [{ key: 'yt', content: <YoutubePanel /> }], 'Assistir juntos (YouTube)');
}

export function YoutubePanel() {
  const v = useVoice(
    useShallow((s) => ({ youtube: s.youtube, watching: s.watchingYoutube, selfId: s.selfId, serverId: s.serverId, channelId: s.channelId })),
  );
  const owner = useApp((s) =>
    v.youtube && v.serverId ? s.details[v.serverId]?.members.find((m) => m.id === v.youtube!.ownerUserId) : undefined,
  );
  const canStop = useCanStop(v.youtube);
  const mine = !!v.youtube && v.youtube.ownerSocketId === v.selfId;
  const canStart = can(myAccess(v.serverId, v.channelId), Perm.VIDEO);

  if (v.youtube && !mine) {
    return (
      <div className="ytp">
        <YoutubeCard session={v.youtube} by={owner?.displayName} />
        {v.watching ? (
          <button type="button" className="btn ghost sm" onClick={() => setWatchingYoutube(false)}>
            <EyeOff size={15} /> Parar de assistir
          </button>
        ) : (
          <button
            type="button"
            className="btn primary sm"
            onClick={() => {
              setWatchingYoutube(true);
              closeContextMenu();
            }}
          >
            <Eye size={15} /> Assistir vídeo
          </button>
        )}
        {canStop && (
          <button type="button" className="btn ghost sm danger-text" onClick={stopYoutube}>
            <Square size={14} /> Encerrar para todos
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="ytp">
      {v.youtube && <YoutubeCard session={v.youtube} by="você" />}
      {canStart ? (
        <StartForm replacing={!!v.youtube} />
      ) : (
        <p className="menu-note">Seu cargo não permite transmitir neste canal.</p>
      )}
      {mine && (
        <button type="button" className="btn ghost sm danger-text" onClick={stopYoutube}>
          <Square size={14} /> Encerrar para todos
        </button>
      )}
    </div>
  );
}

function YoutubeCard({ session, by }: { session: YoutubeState; by?: string }) {
  return (
    <div className="ytp-card">
      <img src={youtubeThumb(session.videoId)} alt="" className="ytp-thumb" />
      <span className="ytp-card-text">
        <strong className="truncate">{session.title ?? 'Vídeo do YouTube'}</strong>
        <span className="dim small">
          {session.playing ? 'Tocando' : 'Pausado'}
          {by ? ` · passando por ${by}` : ''}
        </span>
      </span>
    </div>
  );
}

function StartForm({ replacing }: { replacing: boolean }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // O menu pega o foco ao abrir: devolve para o campo do link.
  useEffect(() => {
    const t = window.setTimeout(() => input.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    const ok = await startYoutube(url);
    setBusy(false);
    if (ok) closeContextMenu();
  }

  return (
    <form className="ytp-form" onSubmit={(e) => void submit(e)}>
      <input
        ref={input}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="Cole o link do vídeo do YouTube"
        aria-label="Link do vídeo do YouTube"
        inputMode="url"
      />
      <button type="submit" className="btn primary sm" disabled={!url.trim() || busy}>
        <TvMinimalPlay size={15} /> {replacing ? 'Trocar o vídeo' : 'Passar no canal'}
      </button>
      {!replacing && (
        <p className="menu-note">Quem está na chamada escolhe se quer assistir. Só você pausa, pula e encerra.</p>
      )}
    </form>
  );
}
