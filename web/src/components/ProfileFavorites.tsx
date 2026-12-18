/**
 * Jogo favorito e música do perfil (Turbo) no cartão de perfil.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AlertCircle, Clock, LoaderCircle, Music, Pause, Play, RotateCcw, Star, Volume2, VolumeX } from 'lucide-react';
import { create } from 'zustand';
import type { FavoriteGame, FavoriteThemeProps, ProfileMusic } from '../types';
import { Cs2Favorite } from './Cs2Graffiti';
import { DeadlockFavorite } from './DeadlockPunk';
import { LolFavorite } from './LolHextech';
import { ValorantFavorite } from './ValorantPoster';
import { cls, readLocal, writeLocal } from '../util';
import { connectPlayer, embedUrl, YT, youtubeThumb, type PlayerControl, type PlayerInfo } from '../voice/youtube';
import './ProfileFavorites.css';

/** Quanto dura o trecho da música do perfil (s). */
export const MUSIC_SNIPPET_S = 30;

const FADE_IN_S = 1.5;
const FADE_OUT_S = 2;

const VOL_KEY = 'opendiscord.profileMusic.volume';
const AUTOPLAY_KEY = 'opendiscord.profileMusic.autoplay';
const DEFAULT_VOLUME = 50;

// ---------------------------------------------------------------------------
// Preferências locais da música do perfil (volume e tocar sozinho)
// ---------------------------------------------------------------------------

function readSavedVolume(): number {
  const raw = readLocal(VOL_KEY);
  if (raw === null) return DEFAULT_VOLUME;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : DEFAULT_VOLUME;
}

function readSavedAutoplay(): boolean {
  const raw = readLocal(AUTOPLAY_KEY);
  return raw === null ? true : raw !== '0' && raw !== 'false';
}

const initialVolume = readSavedVolume();

const useProfileMusicPrefs = create<{
  volume: number;
  /** último volume ligado (para restaurar ao sair do mudo) */
  lastVolume: number;
  autoplay: boolean;
}>(() => ({
  volume: initialVolume,
  lastVolume: initialVolume > 0 ? initialVolume : DEFAULT_VOLUME,
  autoplay: readSavedAutoplay(),
}));

function setProfileMusicVolume(next: number) {
  const volume = Math.min(100, Math.max(0, Math.round(next)));
  useProfileMusicPrefs.setState((s) => ({
    volume,
    lastVolume: volume > 0 ? volume : s.lastVolume,
  }));
  writeLocal(VOL_KEY, String(volume));
}

function toggleProfileMusicMute() {
  const { volume, lastVolume } = useProfileMusicPrefs.getState();
  setProfileMusicVolume(volume > 0 ? 0 : lastVolume > 0 ? lastVolume : DEFAULT_VOLUME);
}

function setProfileMusicAutoplay(on: boolean) {
  useProfileMusicPrefs.setState({ autoplay: on });
  writeLocal(AUTOPLAY_KEY, on ? '1' : '0');
}

/** Preferência local: tocar a música do perfil sozinha ao abrir perfis. */
export function useProfileMusicAutoplay(): boolean {
  return useProfileMusicPrefs((s) => s.autoplay);
}

// ---------------------------------------------------------------------------
// Só uma música de perfil toca por vez no app
// ---------------------------------------------------------------------------

let activeStop: (() => void) | null = null;

/** Vai tocar: para a música de perfil que estiver tocando (também a prévia do editor). */
export function claimPlayback(stop: () => void) {
  if (activeStop && activeStop !== stop) activeStop();
  activeStop = stop;
}

export function releasePlayback(stop: () => void) {
  if (activeStop === stop) activeStop = null;
}

// ---------------------------------------------------------------------------
// Jogo favorito
// ---------------------------------------------------------------------------

/** Cor determinística para o degradê de reserva (igual à Cover da Steam para appids numéricos). */
function hueOf(id: string): number {
  const n = Number(id);
  if (Number.isFinite(n) && n > 0) return (Math.floor(n) * 47) % 360;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

/** "312 h jogadas", "1 h jogada", "45 min jogados", "menos de 1 min jogado". */
function formatPlaytime(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return null;
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'menos de 1 min jogado';
  if (min < 60) return min === 1 ? '1 min jogado' : `${min} min jogados`;
  const h = Math.floor(min / 60);
  return h === 1 ? '1 h jogada' : `${h.toLocaleString('pt-BR')} h jogadas`;
}

/** Só o número de horas ("1.874"); null abaixo de 1 h ou quando não se sabe. */
function hoursOnly(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 3_600_000) return null;
  return Math.floor(ms / 3_600_000).toLocaleString('pt-BR');
}

/** Cartão do jogo favorito no perfil. */
export function FavoriteGameCard({ game }: { game: FavoriteGame }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgOk = !!game.imageUrl && failedUrl !== game.imageUrl;
  const hue = hueOf(game.id);
  const playtime = formatPlaytime(game.playtimeMs);

  // Jogos com integração do Concord: o cartão com o visual do Concord para o jogo.
  if (game.kind) {
    const record = game.record ?? null;
    const theme: FavoriteThemeProps = {
      playtime,
      hours: hoursOnly(game.playtimeMs),
      record,
      winRate: record ? Math.round((record.wins / Math.max(1, record.wins + record.losses)) * 100) : null,
    };
    if (game.kind === 'cs2') return <Cs2Favorite {...theme} />;
    if (game.kind === 'valorant') return <ValorantFavorite {...theme} />;
    if (game.kind === 'lol') return <LolFavorite {...theme} />;
    if (game.kind === 'deadlock') return <DeadlockFavorite {...theme} />;
  }

  if (game.source === 'steam') {
    return (
      <section className="pf-fav-game steam" style={{ '--h': hue } as CSSProperties} aria-label={`Jogo favorito: ${game.name}`}>
        {imgOk && (
          <img
            className="pf-fav-cover"
            src={game.imageUrl!}
            alt=""
            loading="lazy"
            draggable={false}
            onError={() => setFailedUrl(game.imageUrl)}
          />
        )}
        <div className="pf-fav-scrim" aria-hidden />
        <div className="pf-fav-overlay">
          <span className="pf-fav-kicker">
            <Star size={11} aria-hidden /> Jogo favorito
          </span>
          <div className="pf-fav-info">
            <strong className="pf-fav-name" title={game.name}>
              {game.name}
            </strong>
            {playtime && (
              <span className="pf-fav-time">
                <Clock size={12} aria-hidden /> {playtime}
              </span>
            )}
          </div>
        </div>
      </section>
    );
  }

  const color = game.color?.trim() || null;
  const style = {
    '--h': hue,
    ...(color ? { '--game-color': color } : {}),
  } as CSSProperties;

  return (
    <section className={cls('pf-fav-game', 'from-app', color && 'has-color')} style={style} aria-label={`Jogo favorito: ${game.name}`}>
      <div className="pf-fav-app-body">
        {imgOk && (
          <span className="pf-fav-icon" aria-hidden>
            <img
              src={game.imageUrl!}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => setFailedUrl(game.imageUrl)}
            />
          </span>
        )}
        <div className="pf-fav-info">
          <span className="pf-fav-app-kicker">
            <Star size={11} aria-hidden /> Jogo favorito
          </span>
          <strong className="pf-fav-name" title={game.name}>
            {game.name}
          </strong>
          {playtime && (
            <span className="pf-fav-time">
              <Clock size={12} aria-hidden /> {playtime}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Música do perfil
// ---------------------------------------------------------------------------

type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

/** Ganho de entrada (~1,5 s) e saída (~2 s) do trecho. */
function fadeGain(elapsed: number, snippetLen: number): number {
  if (snippetLen <= 0) return 1;
  const fadeIn = Math.min(FADE_IN_S, snippetLen * 0.4);
  const fadeOut = Math.min(FADE_OUT_S, snippetLen * 0.5);
  const gIn = fadeIn > 0 ? Math.min(1, Math.max(0, elapsed) / fadeIn) : 1;
  const gOut = fadeOut > 0 ? Math.min(1, Math.max(0, snippetLen - elapsed) / fadeOut) : 1;
  return Math.max(0, Math.min(1, gIn, gOut));
}

function SourceIcon({ source }: { source: ProfileMusic['source'] }) {
  if (source === 'spotify') {
    return (
      <svg className="pf-music-source" viewBox="0 0 24 24" width={14} height={14} aria-hidden="true">
        <path
          fill="#1DB954"
          d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.58 14.42a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.16a.75.75 0 1 1-.33-1.46c4.58-1.05 8.5-.6 11.66 1.34.35.22.46.68.25 1.03Zm1.22-2.72a.94.94 0 0 1-1.29.31c-3.23-1.98-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.37-1.33 9.8-.69 13.5 1.59.44.27.58.85.31 1.3Zm.1-2.83c-3.87-2.3-10.26-2.51-13.95-1.39a1.12 1.12 0 1 1-.65-2.15c4.24-1.29 11.3-1.04 15.75 1.6a1.12 1.12 0 0 1-1.15 1.94Z"
        />
      </svg>
    );
  }
  return (
    <svg className="pf-music-source" viewBox="0 0 24 24" width={14} height={14} aria-hidden="true">
      <path
        fill="#FF0000"
        d="M22.54 6.42a2.78 2.78 0 0 0-1.95-1.96C18.88 4 12 4 12 4s-6.88 0-8.59.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58 2.78 2.78 0 0 0 1.95 1.96C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.95-1.96A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58Z"
      />
      <path fill="#fff" d="M9.75 15.02 15.5 12 9.75 8.98v6.04Z" />
    </svg>
  );
}

/**
 * Música do perfil. Com `autoplay`, toca o trecho (de `music.start`, por MUSIC_SNIPPET_S segundos) assim
 * que aparece; sem, mostra a música com o botão de tocar.
 */
export function ProfileMusicPlayer({ music, autoplay }: { music: ProfileMusic; autoplay: boolean }) {
  const start = Math.max(0, Math.floor(music.start));
  return <MusicPlayerInner key={`${music.videoId}:${start}`} music={music} start={start} autoplay={autoplay} />;
}

function MusicPlayerInner({ music, start, autoplay }: { music: ProfileMusic; start: number; autoplay: boolean }) {
  const initialAutoplay = useRef(autoplay).current;
  const volume = useProfileMusicPrefs((s) => s.volume);
  const autoPref = useProfileMusicPrefs((s) => s.autoplay);

  // Só monta o iframe quando for tocar: embedUrl tem autoplay=1, então sem autoplay ele espera o clique.
  const [mounted, setMounted] = useState(initialAutoplay);
  const [status, setStatus] = useState<PlaybackStatus>(initialAutoplay ? 'loading' : 'idle');
  const [elapsed, setElapsed] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedThumb, setFailedThumb] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ctlRef = useRef<PlayerControl | null>(null);
  const infoRef = useRef<PlayerInfo | null>(null);
  const wantPlayingRef = useRef(initialAutoplay);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const sentVolumeRef = useRef(-1);
  const elapsedRef = useRef(0);
  const playerDurationRef = useRef(0);
  const musicDurationRef = useRef(music.duration);
  musicDurationRef.current = music.duration;
  const anchorRef = useRef({ time: start, at: 0 });
  const seekingStartUntilRef = useRef(0);
  const readyAtRef = useRef(0);

  const snippetLenOf = (trackDur: number | null) => {
    if (!trackDur || trackDur <= 0) return MUSIC_SNIPPET_S;
    return Math.min(MUSIC_SNIPPET_S, Math.max(0, trackDur - start));
  };

  const snippetLenNow = () => snippetLenOf(playerDurationRef.current > 0 ? playerDurationRef.current : musicDurationRef.current);

  const applyVolume = (curElapsed: number, len: number, force = false) => {
    const c = ctlRef.current;
    if (!c || !infoRef.current?.ready) return;
    const base = volumeRef.current;
    const gain = fadeGain(curElapsed, len);
    // Com som ligado, nunca manda 0 na entrada/saída (0 deixa o player do YouTube mudo no próximo vídeo).
    const v = base > 0 ? Math.max(1, Math.round(base * gain)) : 0;
    if (!force && v === sentVolumeRef.current) return;
    sentVolumeRef.current = v;
    c.volume(v);
  };

  const stopRef = useRef<() => void>(() => {});
  stopRef.current = () => {
    wantPlayingRef.current = false;
    ctlRef.current?.pause();
    setStatus((s) => (s === 'playing' || s === 'loading' ? (elapsedRef.current > 0 ? 'paused' : 'idle') : s));
  };
  const stop = useMemo(() => () => stopRef.current(), []);

  const finishSnippet = () => {
    wantPlayingRef.current = false;
    ctlRef.current?.pause();
    releasePlayback(stop);
    const len = snippetLenNow();
    elapsedRef.current = len;
    setElapsed(len);
    setStatus('ended');
  };

  // Reivindica a reprodução única no autoplay e libera ao desmontar.
  useEffect(() => {
    if (initialAutoplay) {
      wantPlayingRef.current = true;
      claimPlayback(stop);
    }
    return () => {
      wantPlayingRef.current = false;
      releasePlayback(stop);
    };
  }, [initialAutoplay, stop]);

  const src = useMemo(() => embedUrl(music.videoId, { start, controls: false }), [music.videoId, start]);

  // Liga o iframe do YouTube quando montado.
  useEffect(() => {
    if (!mounted) return;
    const iframe = iframeRef.current;
    if (!iframe) return;
    let readyOnce = false;
    let failed = false;
    sentVolumeRef.current = -1;
    readyAtRef.current = 0;

    const c = connectPlayer(iframe, (next) => {
      infoRef.current = next;
      if (failed) return;

      if (next.error !== null) {
        failed = true;
        wantPlayingRef.current = false;
        releasePlayback(stop);
        setErrorMsg(next.error === 101 || next.error === 150 ? 'Essa música não toca fora do YouTube' : 'Não deu para tocar essa música');
        setStatus('error');
        setMounted(false);
        return;
      }

      if (next.duration > 0 && next.duration !== playerDurationRef.current) {
        playerDurationRef.current = next.duration;
        setPlayerDuration(next.duration);
      }

      if (next.ready && !readyOnce) {
        readyOnce = true;
        readyAtRef.current = performance.now();
        if (!wantPlayingRef.current) {
          c.pause();
          return;
        }
        const initialVol = volumeRef.current > 0 ? 1 : 0;
        sentVolumeRef.current = initialVol;
        c.volume(initialVol);
        if (start > 0 && next.time > 0 && next.time < start - 1.5) {
          seekingStartUntilRef.current = performance.now() + 2500;
          c.seek(start);
        }
        if (next.state !== YT.PLAYING && next.state !== YT.BUFFERING) c.play();
      }

      if (next.state === YT.PLAYING) {
        if (!wantPlayingRef.current) {
          c.pause();
          return;
        }
        const now = performance.now();
        const len = snippetLenNow();
        if (seekingStartUntilRef.current > 0) {
          const maxStart = start + Math.min(3, Math.max(0.5, len * 0.5));
          if (next.time >= start - 1.5 && next.time <= maxStart) {
            seekingStartUntilRef.current = 0;
            anchorRef.current = { time: next.time, at: now };
            setStatus('playing');
          } else if (now >= seekingStartUntilRef.current) {
            seekingStartUntilRef.current = 0;
            anchorRef.current = { time: next.time, at: now };
            setStatus('playing');
          }
          return;
        }
        anchorRef.current = { time: next.time, at: now };
        setStatus('playing');
      } else if (next.state === YT.ENDED) {
        if (wantPlayingRef.current && (seekingStartUntilRef.current === 0 || snippetLenNow() <= 0)) finishSnippet();
      }
    });

    ctlRef.current = c;
    return () => {
      c.pause();
      c.dispose();
      ctlRef.current = null;
      infoRef.current = null;
    };
  }, [mounted, src, start, stop]);

  // Atualiza barra de progresso, volume da entrada/saída e parada no fim do trecho.
  useEffect(() => {
    if (!mounted || (status !== 'playing' && status !== 'loading')) return;
    const timer = window.setInterval(() => {
      const c = ctlRef.current;
      const info = infoRef.current;
      if (!c || !info?.ready || !wantPlayingRef.current) return;

      const now = performance.now();
      if (info.state !== YT.PLAYING) {
        // Se o navegador travou o autoplay sem clique, não fica girando para sempre.
        if (status === 'loading' && readyAtRef.current > 0 && info.state !== YT.BUFFERING && now - readyAtRef.current > 3000) {
          wantPlayingRef.current = false;
          releasePlayback(stop);
          setStatus(elapsedRef.current > 0 ? 'paused' : 'idle');
        }
        return;
      }

      const len = snippetLenNow();
      if (seekingStartUntilRef.current > 0) {
        if (now < seekingStartUntilRef.current) {
          applyVolume(0, len);
          return;
        }
        seekingStartUntilRef.current = 0;
      }

      const drift = Math.min(0.6, Math.max(0, (now - anchorRef.current.at) / 1000));
      const curElapsed = Math.max(0, anchorRef.current.time + drift - start);
      if (len > 0 && curElapsed >= len) {
        finishSnippet();
        return;
      }
      const clamped = len > 0 ? Math.min(curElapsed, len) : curElapsed;
      elapsedRef.current = clamped;
      setElapsed(clamped);
      applyVolume(clamped, len);
    }, 100);
    return () => window.clearInterval(timer);
  }, [mounted, status, start, stop]);

  // Mudança imediata de volume ou mudo.
  useEffect(() => {
    applyVolume(elapsedRef.current, snippetLenNow(), true);
  }, [volume]);

  function handleTogglePlay() {
    if (status === 'error') return;

    if (status === 'playing' || status === 'loading') {
      wantPlayingRef.current = false;
      releasePlayback(stop);
      ctlRef.current?.pause();
      setStatus(elapsedRef.current > 0 ? 'paused' : 'idle');
      return;
    }

    claimPlayback(stop);
    wantPlayingRef.current = true;
    readyAtRef.current = performance.now();

    if (status === 'ended') {
      elapsedRef.current = 0;
      setElapsed(0);
      seekingStartUntilRef.current = performance.now() + 2500;
      anchorRef.current = { time: start, at: performance.now() };
      sentVolumeRef.current = -1;
      if (ctlRef.current && infoRef.current?.ready) {
        applyVolume(0, snippetLenNow(), true);
        ctlRef.current.seek(start);
        ctlRef.current.play();
      } else {
        setMounted(true);
      }
      setStatus('loading');
      return;
    }

    if (!mounted) {
      setMounted(true);
      setStatus('loading');
      return;
    }

    if (ctlRef.current && infoRef.current?.ready) {
      anchorRef.current = { time: start + elapsedRef.current, at: performance.now() };
      applyVolume(elapsedRef.current, snippetLenNow(), true);
      ctlRef.current.play();
    }
    setStatus('loading');
  }

  const thumbUrl = youtubeThumb(music.videoId);
  const thumbOk = failedThumb !== thumbUrl;
  const snippetLen = snippetLenOf(playerDuration > 0 ? playerDuration : music.duration);
  const progressPct = status === 'ended' ? 100 : snippetLen > 0 ? Math.min(100, Math.max(0, (elapsed / snippetLen) * 100)) : 0;
  const muted = volume === 0;
  const sourceName = music.source === 'spotify' ? 'Spotify' : 'YouTube';

  const playLabel =
    status === 'playing'
      ? 'Pausar'
      : status === 'loading'
        ? 'Carregando…'
        : status === 'ended'
          ? 'Tocar de novo'
          : 'Tocar';

  const playAriaLabel =
    status === 'playing'
      ? `Pausar ${music.title}`
      : status === 'loading'
        ? `Carregando ${music.title}, clique para parar`
        : status === 'ended'
          ? `Tocar ${music.title} de novo`
          : `Tocar ${music.title}`;

  const autoTitle = autoPref
    ? 'Tocar sozinho ao abrir perfis: ligado (clique para desligar)'
    : 'Tocar sozinho ao abrir perfis: desligado (clique para ligar)';

  return (
    <section className="pf-music" aria-label={`Música do perfil: ${music.title}`}>
      <div className="pf-music-head">
        <span className="pf-music-thumb" aria-hidden>
          {thumbOk ? (
            <img src={thumbUrl} alt="" loading="lazy" draggable={false} onError={() => setFailedThumb(thumbUrl)} />
          ) : (
            <Music size={18} />
          )}
        </span>
        <div className="pf-music-info">
          <strong className="pf-music-title truncate" title={music.title}>
            {music.title}
          </strong>
          <span className="pf-music-sub">
            <SourceIcon source={music.source} />
            <span className="truncate" title={music.artist ?? sourceName}>
              {music.artist || sourceName}
            </span>
          </span>
        </div>
        {status === 'playing' && (
          <span className="pf-music-eq" aria-hidden>
            <i />
            <i />
            <i />
          </span>
        )}
      </div>

      <div
        className="pf-music-progress"
        role="progressbar"
        aria-label="Progresso do trecho"
        aria-valuemin={0}
        aria-valuemax={Math.round(snippetLen)}
        aria-valuenow={Math.round(status === 'ended' ? snippetLen : elapsed)}
      >
        <span className={cls(progressPct === 0 && 'reset')} style={{ width: `${progressPct.toFixed(1)}%` }} />
      </div>

      <div className="pf-music-controls">
        <button
          type="button"
          className="pf-music-play"
          onClick={handleTogglePlay}
          disabled={status === 'error'}
          aria-label={playAriaLabel}
          title={playLabel}
        >
          {status === 'playing' ? (
            <Pause size={13} aria-hidden />
          ) : status === 'loading' ? (
            <LoaderCircle size={13} className="spin" aria-hidden />
          ) : status === 'ended' ? (
            <RotateCcw size={13} aria-hidden />
          ) : (
            <Play size={13} aria-hidden />
          )}
          <span>{playLabel}</span>
        </button>

        <div className="pf-music-right">
          <div className="pf-music-vol">
            <button
              type="button"
              className="pf-music-icon-btn"
              onClick={toggleProfileMusicMute}
              aria-label={muted ? 'Ativar som da música' : 'Silenciar música'}
              title={muted ? 'Ativar som' : 'Silenciar'}
            >
              {muted ? <VolumeX size={14} aria-hidden /> : <Volume2 size={14} aria-hidden />}
            </button>
            <input
              type="range"
              className="pf-music-range"
              min={0}
              max={100}
              step={1}
              value={volume}
              aria-label="Volume da música do perfil"
              title={`Volume: ${volume}%`}
              onChange={(e) => setProfileMusicVolume(Number(e.target.value))}
            />
          </div>

          <button
            type="button"
            className={cls('pf-music-auto', autoPref && 'on')}
            aria-pressed={autoPref}
            aria-label={autoTitle}
            title={autoTitle}
            onClick={() => setProfileMusicAutoplay(!autoPref)}
          >
            <span className="pf-music-auto-dot" aria-hidden />
            Auto
          </button>
        </div>
      </div>

      {errorMsg && (
        <p className="pf-music-error" role="alert">
          <AlertCircle size={13} aria-hidden />
          <span>{errorMsg}</span>
        </p>
      )}

      {mounted && (
        <iframe
          ref={iframeRef}
          className="pf-music-iframe"
          src={src}
          title={music.title}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          aria-hidden="true"
          tabIndex={-1}
        />
      )}
    </section>
  );
}
