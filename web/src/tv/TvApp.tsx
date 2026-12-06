/**
 * Modo TV: o Concord aberto no navegador de uma TV.
 *
 * - Sem login: mostra um código e um QR com o link que já traz o código. A pessoa confirma
 *   no app (celular ou computador) e a TV recebe o token de uma sessão do tipo TV.
 * - Conectada: lista as lives que a conta pode assistir (amigos primeiro) e abre uma em tela
 *   cheia. A TV não entra na chamada: quem transmite manda a tela direto para ela, numa
 *   conexão à parte, e vê "fulano está te assistindo pela TV".
 * - Tudo pelo controle remoto: setas, OK e Voltar (mouse e toque também funcionam).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { io, type Socket } from 'socket.io-client';
import qrcode from 'qrcode-generator';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, LoaderCircle, LogOut, Radio, Tv, Volume2, WifiOff } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { Logo } from '../components/Logo';
import { readTvToken, TV_TOKEN_KEY } from './detect';
import './tv.css';

interface TvUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
}

interface TvLive {
  socketId: string;
  user: TvUser;
  name: string;
  serverId: string;
  serverName: string | null;
  serverIconUrl: string | null;
  channelId: string;
  channelName: string | null;
  since: number | null;
  viewers: number;
  friend: boolean;
  self: boolean;
}

interface Pairing {
  code: string;
  secret: string;
  expiresAt: number;
}

interface SignalData {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

// --- API (com o token da TV, separado do token do app) ----------------------------------

class TvHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function tvFetch<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new TvHttpError(0, 'Sem conexão com o servidor.');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new TvHttpError(res.status, data?.error ?? `Erro ${res.status}`);
  return data as T;
}

function writeTvToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TV_TOKEN_KEY, token);
    else localStorage.removeItem(TV_TOKEN_KEY);
  } catch {
    /* sem armazenamento: a TV fica conectada só enquanto a página estiver aberta */
  }
}

// --- Controle remoto ---------------------------------------------------------------------

type Dir = 'left' | 'right' | 'up' | 'down';

const ARROWS: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** Voltar do controle: Esc no teclado, Backspace, e os códigos de Samsung (10009) e LG (461). */
const isBackKey = (e: KeyboardEvent) =>
  e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.keyCode === 10009 || e.keyCode === 461;

/** Leva o foco para o item mais próximo na direção da seta (entre os marcados com data-nav). */
function moveFocus(dir: Dir) {
  const items = [...document.querySelectorAll<HTMLElement>('[data-nav]')].filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !items.includes(cur)) {
    items[0]!.focus();
    return;
  }
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of items) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    const dx = b.left + b.width / 2 - ax;
    const dy = b.top + b.height / 2 - ay;
    const ahead = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
    if (ahead <= 1) continue;
    const side = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = ahead + side * 2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (!best) return;
  best.focus();
  best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
}

// --- Pedaços ---------------------------------------------------------------------------------

/** "ABCDEFGH" → "ABCD-EFGH" */
const formatCode = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

function sinceLabel(since: number | null, now: number): string {
  if (!since) return 'Ao vivo';
  const min = Math.max(0, Math.floor((now - since) / 60_000));
  if (min < 1) return 'Começou agora';
  if (min < 60) return `Ao vivo há ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `Ao vivo há ${h} h${m ? ` ${m} min` : ''}`;
}

const placeOf = (l: TvLive) =>
  l.serverName ? `${l.serverName} · ${l.channelName ?? 'canal de voz'}` : l.channelName ? `Grupo ${l.channelName}` : 'Chamada privada';

/** Relógio que atualiza sozinho (para "ao vivo há…" e a hora no topo). */
function useNow(every: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(t);
  }, [every]);
  return now;
}

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c},${r}h1v1h-1z`;
    return { size: n, path: d };
  }, [text]);
  const quiet = 2;
  const full = size + quiet * 2;
  return (
    <svg viewBox={`${-quiet} ${-quiet} ${full} ${full}`} shapeRendering="crispEdges" role="img" aria-label="QR code para conectar a TV">
      <rect x={-quiet} y={-quiet} width={full} height={full} fill="#fff" />
      <path d={path} fill="#0d0f14" />
    </svg>
  );
}

function Brand({ size }: { size: number }) {
  return (
    <div className="tv-brand">
      <span className="tv-logo">
        <Logo size={size} />
      </span>
      <span>
        Concord <b>TV</b>
      </span>
    </div>
  );
}

// --- Tela: conectar ------------------------------------------------------------------------

function PairingScreen({ onToken }: { onToken: (token: string) => void }) {
  const [pair, setPair] = useState<Pairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(1000);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    let current: Pairing | null = null;
    const later = (fn: () => void, ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fn, ms);
    };

    async function newCode() {
      try {
        current = await tvFetch<Pairing>('/tv/pair', { method: 'POST', body: {} });
        if (!alive) return;
        setPair(current);
        setError(null);
        later(() => void poll(), 2500);
      } catch (err) {
        if (!alive) return;
        const status = err instanceof TvHttpError ? err.status : 0;
        setError(status === 0 ? 'Sem conexão com o servidor. Tentando de novo…' : (err as Error).message);
        later(() => void newCode(), status === 429 ? 60_000 : 5000);
      }
    }

    async function poll() {
      if (!current) return newCode();
      try {
        const res = await tvFetch<{ status: 'pending' | 'approved' | 'expired'; token?: string }>('/tv/pair/poll', {
          method: 'POST',
          body: { secret: current.secret },
        });
        if (!alive) return;
        setError(null);
        if (res.status === 'approved' && res.token) {
          onToken(res.token);
          return;
        }
        if (res.status === 'expired') {
          current = null;
          void newCode();
          return;
        }
        later(() => void poll(), 2500);
      } catch {
        if (!alive) return;
        setError('Sem conexão com o servidor. Tentando de novo…');
        later(() => void poll(), 5000);
      }
    }

    void newCode();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [onToken]);

  const left = pair ? Math.max(0, pair.expiresAt - now) : 0;
  const mm = Math.floor(left / 60_000);
  const ss = String(Math.floor((left % 60_000) / 1000)).padStart(2, '0');

  return (
    <div className="tv-app tv-pair">
      <Brand size={64} />
      <div className="tv-pair-body">
        <div className="tv-pair-text">
          <h1>Assista às lives dos seus amigos na TV</h1>
          <ol className="tv-steps">
            <li>
              <span className="tv-step">1</span>
              <span>Aponte a câmera do celular para o QR code.</span>
            </li>
            <li>
              <span className="tv-step">2</span>
              <span>Confirme no Concord. Pronto: a TV entra na sua conta.</span>
            </li>
          </ol>
          <p className="tv-pair-or">
            Ou, no app, toque na sua foto → <b>Conectar TV</b> e digite o código:
          </p>
          <div className="tv-code" aria-live="polite">
            {pair ? formatCode(pair.code) : '····-····'}
          </div>
          {pair && (
            <div className="tv-expiry">
              <span className="tv-expiry-bar" style={{ '--left': `${(left / (10 * 60_000)) * 100}%` } as CSSProperties} />
              <span>
                O código muda sozinho em {mm}:{ss}
              </span>
            </div>
          )}
          {error && (
            <p className="tv-error" role="alert">
              <WifiOff size={20} aria-hidden /> {error}
            </p>
          )}
        </div>
        <div className="tv-qr">
          {pair ? <QrCode text={`${window.location.origin}/?tv=${pair.code}`} /> : <LoaderCircle size={48} className="spin" />}
        </div>
      </div>
    </div>
  );
}

// --- Tela: lives ------------------------------------------------------------------------------

function LiveCard({ live, now, onOpen }: { live: TvLive; now: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="tv-card"
      data-nav
      data-live={live.socketId}
      onClick={onOpen}
      onMouseEnter={(e) => e.currentTarget.focus()}
      style={{ '--live-color': live.user.avatarColor } as CSSProperties}
    >
      <span className="tv-card-art">
        <Avatar user={live.user} size={120} animate />
        <span className="tv-live-badge">
          <Radio size={16} aria-hidden /> AO VIVO
        </span>
        {live.viewers > 0 && (
          <span className="tv-viewers" aria-label={`${live.viewers} assistindo`}>
            <Eye size={16} aria-hidden /> {live.viewers}
          </span>
        )}
        {live.serverIconUrl && <img className="tv-card-server" src={live.serverIconUrl} alt="" draggable={false} />}
      </span>
      <span className="tv-card-info">
        <strong className="tv-truncate">
          {live.name}
          {live.self && <span className="tv-dim"> (você)</span>}
        </strong>
        <span className="tv-truncate tv-dim">{placeOf(live)}</span>
        <span className="tv-card-meta">
          {live.friend && <span className="tv-tag">Amigo</span>}
          <span className="tv-dim">{sinceLabel(live.since, now)}</span>
        </span>
      </span>
    </button>
  );
}

function HomeScreen({
  me,
  lives,
  online,
  onOpen,
  onSignOut,
}: {
  me: TvUser | null;
  lives: TvLive[] | null;
  online: boolean;
  onOpen: (live: TvLive) => void;
  onSignOut: () => void;
}) {
  const now = useNow(15_000);
  const [confirmOut, setConfirmOut] = useState(false);
  const clock = new Date(now).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="tv-app tv-home">
      <header className="tv-top">
        <Brand size={48} />
        <div className="tv-top-right">
          {!online && (
            <span className="tv-pill warn">
              <WifiOff size={18} aria-hidden /> Reconectando…
            </span>
          )}
          <span className="tv-clock">{clock}</span>
          {me && (
            <span className="tv-me">
              <Avatar user={me} size={40} />
              <span className="tv-truncate">{me.displayName}</span>
            </span>
          )}
          <button
            type="button"
            className={confirmOut ? 'tv-btn danger' : 'tv-btn'}
            data-nav
            onClick={() => (confirmOut ? onSignOut() : setConfirmOut(true))}
            onBlur={() => setConfirmOut(false)}
            onMouseEnter={(e) => e.currentTarget.focus()}
          >
            <LogOut size={20} aria-hidden /> {confirmOut ? 'OK de novo para desconectar' : 'Desconectar TV'}
          </button>
        </div>
      </header>

      <h1 className="tv-title">Ao vivo agora</h1>
      {lives === null ? (
        <div className="tv-empty">
          <LoaderCircle size={48} className="spin" />
        </div>
      ) : lives.length === 0 ? (
        <div className="tv-empty">
          <span className="tv-empty-icon">
            <Tv size={56} aria-hidden />
          </span>
          <h2>Ninguém está transmitindo agora</h2>
          <p className="tv-dim">Quando um amigo abrir uma live num servidor seu, ela aparece aqui sozinha.</p>
        </div>
      ) : (
        <div className="tv-grid">
          {lives.map((l) => (
            <LiveCard key={l.socketId} live={l} now={now} onOpen={() => onOpen(l)} />
          ))}
        </div>
      )}
      <footer className="tv-hint tv-dim">Setas para escolher · OK para assistir · Voltar para sair da live</footer>
    </div>
  );
}

// --- Tela: assistindo -------------------------------------------------------------------------

type WatchStatus = 'connecting' | 'playing' | 'ended' | 'error';

/** O que a TV está recebendo, para saber por que a imagem não aparece. */
interface WatchHealth {
  ice: string;
  codec: string;
  decoder: string;
  bytes: number;
  frames: number;
}

/**
 * Formatos de vídeo que a TV tenta, na ordem, quando a imagem chega e não aparece (decodificador
 * da TV que não aceita o formato escolhido por quem transmite). VP8 é o que mais TV consegue mostrar.
 */
const FALLBACK_CODECS = ['video/VP8', 'video/H264', 'video/VP9'];

const codecLabel = (mime: string) => mime.replace(/^video\//i, '').toUpperCase() || '?';

const browserLabel = () => {
  const ua = navigator.userAgent;
  const chrome = /Chrom(?:e|ium)\/(\d+)/.exec(ua)?.[1];
  const tv = /Tizen [\d.]+|Web0S|webOS[^;)]*|Android TV|GoogleTV|SmartTV/i.exec(ua)?.[0];
  return [tv, chrome ? `Chrome ${chrome}` : null].filter(Boolean).join(' · ') || ua.slice(0, 60);
};

const videoCodecsOfTv = () => RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? [];

/** Formato seguinte para tentar, entre os que a TV diz aceitar e ainda não foram tentados. */
function nextCodec(tried: string[]): string | null {
  const caps = videoCodecsOfTv();
  return FALLBACK_CODECS.find((m) => !tried.includes(m) && caps.some((c) => c.mimeType === m)) ?? null;
}

/**
 * A TV só responde, mas a ordem dos formatos na resposta decide o que quem transmite manda.
 * No H.264, o perfil mais simples (constrained baseline) vai na frente: é o que toda TV decodifica.
 */
function preferCodec(pc: RTCPeerConnection, mime: string | null) {
  if (!mime) return;
  const caps = videoCodecsOfTv();
  const baseline = (c: RTCRtpCodec) => (/profile-level-id=42e0/i.test(c.sdpFmtpLine ?? '') ? 0 : /profile-level-id=42/i.test(c.sdpFmtpLine ?? '') ? 1 : 2);
  const first = caps.filter((c) => c.mimeType === mime).sort((a, b) => baseline(a) - baseline(b));
  if (!first.length) return;
  const ordered = [...first, ...caps.filter((c) => c.mimeType !== mime)];
  for (const t of pc.getTransceivers()) {
    if (t.receiver.track?.kind !== 'video' || typeof t.setCodecPreferences !== 'function') continue;
    try {
      t.setCodecPreferences(ordered);
    } catch (err) {
      console.warn('[tv] formato do vídeo', err);
    }
  }
}

async function readHealth(pc: RTCPeerConnection): Promise<WatchHealth> {
  const health: WatchHealth = { ice: pc.iceConnectionState, codec: '', decoder: '', bytes: 0, frames: 0 };
  const stats = await pc.getStats().catch(() => null);
  if (!stats) return health;
  const codecs = new Map<string, string>();
  let video: { codecId?: string; bytesReceived?: number; framesDecoded?: number; decoderImplementation?: string } | null = null;
  stats.forEach((r: { type: string; kind?: string; mediaType?: string; id: string; mimeType?: string }) => {
    if (r.type === 'codec' && r.mimeType) codecs.set(r.id, r.mimeType);
    if (r.type === 'inbound-rtp' && (r.kind ?? r.mediaType) === 'video') video = r as typeof video;
  });
  const v = video as { codecId?: string; bytesReceived?: number; framesDecoded?: number; decoderImplementation?: string } | null;
  if (v) {
    health.codec = v.codecId ? (codecs.get(v.codecId) ?? '') : '';
    health.decoder = v.decoderImplementation ?? '';
    health.bytes = v.bytesReceived ?? 0;
    health.frames = v.framesDecoded ?? 0;
  }
  return health;
}

const healthLine = (h: WatchHealth | null) =>
  [
    h?.codec ? codecLabel(h.codec) : null,
    h?.decoder && h.decoder !== 'unknown' ? h.decoder : null,
    h ? `${h.frames} quadros` : null,
    h ? `${Math.round(h.bytes / 1024)} KB` : null,
    h ? `rede: ${h.ice}` : null,
    browserLabel(),
  ]
    .filter(Boolean)
    .join(' · ');

function WatchScreen({
  socket,
  live,
  hasOthers,
  onClose,
  onSwitch,
}: {
  socket: Socket;
  live: TvLive;
  hasOthers: boolean;
  onClose: () => void;
  onSwitch: (step: 1 | -1) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<WatchStatus>('connecting');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [overlay, setOverlay] = useState(true);
  const [muted, setMuted] = useState(false);
  // Formato do vídeo que a TV pede (VP8 primeiro: o que mais TV mostra) e os que já falharam.
  const [codec, setCodec] = useState<string | null>(() => nextCodec([]));
  const [tried, setTried] = useState<string[]>([]);
  const [health, setHealth] = useState<WatchHealth | null>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const now = useNow(30_000);

  const play = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      v.muted = false;
      await v.play();
      setMuted(false);
    } catch {
      // Sem um toque recente o navegador só deixa tocar mudo: pede OK para ligar o som.
      try {
        v.muted = true;
        await v.play();
        setMuted(true);
      } catch {
        /* sem vídeo ainda */
      }
    }
  }, []);

  /** Troca o formato do vídeo: reconecta, e quem transmite manda no formato novo. */
  const switchCodec = useCallback((next: string, why: string, failed?: string) => {
    if (failed) setTried((t) => (t.includes(failed) ? t : [...t, failed]));
    setNote(why);
    setStatus('connecting');
    setMessage('');
    setCodec(next);
  }, []);

  // Conexão com quem transmite: a TV só responde às ofertas dele.
  useEffect(() => {
    const video = videoRef.current!;
    let pc: RTCPeerConnection | null = null;
    let closed = false;
    let queue = Promise.resolve();
    const early: SignalData[] = [];
    let bytesSince = 0;
    let gaveUp = false;

    // Só conta como "passando" quando chega imagem (o som sozinho também dispara o play).
    const markPlaying = () => {
      if (!closed && video.videoWidth > 0) setStatus((s) => (s === 'connecting' ? 'playing' : s));
    };
    video.addEventListener('resize', markPlaying);

    if (typeof RTCPeerConnection === 'undefined') {
      setStatus('error');
      setMessage('O navegador desta TV não consegue tocar lives (falta suporte a WebRTC).');
      return () => video.removeEventListener('resize', markPlaying);
    }

    const handle = (data: SignalData) => {
      queue = queue.then(async () => {
        if (!pc || closed) return;
        try {
          if (data.description?.type === 'offer') {
            await pc.setRemoteDescription(data.description);
            preferCodec(pc, codec);
            await pc.setLocalDescription(await pc.createAnswer());
            if (pc.localDescription) socket.emit('voice:signal', { to: live.socketId, data: { description: pc.localDescription.toJSON() } });
          } else if (data.candidate) {
            await pc.addIceCandidate(data.candidate).catch((err) => console.warn('[tv] candidato ICE', err));
          }
        } catch (err) {
          console.warn('[tv] sinalização', err);
        }
      });
    };

    const onSignal = ({ from, data }: { from: string; data: SignalData }) => {
      if (from !== live.socketId || !data) return;
      if (pc) handle(data);
      else early.push(data);
    };
    const onEnded = ({ socketId, reason }: { socketId: string; reason?: string }) => {
      if (socketId !== live.socketId) return;
      setStatus('ended');
      setMessage(reason ?? 'A transmissão terminou.');
    };
    socket.on('voice:signal', onSignal);
    socket.on('tv:ended', onEnded);

    socket.emit('tv:watch', { socketId: live.socketId }, (res: { ok?: boolean; error?: string; iceServers?: RTCIceServer[] } | undefined) => {
      if (closed) return;
      if (!res?.ok) {
        setStatus('error');
        setMessage(res?.error ?? 'Não foi possível abrir a live.');
        return;
      }
      try {
        pc = new RTCPeerConnection({ iceServers: res.iceServers ?? [] });
      } catch (err) {
        console.warn('[tv] conexão', err);
        setStatus('error');
        setMessage('O navegador desta TV não conseguiu abrir a conexão da live.');
        return;
      }
      pc.ontrack = ({ track, streams }) => {
        const stream = streams[0] ?? (video.srcObject instanceof MediaStream ? video.srcObject : new MediaStream());
        if (!stream.getTracks().includes(track)) stream.addTrack(track);
        if (video.srcObject !== stream) video.srcObject = stream;
        void play();
      };
      pc.onicecandidate = ({ candidate }) => {
        if (candidate) socket.emit('voice:signal', { to: live.socketId, data: { candidate: candidate.toJSON() } });
      };
      for (const d of early.splice(0)) handle(d);
    });

    // Confere o que está chegando: imagem que chega e não aparece é o decodificador da TV
    // recusando o formato; aí tenta o próximo.
    const check = window.setInterval(() => {
      if (!pc || closed) return;
      void readHealth(pc).then((h) => {
        if (closed) return;
        setHealth(h);
        if (h.frames > 0) {
          markPlaying();
          return;
        }
        if (h.bytes === 0 || gaveUp) return;
        if (!bytesSince) bytesSince = Date.now();
        if (Date.now() - bytesSince < 6000) return;
        gaveUp = true;
        const failed = h.codec || codec || '';
        const next = nextCodec([...tried, failed, codec ?? ''].filter(Boolean));
        if (next) {
          switchCodec(next, `A TV não mostrou o vídeo em ${codecLabel(failed)}. Tentando em ${codecLabel(next)}…`, failed);
        } else {
          setStatus('error');
          setMessage('A live chega até a TV, mas o navegador dela não consegue mostrar o vídeo.');
        }
      });
    }, 1500);

    // A live não chegou (quem transmite pode estar com uma versão antiga do app, ou a rede barrou).
    const timeout = window.setTimeout(() => {
      if (closed || video.videoWidth > 0) return;
      const ice = pc?.iceConnectionState;
      const noNetwork = !pc || ice === 'failed' || ice === 'new' || ice === 'checking';
      setStatus((s) => (s === 'connecting' ? 'error' : s));
      setMessage(
        (m) =>
          m ||
          (noNetwork
            ? 'A TV não conseguiu se conectar a quem transmite. Pode ser a rede (Wi-Fi da TV ou firewall).'
            : 'A live não chegou até a TV. Tente de novo em instantes.'),
      );
    }, 25_000);

    return () => {
      closed = true;
      window.clearTimeout(timeout);
      window.clearInterval(check);
      video.removeEventListener('resize', markPlaying);
      socket.off('voice:signal', onSignal);
      socket.off('tv:ended', onEnded);
      socket.emit('tv:unwatch');
      pc?.close();
      video.srcObject = null;
    };
    // `tried` entra pela troca de formato, que já muda `codec` e refaz a conexão.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, live.socketId, play, codec, switchCodec]);

  // Tela sempre acesa enquanto assiste.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const wake = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    void wake
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => {});
    return () => void lock?.release().catch(() => {});
  }, []);

  // Informações por cima da live: aparecem ao apertar algo e somem sozinhas.
  const poke = useCallback(() => {
    setOverlay(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setOverlay(false), 4000);
  }, []);
  useEffect(() => {
    if (status === 'playing') {
      setNote('');
      poke();
    } else {
      window.clearTimeout(hideTimer.current);
      setOverlay(true);
    }
  }, [status, poke]);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  // Acabou: mostra o aviso e volta para a lista.
  useEffect(() => {
    if (status !== 'ended') return;
    const t = window.setTimeout(onClose, 3500);
    return () => window.clearTimeout(t);
  }, [status, onClose]);

  // Setas para cima e para baixo: troca o formato do vídeo na mão (imagem preta, travando).
  const codecs = useMemo(() => FALLBACK_CODECS.filter((m) => videoCodecsOfTv().some((c) => c.mimeType === m)), []);
  const cycleCodec = useCallback(
    (step: 1 | -1) => {
      if (codecs.length < 2) return;
      const i = Math.max(0, codecs.indexOf(codec ?? ''));
      const next = codecs[(i + step + codecs.length) % codecs.length];
      setTried([]);
      switchCodec(next, `Trocando o vídeo para ${codecLabel(next)}…`);
    },
    [codecs, codec, switchCodec],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isBackKey(e)) {
        e.preventDefault();
        onClose();
        return;
      }
      const dir = ARROWS[e.key];
      if (dir === 'left' || dir === 'right') {
        e.preventDefault();
        if (hasOthers) onSwitch(dir === 'right' ? 1 : -1);
        return;
      }
      if (dir === 'up' || dir === 'down') {
        e.preventDefault();
        cycleCodec(dir === 'down' ? 1 : -1);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (muted) void play();
      }
      poke();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onSwitch, hasOthers, muted, play, poke, cycleCodec]);

  const shownCodec = health?.codec || codec || '';

  return (
    <div className="tv-app tv-watch" onMouseMove={poke} onClick={() => (muted ? void play() : poke())}>
      <video ref={videoRef} autoPlay playsInline onPlaying={(e) => e.currentTarget.videoWidth > 0 && setStatus((s) => (s === 'connecting' ? 'playing' : s))} />

      {status !== 'playing' && (
        <div className="tv-watch-state">
          {status === 'connecting' ? (
            <>
              <LoaderCircle size={56} className="spin" />
              <span>{note || `Conectando à live de ${live.name}…`}</span>
              {health && health.bytes > 0 && <small className="tv-watch-tech">{healthLine(health)}</small>}
            </>
          ) : (
            <>
              <Avatar user={live.user} size={96} />
              <span>{message}</span>
              {status === 'error' && (
                <>
                  <small className="tv-watch-tech">{healthLine(health)}</small>
                  <button type="button" className="tv-btn" onClick={onClose} autoFocus>
                    Voltar para as lives
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      {muted && status === 'playing' && (
        <div className="tv-unmute">
          <Volume2 size={22} aria-hidden /> Aperte OK para ligar o som
        </div>
      )}

      <div className={overlay ? 'tv-watch-top show' : 'tv-watch-top'}>
        <Avatar user={live.user} size={56} />
        <span className="tv-watch-who">
          <strong className="tv-truncate">{live.name}</strong>
          <span className="tv-truncate tv-dim">{placeOf(live)}</span>
        </span>
        <span className="tv-live-badge">
          <Radio size={16} aria-hidden /> AO VIVO
        </span>
        <span className="tv-dim">{sinceLabel(live.since, now)}</span>
      </div>
      <div className={overlay ? 'tv-watch-bottom show' : 'tv-watch-bottom'}>
        <span>Voltar: lista de lives</span>
        {hasOthers && (
          <span>
            <ChevronLeft size={20} aria-hidden />
            <ChevronRight size={20} aria-hidden /> outras lives
          </span>
        )}
        {codecs.length > 1 && (
          <span>
            <ChevronUp size={20} aria-hidden />
            <ChevronDown size={20} aria-hidden /> vídeo: {codecLabel(shownCodec)}
          </span>
        )}
      </div>
    </div>
  );
}

// --- TV conectada -------------------------------------------------------------------------------

function ConnectedTv({ token, onSignedOut }: { token: string; onSignedOut: () => void }) {
  const [me, setMe] = useState<TvUser | null>(null);
  const [lives, setLives] = useState<TvLive[] | null>(null);
  const [online, setOnline] = useState(false);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [watching, setWatching] = useState<TvLive | null>(null);
  const lastWatched = useRef<string | null>(null);

  useEffect(() => {
    tvFetch<{ user: TvUser }>('/tv/me', { token }).then(
      (r) => setMe(r.user),
      (err) => {
        if (err instanceof TvHttpError && err.status === 401) onSignedOut();
      },
    );
  }, [token, onSignedOut]);

  useEffect(() => {
    const s = io({ auth: { token }, transports: ['websocket', 'polling'] });
    let retry: number | undefined;
    s.on('connect', () => setOnline(true));
    s.on('disconnect', () => setOnline(false));
    s.on('connect_error', (err) => {
      setOnline(false);
      if (err.message === 'unauthorized') {
        onSignedOut();
        return;
      }
      // Recusa do servidor (ex.: reiniciando) não reconecta sozinha: tenta de novo.
      if (!s.active) {
        window.clearTimeout(retry);
        retry = window.setTimeout(() => s.connect(), 5000);
      }
    });
    s.on('session:revoked', () => onSignedOut());
    s.on('tv:lives', ({ lives: list }: { lives: TvLive[] }) => setLives(list));
    setSocket(s);
    return () => {
      window.clearTimeout(retry);
      s.disconnect();
      setSocket(null);
    };
  }, [token, onSignedOut]);

  // A live aberta tem os dados atualizados (espectadores, nome) conforme a lista muda.
  const current = watching ? (lives?.find((l) => l.socketId === watching.socketId) ?? watching) : null;

  // Voltar do navegador/controle fecha a live (a live abre um passo no histórico).
  useEffect(() => {
    const onPop = () => setWatching(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const open = useCallback((live: TvLive) => {
    lastWatched.current = live.socketId;
    setWatching(live);
    if ((window.history.state as { tv?: string } | null)?.tv !== 'watch') window.history.pushState({ tv: 'watch' }, '');
  }, []);

  const close = useCallback(() => {
    if ((window.history.state as { tv?: string } | null)?.tv === 'watch') window.history.back();
    else setWatching(null);
  }, []);

  const switchLive = useCallback(
    (step: 1 | -1) => {
      if (!lives?.length || !watching) return;
      const i = lives.findIndex((l) => l.socketId === watching.socketId);
      const next = lives[(i + step + lives.length) % lives.length]!;
      if (next.socketId === watching.socketId) return;
      lastWatched.current = next.socketId;
      setWatching(next);
    },
    [lives, watching],
  );

  async function signOut() {
    try {
      await tvFetch('/tv/logout', { method: 'POST', token });
    } catch {
      /* a sessão pode já ter sido encerrada: desconecta assim mesmo */
    }
    onSignedOut();
  }

  // Setas na lista; ao voltar de uma live, o foco volta para ela.
  useEffect(() => {
    if (watching) return;
    const onKey = (e: KeyboardEvent) => {
      const dir = ARROWS[e.key];
      if (!dir) return;
      e.preventDefault();
      moveFocus(dir);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [watching]);

  useEffect(() => {
    if (watching || !lives) return;
    const active = document.activeElement;
    if (active && active !== document.body && document.contains(active)) return;
    const back = lastWatched.current
      ? document.querySelector<HTMLElement>(`[data-live="${CSS.escape(lastWatched.current)}"]`)
      : null;
    (back ?? document.querySelector<HTMLElement>('.tv-card[data-nav]'))?.focus();
  }, [watching, lives]);

  if (current && socket) {
    return (
      <WatchScreen
        key={current.socketId}
        socket={socket}
        live={current}
        hasOthers={(lives?.length ?? 0) > 1}
        onClose={close}
        onSwitch={switchLive}
      />
    );
  }
  return <HomeScreen me={me} lives={lives} online={online} onOpen={open} onSignOut={() => void signOut()} />;
}

export function TvApp() {
  const [token, setToken] = useState(readTvToken);

  useEffect(() => {
    document.title = 'Concord TV';
    document.documentElement.classList.add('tv-mode');
  }, []);

  const connected = useCallback((t: string) => {
    writeTvToken(t);
    setToken(t);
  }, []);
  const signedOut = useCallback(() => {
    writeTvToken(null);
    setToken(null);
  }, []);

  return token ? <ConnectedTv token={token} onSignedOut={signedOut} /> : <PairingScreen onToken={connected} />;
}
