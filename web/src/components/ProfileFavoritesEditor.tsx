/**
 * Seções "Jogo favorito" e "Música do perfil" (Turbo) do editor "Meu perfil".
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Check,
  Gamepad2,
  LoaderCircle,
  Lock,
  Music,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash,
  X,
  Zap,
} from 'lucide-react';
import {
  loadFavoriteGameOptions,
  removeFavoriteGame,
  removeProfileMusic,
  saveFavoriteGame,
  saveProfileMusic,
  updateProfileMusic,
} from '../actions';
import { toast } from '../state';
import { steamCapsule } from '../steam';
import { canUseItem, type TurboStatus } from '../turbo';
import type { FavoriteGameOptions, ProfileMusic, UserProfile } from '../types';
import { cls, errorMessage } from '../util';
import { connectPlayer, embedUrl, useYoutubeVolume, youtubeThumb, YT, type PlayerControl } from '../voice/youtube';
import { formatLong } from './GameActivity';
import { claimPlayback, FavoriteGameCard, MUSIC_SNIPPET_S, releasePlayback } from './ProfileFavorites';
import './ProfileFavoritesEditor.css';

/** Limite de jogos da Steam exibidos de uma vez na lista de escolha. */
const MAX_STEAM_SHOWN = 60;
/** Duração assumida (s) para o controle deslizante até o player descobrir a duração real. */
const FALLBACK_DURATION_S = 600;
/** Espera (ms) depois de soltar o controle deslizante antes de salvar no servidor. */
const START_SAVE_DELAY_MS = 600;

/** Normaliza texto para busca sem diferenciar maiúsculas nem acentos. */
const normalizeText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Segundos em "m:ss" (ou "h:mm:ss" se passar de 1 hora). */
function formatSec(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Miniatura de um jogo detectado pelo app desktop. */
function AppGameThumb({ icon, color }: { icon: string | null; color: string | null }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [icon]);
  return (
    <span className="pfe-thumb from-app" style={{ '--game-color': color ?? 'var(--accent)' } as CSSProperties} aria-hidden>
      {icon && !broken ? (
        <img src={icon} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <Gamepad2 size={16} />
      )}
    </span>
  );
}

/** Miniatura da capa de um jogo da Steam (fallback para ícone se falhar). */
function SteamGameThumb({ appid }: { appid: number }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="pfe-thumb steam" aria-hidden>
      {!broken ? (
        <img src={steamCapsule(appid)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <Gamepad2 size={16} />
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Jogo favorito
// ---------------------------------------------------------------------------

export function FavoriteGameSection({
  profile,
  onChange,
}: {
  profile: UserProfile;
  onChange: (patch: Partial<UserProfile>) => void;
}) {
  const pickerId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<FavoriteGameOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const busy = savingKey !== null || removing;
  const current = profile.favoriteGame ?? null;

  const fetchOptions = () => {
    setLoading(true);
    setLoadFailed(false);
    void loadFavoriteGameOptions()
      .then((res) => {
        if (mountedRef.current) setOptions(res);
      })
      .catch((err) => {
        if (!mountedRef.current) return;
        setLoadFailed(true);
        toast(errorMessage(err));
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });
  };

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && options === null && !loading) fetchOptions();
  }

  // Ao abrir com opções já disponíveis, leva o foco para a busca.
  useEffect(() => {
    if (open && options && (options.recent.length > 0 || options.steam.length > 0)) {
      searchRef.current?.focus();
    }
  }, [open, options]);

  const { recentList, steamShown, steamMatches, hasAny } = useMemo(() => {
    if (!options) return { recentList: [], steamShown: [], steamMatches: 0, hasAny: false };
    const q = normalizeText(query.trim());
    const recentList = q ? options.recent.filter((g) => normalizeText(g.name).includes(q)) : options.recent;
    const steamAll = q ? options.steam.filter((g) => normalizeText(g.name).includes(q)) : options.steam;
    return {
      recentList,
      steamShown: steamAll.slice(0, MAX_STEAM_SHOWN),
      steamMatches: steamAll.length,
      hasAny: options.recent.length > 0 || options.steam.length > 0,
    };
  }, [options, query]);

  async function pickGame(choice: { source: 'steam'; appid: number } | { source: 'app'; exe: string }, key: string) {
    if (busy) return;
    setSavingKey(key);
    try {
      const favoriteGame = await saveFavoriteGame(choice);
      if (!mountedRef.current) return;
      onChange({ favoriteGame });
      setOpen(false);
      setQuery('');
    } catch (err) {
      if (mountedRef.current) toast(errorMessage(err));
    } finally {
      if (mountedRef.current) setSavingKey(null);
    }
  }

  async function handleRemove() {
    if (busy) return;
    setRemoving(true);
    try {
      await removeFavoriteGame();
      if (!mountedRef.current) return;
      onChange({ favoriteGame: null });
    } catch (err) {
      if (mountedRef.current) toast(errorMessage(err));
    } finally {
      if (mountedRef.current) setRemoving(false);
    }
  }

  return (
    <section className="pe-section">
      <h3>Jogo favorito</h3>
      <p className="pe-hint">Escolha um jogo para destacar no seu cartão de perfil.</p>

      {current ? (
        <div className="pfe-fav-current">
          <div className="pfe-fav-card-wrap">
            <FavoriteGameCard game={current} />
          </div>
          <div className="pfe-actions">
            <button
              type="button"
              className="btn ghost sm"
              disabled={busy}
              aria-expanded={open}
              aria-controls={pickerId}
              onClick={toggleOpen}
            >
              <RefreshCw size={14} aria-hidden /> Trocar
            </button>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void handleRemove()}>
              {removing ? <LoaderCircle size={14} className="spin" aria-hidden /> : <Trash size={14} aria-hidden />} Tirar
            </button>
          </div>
        </div>
      ) : (
        <div className="pfe-actions">
          <button
            type="button"
            className="btn ghost sm"
            disabled={busy}
            aria-expanded={open}
            aria-controls={pickerId}
            onClick={toggleOpen}
          >
            <Gamepad2 size={15} aria-hidden /> Escolher jogo
          </button>
        </div>
      )}

      {open && (
        <div id={pickerId} className="pfe-picker" role="region" aria-label="Escolher jogo favorito">
          <div className="pfe-picker-head">
            <label className="pfe-search">
              <Search size={15} className="dim" aria-hidden />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar jogo"
                aria-label="Buscar jogo"
                disabled={loading || !hasAny}
              />
              {query && (
                <button
                  type="button"
                  className="icon-btn xs"
                  onClick={() => setQuery('')}
                  aria-label="Limpar busca"
                  title="Limpar busca"
                >
                  <X size={13} aria-hidden />
                </button>
              )}
            </label>
            <button
              type="button"
              className="icon-btn xs"
              onClick={() => setOpen(false)}
              aria-label="Fechar lista de jogos"
              title="Fechar"
            >
              <X size={15} aria-hidden />
            </button>
          </div>

          {loading ? (
            <div className="pfe-state" role="status">
              <LoaderCircle size={15} className="spin" aria-hidden /> Carregando seus jogos…
            </div>
          ) : loadFailed && !options ? (
            <div className="pfe-state" role="alert">
              <span>Não foi possível carregar os jogos.</span>
              <button type="button" className="btn ghost sm" onClick={fetchOptions}>
                Tentar de novo
              </button>
            </div>
          ) : options && !hasAny ? (
            <div className="pfe-empty-box">
              <p className="dim small">
                Os jogos aparecem aqui quando você joga com o app do Windows aberto ou conecta a Steam.
              </p>
              {!options.steamLinked && (
                <p className="pfe-steam-hint small">Dá para conectar a Steam em Configurações &gt; Conexões.</p>
              )}
            </div>
          ) : options ? (
            <>
              <div className="pfe-list">
                {recentList.length === 0 && steamShown.length === 0 ? (
                  <p className="pfe-empty dim small">Nenhum jogo encontrado para “{query.trim()}”.</p>
                ) : (
                  <>
                    {recentList.length > 0 && (
                      <div className="pfe-group">
                        <div className="pfe-group-title">Jogando recentemente</div>
                        <ul className="pfe-items">
                          {recentList.map((g) => {
                            const key = `app:${g.exe}`;
                            const active = current?.source === 'app' && current.id === g.exe;
                            return (
                              <li key={g.exe}>
                                <button
                                  type="button"
                                  className={cls('pfe-item', active && 'active')}
                                  disabled={busy}
                                  onClick={() => void pickGame({ source: 'app', exe: g.exe }, key)}
                                >
                                  <AppGameThumb icon={g.icon} color={g.color} />
                                  <span className="pfe-item-main">
                                    <span className="pfe-item-name truncate" title={g.name}>
                                      {g.name}
                                    </span>
                                    {(g.playingNow || g.totalMs >= 60_000) && (
                                      <span className="pfe-item-meta">
                                        {g.playingNow && <span className="pfe-live">Jogando agora</span>}
                                        {g.totalMs >= 60_000 && <span className="pfe-time">{formatLong(g.totalMs)}</span>}
                                      </span>
                                    )}
                                  </span>
                                  {savingKey === key ? (
                                    <LoaderCircle size={15} className="spin pfe-tail" aria-hidden />
                                  ) : active ? (
                                    <Check size={15} className="pfe-check pfe-tail" aria-hidden />
                                  ) : null}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {steamShown.length > 0 && (
                      <div className="pfe-group">
                        <div className="pfe-group-title">Steam</div>
                        <ul className="pfe-items">
                          {steamShown.map((g) => {
                            const key = `steam:${g.appid}`;
                            const active = current?.source === 'steam' && current.id === String(g.appid);
                            return (
                              <li key={g.appid}>
                                <button
                                  type="button"
                                  className={cls('pfe-item', active && 'active')}
                                  disabled={busy}
                                  onClick={() => void pickGame({ source: 'steam', appid: g.appid }, key)}
                                >
                                  <SteamGameThumb appid={g.appid} />
                                  <span className="pfe-item-main">
                                    <span className="pfe-item-name truncate" title={g.name}>
                                      {g.name}
                                    </span>
                                    {g.playtimeMin > 0 && (
                                      <span className="pfe-item-meta">
                                        <span className="pfe-time">{formatLong(g.playtimeMin * 60_000)}</span>
                                      </span>
                                    )}
                                  </span>
                                  {savingKey === key ? (
                                    <LoaderCircle size={15} className="spin pfe-tail" aria-hidden />
                                  ) : active ? (
                                    <Check size={15} className="pfe-check pfe-tail" aria-hidden />
                                  ) : null}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                        {steamMatches > MAX_STEAM_SHOWN && (
                          <p className="pfe-more dim small">
                            Mostrando {MAX_STEAM_SHOWN} de {steamMatches} jogos da Steam. Use a busca para encontrar outros.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {!options.steamLinked && (
                <p className="pfe-steam-foot small">Dá para conectar a Steam em Configurações &gt; Conexões.</p>
              )}
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Música do perfil (Turbo)
// ---------------------------------------------------------------------------

/**
 * Link do YouTube não traz a duração: um player mudo, fora da vista, abre a música só para o YouTube
 * contar quanto ela dura, e avisa uma vez. Assim o trecho nunca fica depois do fim, mesmo sem a prévia.
 */
function DurationProbe({ videoId, onDuration }: { videoId: string; onDuration: (seconds: number) => void }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const onDurationRef = useRef(onDuration);
  onDurationRef.current = onDuration;
  const src = useMemo(() => `${embedUrl(videoId, { start: 0, controls: false })}&mute=1`, [videoId]);
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    let done = false;
    const c = connectPlayer(iframe, (info) => {
      if (done) return;
      if (info.ready) c.volume(0);
      if (info.error !== null) done = true;
      else if (info.duration > 0 && Number.isFinite(info.duration)) {
        done = true;
        c.pause();
        onDurationRef.current(Math.round(info.duration));
      }
    });
    return () => {
      c.pause();
      c.dispose();
    };
  }, [src]);
  return (
    <iframe
      ref={iframeRef}
      className="pfe-yt-hidden"
      src={src}
      title="Duração da música"
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      tabIndex={-1}
      aria-hidden="true"
    />
  );
}

export function ProfileMusicSection({
  profile,
  turbo,
  onChange,
}: {
  profile: UserProfile;
  turbo: TurboStatus | null;
  onChange: (patch: Partial<UserProfile>) => void;
}) {
  const sliderId = useId();
  const hasTurbo = canUseItem({ tier: 'turbo' }, turbo);
  const music = profile.music ?? null;

  const [url, setUrl] = useState('');
  const [searching, setSearching] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [savingStart, setSavingStart] = useState(false);
  const [start, setStart] = useState<number>(music?.start ?? 0);
  const [thumbBroken, setThumbBroken] = useState(false);
  const [preview, setPreview] = useState<{ videoId: string; src: string } | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewElapsed, setPreviewElapsed] = useState(0);

  const mountedRef = useRef(true);
  const musicRef = useRef<ProfileMusic | null>(music);
  musicRef.current = music;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const startRef = useRef(start);
  startRef.current = start;
  const previewRef = useRef(preview);
  previewRef.current = preview;

  const draggingRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const pendingStartRef = useRef<number | null>(null);
  const savedStartRef = useRef<number>(music?.start ?? 0);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ctlRef = useRef<PlayerControl | null>(null);
  const playStartRef = useRef(0);
  const seekGraceUntilRef = useRef(0);
  const reportedDurationRef = useRef<string | null>(null);

  const effectiveDuration = music?.duration ?? FALLBACK_DURATION_S;
  const maxStart = Math.max(0, Math.floor(effectiveDuration) - MUSIC_SNIPPET_S);
  const clampedStart = Math.min(Math.max(0, start), maxStart);
  const snippetEnd = music?.duration ? Math.min(Math.floor(music.duration), clampedStart + MUSIC_SNIPPET_S) : clampedStart + MUSIC_SNIPPET_S;
  const snippetLen = Math.max(1, snippetEnd - clampedStart);

  /** Cancela qualquer salvamento adiado do segundo de início. */
  const cancelStartSave = () => {
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = undefined;
    pendingStartRef.current = null;
  };

  /** Envia o novo segundo de início ao servidor. */
  const flushStart = (value: number) => {
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = undefined;
    pendingStartRef.current = null;
    const cur = musicRef.current;
    if (!cur || value === savedStartRef.current) return;
    const videoId = cur.videoId;
    if (mountedRef.current) setSavingStart(true);
    void updateProfileMusic({ start: value })
      .then((updated) => {
        if (!mountedRef.current || musicRef.current?.videoId !== videoId) return;
        savedStartRef.current = updated.start;
        onChangeRef.current({ music: updated });
      })
      .catch((err) => {
        if (mountedRef.current) toast(errorMessage(err));
      })
      .finally(() => {
        if (mountedRef.current) setSavingStart(false);
      });
  };

  /** Agenda o salvamento do início do trecho para ~600 ms depois da última mudança. */
  const scheduleStartSave = (value: number) => {
    window.clearTimeout(saveTimerRef.current);
    if (value === savedStartRef.current) {
      pendingStartRef.current = null;
      return;
    }
    pendingStartRef.current = value;
    saveTimerRef.current = window.setTimeout(() => flushStart(value), START_SAVE_DELAY_MS);
  };

  // Limpeza ao desmontar (se havia um início pendente, salva antes de sair).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dragCleanupRef.current?.();
      if (pendingStartRef.current !== null) flushStart(pendingStartRef.current);
      else window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Quando a música muda de vídeo, reinicia o estado do trecho e para a prévia anterior.
  const videoId = music?.videoId ?? null;
  useEffect(() => {
    cancelStartSave();
    setThumbBroken(false);
    setPreview(null);
    const nextStart = musicRef.current?.start ?? 0;
    savedStartRef.current = nextStart;
    setStart(nextStart);
    if (!videoId) reportedDurationRef.current = null;
  }, [videoId]);

  // Acompanha mudanças externas de `music.start` e `music.duration` sem atropelar o arraste.
  useEffect(() => {
    if (!music) return;
    savedStartRef.current = music.start;
    if (!draggingRef.current && pendingStartRef.current === null) {
      const cap = Math.max(0, Math.floor(music.duration ?? FALLBACK_DURATION_S) - MUSIC_SNIPPET_S);
      setStart(Math.min(music.start, cap));
    }
  }, [music?.start, music?.duration]);

  // Perdeu o Turbo com a prévia tocando: para na hora.
  useEffect(() => {
    if (!hasTurbo && preview) setPreview(null);
  }, [hasTurbo, preview]);

  // Conecta ao iframe oculto do YouTube para tocar o trecho de MUSIC_SNIPPET_S segundos.
  useEffect(() => {
    if (!preview) {
      ctlRef.current = null;
      setPreviewReady(false);
      setPreviewElapsed(0);
      return;
    }
    const iframe = iframeRef.current;
    if (!iframe) return;
    let readyOnce = false;
    let errored = false;
    let stopped = false;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      ctlRef.current?.pause();
      if (mountedRef.current) setPreview(null);
    };
    // Uma música de perfil por vez: a prévia para a do cartão, e a do cartão para a prévia.
    claimPlayback(stop);

    const c = connectPlayer(iframe, (info) => {
      if (stopped) return;

      // Duração descoberta pelo player: avisa o servidor uma única vez quando estava null.
      const cur = musicRef.current;
      if (
        cur &&
        cur.videoId === preview.videoId &&
        cur.duration === null &&
        info.duration > 0 &&
        Number.isFinite(info.duration) &&
        reportedDurationRef.current !== cur.videoId
      ) {
        reportedDurationRef.current = cur.videoId;
        const duration = Math.round(info.duration);
        void updateProfileMusic({ duration })
          .then((updated) => {
            if (!mountedRef.current || musicRef.current?.videoId !== updated.videoId) return;
            onChangeRef.current({ music: updated });
          })
          .catch(() => {
            /* erro em segundo plano não interrompe a prévia */
          });
      }

      if (info.error !== null && !errored) {
        errored = true;
        toast('Não foi possível tocar esta música aqui. Tente outro link.');
        stop();
        return;
      }

      if (info.ready && !readyOnce) {
        readyOnce = true;
        if (mountedRef.current) setPreviewReady(true);
        const prefVol = useYoutubeVolume.getState().volume;
        c.volume(prefVol > 0 ? prefVol : 70);
        if (Math.abs(info.time - playStartRef.current) > 2) {
          seekGraceUntilRef.current = Date.now() + 1000;
          c.seek(playStartRef.current);
        }
        c.play();
      }

      if (info.state === YT.ENDED) {
        stop();
        return;
      }

      if (readyOnce && Date.now() >= seekGraceUntilRef.current && (info.state === YT.PLAYING || info.time > 0)) {
        const elapsed = Math.max(0, info.time - playStartRef.current);
        if (mountedRef.current) setPreviewElapsed(Math.min(MUSIC_SNIPPET_S, elapsed));
        if (info.state === YT.PLAYING && info.time >= playStartRef.current + MUSIC_SNIPPET_S) {
          stop();
        }
      }
    });

    ctlRef.current = c;
    return () => {
      stopped = true;
      releasePlayback(stop);
      c.dispose();
      ctlRef.current = null;
    };
  }, [preview]);

  function seekPreview(next: number) {
    playStartRef.current = next;
    seekGraceUntilRef.current = Date.now() + 1000;
    setPreviewElapsed(0);
    ctlRef.current?.seek(next);
    ctlRef.current?.play();
  }

  function handleSliderPointerDown() {
    if (!hasTurbo || searching || removing) return;
    draggingRef.current = true;
    window.clearTimeout(saveTimerRef.current);
    dragCleanupRef.current?.();
    const finish = () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      dragCleanupRef.current = null;
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const next = Math.min(Math.max(0, startRef.current), maxStart);
      scheduleStartSave(next);
      if (previewRef.current) seekPreview(next);
    };
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    dragCleanupRef.current = () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      dragCleanupRef.current = null;
    };
  }

  function handleSliderChange(next: number) {
    setStart(next);
    startRef.current = next;
    if (!draggingRef.current) {
      scheduleStartSave(next);
      if (previewRef.current) seekPreview(next);
    }
  }

  async function handleSaveLink(e: FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    if (!hasTurbo || !trimmed || searching || removing) return;
    cancelStartSave();
    setPreview(null);
    setSearching(true);
    try {
      const saved = await saveProfileMusic(trimmed);
      if (!mountedRef.current) return;
      reportedDurationRef.current = null;
      savedStartRef.current = saved.start;
      setStart(saved.start);
      setUrl('');
      onChange({ music: saved, musicHidden: false });
    } catch (err) {
      if (mountedRef.current) toast(errorMessage(err));
    } finally {
      if (mountedRef.current) setSearching(false);
    }
  }

  async function handleRemoveMusic() {
    if (searching || removing) return;
    cancelStartSave();
    setPreview(null);
    setRemoving(true);
    try {
      await removeProfileMusic();
      if (!mountedRef.current) return;
      reportedDurationRef.current = null;
      savedStartRef.current = 0;
      setStart(0);
      onChange({ music: null, musicHidden: false });
    } catch (err) {
      if (mountedRef.current) toast(errorMessage(err));
    } finally {
      if (mountedRef.current) setRemoving(false);
    }
  }

  function togglePreview() {
    if (!music || !hasTurbo) return;
    if (preview) {
      setPreview(null);
      return;
    }
    playStartRef.current = clampedStart;
    seekGraceUntilRef.current = Date.now() + 1000;
    setPreviewReady(false);
    setPreviewElapsed(0);
    setPreview({
      videoId: music.videoId,
      src: embedUrl(music.videoId, { start: clampedStart, controls: false }),
    });
  }

  const busy = searching || removing;

  return (
    <section className="pe-section">
      <h3 className="pfe-section-title">
        <span>Música do perfil</span>
        <span className={cls('pfe-turbo-badge', !hasTurbo && 'locked')} title={hasTurbo ? 'Turbo' : 'Exclusivo do Turbo'}>
          {hasTurbo ? <Zap size={11} aria-hidden /> : <Lock size={11} aria-hidden />}
          Turbo
        </span>
      </h3>
      <p className="pe-hint">
        Cole um link do YouTube, YouTube Music ou Spotify. Um trecho de {MUSIC_SNIPPET_S} s toca quando alguém abre seu perfil.
      </p>

      {!hasTurbo && (
        <small className="field-note pe-locked-note pfe-note-gap">
          <Lock size={12} aria-hidden /> A música do perfil é exclusiva do Turbo. Veja em Configurações &gt; Turbo.
        </small>
      )}

      {profile.musicHidden && (
        <div className="pfe-hidden-music">
          <small className="field-note pe-locked-note">
            <Lock size={12} aria-hidden /> Sua música está guardada e volta a tocar quando o Turbo voltar
          </small>
          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void handleRemoveMusic()}>
            {removing ? <LoaderCircle size={14} className="spin" aria-hidden /> : <Trash size={14} aria-hidden />} Tirar
          </button>
        </div>
      )}

      <form className="pe-row pfe-music-form" onSubmit={(e) => void handleSaveLink(e)}>
        <input
          type="text"
          inputMode="url"
          spellCheck={false}
          autoComplete="off"
          className="pe-input"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Link do YouTube, YouTube Music ou Spotify"
          aria-label="Link da música do perfil"
          disabled={!hasTurbo || busy}
        />
        <button type="submit" className="btn primary sm" disabled={!hasTurbo || busy || !url.trim()}>
          {searching ? <LoaderCircle size={14} className="spin" aria-hidden /> : null}
          Salvar
        </button>
      </form>

      {searching && (
        <div className="pfe-music-searching" role="status" aria-live="polite">
          <LoaderCircle size={14} className="spin" aria-hidden /> Procurando a música…
        </div>
      )}

      {music && (
        <div className="pfe-music-card">
          <div className="pfe-music-head">
            <span className="pfe-music-thumb" aria-hidden>
              {!thumbBroken ? (
                <img
                  src={youtubeThumb(music.videoId)}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  onError={() => setThumbBroken(true)}
                />
              ) : (
                <Music size={18} />
              )}
            </span>
            <div className="pfe-music-info">
              <strong className="truncate" title={music.title}>
                {music.title}
              </strong>
              {music.artist && (
                <span className="dim small truncate" title={music.artist}>
                  {music.artist}
                </span>
              )}
            </div>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void handleRemoveMusic()}>
              {removing ? <LoaderCircle size={14} className="spin" aria-hidden /> : <Trash size={14} aria-hidden />} Tirar
            </button>
          </div>

          <div className="pfe-snippet">
            <div className="pfe-snippet-head">
              <label htmlFor={sliderId} className="pfe-snippet-label">
                O trecho começa em <strong>{formatSec(clampedStart)}</strong>
              </label>
              <span className="pfe-snippet-meta dim small" aria-live="polite">
                {savingStart ? (
                  <>
                    <LoaderCircle size={12} className="spin" aria-hidden /> Salvando…
                  </>
                ) : (
                  <>
                    {formatSec(clampedStart)} – {formatSec(snippetEnd)}
                  </>
                )}
              </span>
            </div>

            <input
              id={sliderId}
              type="range"
              className="pfe-slider"
              min={0}
              max={maxStart}
              step={1}
              value={clampedStart}
              disabled={!hasTurbo || busy || maxStart === 0}
              aria-label="Início do trecho da música"
              aria-valuetext={formatSec(clampedStart)}
              onPointerDown={handleSliderPointerDown}
              onChange={(e) => handleSliderChange(Number(e.target.value))}
            />

            <div className="pfe-snippet-foot">
              <button
                type="button"
                className={cls('btn sm', preview ? 'primary' : 'ghost')}
                disabled={!hasTurbo || busy}
                onClick={togglePreview}
              >
                {preview ? (
                  previewReady ? (
                    <>
                      <Square size={13} aria-hidden /> Parar
                    </>
                  ) : (
                    <>
                      <LoaderCircle size={14} className="spin" aria-hidden /> Carregando…
                    </>
                  )
                ) : (
                  <>
                    <Play size={14} aria-hidden /> Ouvir o trecho
                  </>
                )}
              </button>

              {preview && (
                <span className="pfe-preview-prog" aria-live="off">
                  <span className="pfe-preview-bar" aria-hidden>
                    <i style={{ width: `${Math.min(100, (previewElapsed / snippetLen) * 100)}%` }} />
                  </span>
                  <span className="dim small mono">
                    {formatSec(Math.min(previewElapsed, snippetLen))} / {formatSec(snippetLen)}
                  </span>
                </span>
              )}
            </div>
          </div>

          {!preview && hasTurbo && music.duration === null && reportedDurationRef.current !== music.videoId && (
            <DurationProbe
              key={music.videoId}
              videoId={music.videoId}
              onDuration={(duration) => {
                const id = music.videoId;
                reportedDurationRef.current = id;
                void updateProfileMusic({ duration })
                  .then((updated) => {
                    if (mountedRef.current && musicRef.current?.videoId === id) onChange({ music: updated });
                  })
                  .catch(() => {
                    /* sem a duração, o controle segue até 10 min */
                  });
              }}
            />
          )}

          {preview && (
            <iframe
              ref={iframeRef}
              key={preview.src}
              className="pfe-yt-hidden"
              src={preview.src}
              title={`Prévia de ${music.title}`}
              allow="autoplay; encrypted-media"
              referrerPolicy="strict-origin-when-cross-origin"
              tabIndex={-1}
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </section>
  );
}
