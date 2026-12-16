/**
 * B3: o painel de um bot de música na chamada (o Groove). Abre ao clicar no quadro do bot: a música
 * tocando, a barra (clique para ir a um ponto), os controles, o volume, o autoplay, a fila e a caixa
 * para pôr músicas. Cada botão é um comando do bot, com as mesmas regras do chat (cargo DJ, votação
 * para pular); a resposta do bot aparece no rodapé.
 */
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import {
  Blend,
  ChevronDown,
  ChevronUp,
  Headphones,
  ListMusic,
  LoaderCircle,
  LogOut,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  botPanelAction,
  DEFAULT_CROSSFADE,
  elapsedNow,
  formatTime,
  openBotPanel,
  trackThumb,
  useBotPanel,
  type PanelEntry,
  type PanelReply,
  type PanelTrack,
  type SearchResult,
} from '../botPanel';
import type { Member } from '../types';
import { cls } from '../util';
import { Avatar } from './Avatar';
import { setGrooveListening, setGrooveVolume, useGrooveDock, useMeListening } from './BotMusic';

const LOOP_NEXT = { off: 'queue', queue: 'track', track: 'off' } as const;
const LOOP_LABEL = { off: 'Repetir: desligado', queue: 'Repetindo a fila', track: 'Repetindo a música' } as const;

export function BotPanel({ botId, member }: { botId: string; member: Member | undefined }) {
  const entry = useBotPanel((s) => s.panels[botId]);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const name = member?.displayName ?? 'Groove';
  const listening = useMeListening(botId);
  // Com o painel aberto, o player do canto encolhe (os controles estão aqui e ele cobriria o painel).
  useEffect(() => {
    useGrooveDock.setState((s) => ({ panels: s.panels + 1 }));
    return () => useGrooveDock.setState((s) => ({ panels: s.panels - 1 }));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && openBotPanel(null);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(noteTimer.current);
    };
  }, []);

  function show(reply: PanelReply) {
    const text = reply.error ?? reply.message ?? '';
    clearTimeout(noteTimer.current);
    if (!text) return setNote(null);
    setNote({ text, ok: !reply.error && reply.ok !== false });
    noteTimer.current = setTimeout(() => setNote(null), 5000);
  }

  async function act(action: string, args?: Record<string, unknown>): Promise<PanelReply> {
    setBusy(action);
    try {
      const reply = await botPanelAction(botId, action, args);
      show(reply);
      return reply;
    } finally {
      setBusy(null);
    }
  }

  if (!entry) return null;
  const s = entry.state;
  const cur = s.current;

  return (
    <aside className="bot-panel" role="dialog" aria-label={`Painel do ${name}`} onClick={(e) => e.stopPropagation()}>
      <header className="bp-head">
        <Avatar user={member} size={34} />
        <div className="bp-head-text">
          <strong className="truncate">{name}</strong>
          <span className="dim small truncate">{cur ? `Tocando em ${s.channelName}` : `Na chamada ${s.channelName}`}</span>
        </div>
        <button type="button" className="icon-btn sm" onClick={() => openBotPanel(null)} title="Fechar (Esc)" aria-label="Fechar o painel">
          <X size={18} />
        </button>
      </header>

      <div className="bp-scroll">
        {cur ? <NowPlaying entry={entry} busy={busy} act={act} /> : <Idle autoplay={s.autoplay} />}

        <AddMusic act={act} busy={busy} />

        <Queue entry={entry} act={act} busy={busy} />

        {s.djRole && <p className="bp-note dim small">Este servidor tem o cargo DJ: alguns controles são só de quem tem o cargo (ou está sozinho com o bot).</p>}
      </div>

      <footer className="bp-foot">
        <button
          type="button"
          className={cls('bp-chip', s.autoplay && 'on')}
          onClick={() => void act('autoplay')}
          disabled={!!busy}
          title={s.autoplay ? 'Autoplay ligado: quando a fila acaba, continua no mesmo estilo' : 'Autoplay desligado: para quando a fila acaba'}
          aria-pressed={s.autoplay}
        >
          <Radio size={15} /> Autoplay
        </button>
        {s.mode === 'app' && s.crossfade != null && (
          <button
            type="button"
            className={cls('bp-chip', s.crossfade > 0 && 'on')}
            onClick={() => void act('crossfade', { seconds: s.crossfade ? 0 : DEFAULT_CROSSFADE })}
            disabled={!!busy}
            title={
              s.crossfade
                ? `Transição de ${s.crossfade} s: no fim de cada música, a próxima entra por cima. Clique para desligar.`
                : 'Sem transição: uma música termina e a outra começa. Clique para ligar.'
            }
            aria-pressed={s.crossfade > 0}
          >
            <Blend size={15} /> Transição
          </button>
        )}
        {s.mode === 'app' && (
          <button
            type="button"
            className={cls('bp-chip', listening && 'on')}
            onClick={() => void setGrooveListening(botId, !listening)}
            title={listening ? 'Você está ouvindo no seu app. Clique para parar.' : 'Tocar a música no seu app, junto com a chamada'}
            aria-pressed={listening}
          >
            <Headphones size={15} /> {listening ? 'Ouvindo' : 'Ouvir junto'}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="bp-chip danger" onClick={() => void act('leave')} disabled={!!busy} title="Tirar o bot da chamada e limpar a fila">
          <LogOut size={15} /> Desconectar
        </button>
      </footer>

      {note && (
        <div className={cls('bp-toast', note.ok ? 'ok' : 'err')} role="status">
          {note.text}
        </div>
      )}
    </aside>
  );
}

type Act = (action: string, args?: Record<string, unknown>) => Promise<PanelReply>;

function NowPlaying({ entry, busy, act }: { entry: PanelEntry; busy: string | null; act: Act }) {
  const s = entry.state;
  const cur = s.current!;
  const [now, setNow] = useState(() => elapsedNow(entry));
  // A barra anda sozinha entre um estado e outro.
  useEffect(() => {
    setNow(elapsedNow(entry));
    if (!s.flowing || s.paused) return;
    const id = setInterval(() => setNow(elapsedNow(entry)), 500);
    return () => clearInterval(id);
  }, [entry, s.flowing, s.paused]);

  const thumb = trackThumb(cur.videoId, 'hq');
  const pct = cur.duration ? Math.min(100, (now / cur.duration) * 100) : 0;
  const loading = !s.flowing && !s.paused;
  // Modo app: cada um toca no próprio player, então o volume é só meu (o do bot não existe).
  const own = s.mode === 'app';
  const myVolume = useGrooveDock((d) => d.volume);
  const [vol, setVol] = useState(own ? myVolume : s.volume);
  const volTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setVol(own ? myVolume : s.volume), [own, myVolume, s.volume]);
  useEffect(() => () => clearTimeout(volTimer.current), []);

  function seek(e: MouseEvent<HTMLDivElement>) {
    if (!cur.duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    const seconds = Math.round(((e.clientX - r.left) / r.width) * cur.duration);
    void act('seek', { seconds: Math.max(0, Math.min(cur.duration - 1, seconds)) });
  }

  function changeVolume(v: number) {
    if (own) return setGrooveVolume(v);
    setVol(v);
    clearTimeout(volTimer.current);
    // Arrastando: manda só quando para.
    volTimer.current = setTimeout(() => void act('volume', { value: v }), 350);
  }

  return (
    <section className="bp-now">
      <div className="bp-art" style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}>
        {!thumb && <ListMusic size={40} />}
        {cur.auto && (
          <span className="bp-art-badge">
            <Radio size={12} /> Autoplay
          </span>
        )}
      </div>
      <a className="bp-title" href={cur.url} target="_blank" rel="noreferrer noopener" title={cur.title}>
        {cur.title}
      </a>
      <span className="dim small truncate">
        {cur.auto ? 'Escolhida pelo autoplay' : `Pedida por ${cur.requester.name}`}
        {s.mode === 'app' && ` · 🎧 ${s.listeners?.length ?? 0} ouvindo`}
      </span>

      <div
        className={cls('bp-progress', !cur.duration && 'live')}
        onClick={seek}
        role="slider"
        aria-label="Posição da música"
        aria-valuemin={0}
        aria-valuemax={cur.duration ?? 0}
        aria-valuenow={Math.floor(now)}
        title={cur.duration ? 'Clique para ir a este ponto' : 'Ao vivo'}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="bp-times dim small">
        <span>{loading ? 'Carregando…' : formatTime(now)}</span>
        <span>{formatTime(cur.duration)}</span>
      </div>

      <div className="bp-controls">
        <button
          type="button"
          className={cls('icon-btn', s.loop !== 'off' && 'on')}
          onClick={() => void act('loop', { mode: LOOP_NEXT[s.loop] })}
          disabled={!!busy}
          title={LOOP_LABEL[s.loop]}
          aria-label={LOOP_LABEL[s.loop]}
        >
          {s.loop === 'track' ? <Repeat1 size={18} /> : <Repeat size={18} />}
        </button>
        <button type="button" className="icon-btn" onClick={() => void act('back')} disabled={!!busy || !s.hasPrevious} title="Voltar para a anterior" aria-label="Música anterior">
          <SkipBack size={20} />
        </button>
        <button
          type="button"
          className="bp-play"
          onClick={() => void act(s.paused ? 'resume' : 'pause')}
          disabled={!!busy || cur.live}
          title={s.paused ? 'Continuar' : 'Pausar'}
          aria-label={s.paused ? 'Continuar' : 'Pausar'}
        >
          {busy === 'pause' || busy === 'resume' ? <LoaderCircle size={22} className="spin" /> : s.paused ? <Play size={22} /> : <Pause size={22} />}
        </button>
        <button type="button" className="icon-btn" onClick={() => void act('skip')} disabled={!!busy} title="Pular" aria-label="Pular música">
          <SkipForward size={20} />
        </button>
        <button type="button" className="icon-btn" onClick={() => void act('shuffle')} disabled={!!busy || s.queueLength < 2} title="Embaralhar a fila" aria-label="Embaralhar a fila">
          <Shuffle size={18} />
        </button>
      </div>
      {s.votes.have > 0 && (
        <p className="bp-votes small">
          Votos para pular: {s.votes.have}/{s.votes.need}
        </p>
      )}

      <label
        className="bp-volume"
        title={own ? 'Seu volume: a música toca no seu app, só você ouve a diferença' : 'Volume do bot para todos da chamada (o seu volume só para você fica no nome do quadro)'}
      >
        {vol === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
        <input
          type="range"
          min={0}
          max={own ? 100 : s.maxVolume}
          step={own ? 1 : 5}
          value={vol}
          onChange={(e) => changeVolume(Number(e.target.value))}
          aria-label={own ? 'Seu volume da música' : 'Volume do bot'}
        />
        <span className="small">{vol}%</span>
      </label>
    </section>
  );
}

function Idle({ autoplay }: { autoplay: boolean }) {
  return (
    <section className="bp-idle">
      <ListMusic size={30} />
      <strong>Nada tocando agora</strong>
      <span className="dim small">
        Ponha uma música abaixo{autoplay ? ': quando a fila acabar, o autoplay continua no mesmo estilo.' : '.'}
      </span>
    </section>
  );
}

function AddMusic({ act, busy }: { act: Act; busy: string | null }) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const list = useRef<HTMLOListElement>(null);
  // Os resultados chegam abaixo da caixa: rola até eles.
  useEffect(() => {
    if (results) list.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [results]);
  const isLink = /^https?:\/\//i.test(text.trim());

  async function add(e?: FormEvent) {
    e?.preventDefault();
    const query = text.trim();
    if (!query) return;
    const r = await act('play', { query });
    if (!r.error && r.ok !== false) {
      setText('');
      setResults(null);
    }
  }

  async function search() {
    const query = text.trim();
    if (!query) return;
    const r = await act('search', { query });
    setResults(r.results ?? []);
  }

  async function pick(r: SearchResult, mode: 'end' | 'now') {
    const reply = await act('play', { query: r.url, mode });
    if (!reply.error && reply.ok !== false) {
      setResults(null);
      setText('');
    }
  }

  return (
    <section className="bp-add">
      <form className="bp-add-form" onSubmit={(e) => void add(e)}>
        <input
          className="bp-input"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value.trim()) setResults(null);
          }}
          placeholder="Música ou link"
          maxLength={500}
          aria-label="Música para pôr na fila"
        />
        <button type="submit" className="btn primary sm" disabled={!text.trim() || !!busy} title="Pôr no fim da fila (o primeiro resultado)">
          {busy === 'play' ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} Adicionar
        </button>
        {!isLink && (
          <button type="button" className="btn sm" onClick={() => void search()} disabled={!text.trim() || !!busy} title="Ver 5 resultados e escolher">
            {busy === 'search' ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />}
          </button>
        )}
      </form>
      {results && (
        <ol className="bp-results" ref={list}>
          {results.length === 0 && <li className="dim small">Nada encontrado.</li>}
          {results.map((r) => (
            <li key={r.url} className="bp-row">
              <Thumb videoId={r.videoId} />
              <span className="bp-row-text">
                <strong className="truncate" title={r.title}>
                  {r.title}
                </strong>
                <span className="dim small truncate">
                  {formatTime(r.live ? null : r.duration)}
                  {r.uploader ? ` · ${r.uploader}` : ''}
                </span>
              </span>
              <button type="button" className="icon-btn sm" onClick={() => void pick(r, 'end')} disabled={!!busy} title="Pôr no fim da fila" aria-label={`Pôr ${r.title} na fila`}>
                <Plus size={16} />
              </button>
              <button type="button" className="icon-btn sm" onClick={() => void pick(r, 'now')} disabled={!!busy} title="Tocar agora" aria-label={`Tocar ${r.title} agora`}>
                <Play size={16} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Queue({ entry, act, busy }: { entry: PanelEntry; act: Act; busy: string | null }) {
  const s = entry.state;
  const extra = s.queueLength - s.queue.length;
  return (
    <section className="bp-queue">
      <div className="bp-queue-head">
        <strong>Próximas</strong>
        <span className="dim small">
          {s.queueLength ? `${s.queueLength} ${s.queueLength === 1 ? 'música' : 'músicas'} · ${formatTime(s.queueDuration)}` : 'fila vazia'}
        </span>
        <span className="spacer" />
        {s.queueLength > 0 && (
          <button type="button" className="icon-btn sm" onClick={() => void act('clear')} disabled={!!busy} title="Limpar a fila" aria-label="Limpar a fila">
            <Trash2 size={15} />
          </button>
        )}
      </div>
      <ol className="bp-list">
        {s.queue.map((t, i) => (
          <QueueRow key={`${t.key}:${i}`} track={t} index={i + 1} last={i + 1 === s.queueLength} act={act} busy={busy} />
        ))}
        {extra > 0 && <li className="dim small bp-more">+ {extra} na fila</li>}
        {s.queueLength === 0 && s.autoNext && (
          <li className="bp-row auto">
            <Thumb videoId={s.autoNext.videoId} />
            <span className="bp-row-text">
              <strong className="truncate" title={s.autoNext.title}>
                {s.autoNext.title}
              </strong>
              <span className="dim small truncate">
                <Radio size={12} /> Depois desta, pelo autoplay · {formatTime(s.autoNext.duration)}
              </span>
            </span>
          </li>
        )}
      </ol>
    </section>
  );
}

function QueueRow({ track, index, last, act, busy }: { track: PanelTrack; index: number; last: boolean; act: Act; busy: string | null }) {
  return (
    <li className="bp-row">
      <span className="bp-index dim small">{index}</span>
      <Thumb videoId={track.videoId} />
      <span className="bp-row-text">
        <strong className="truncate" title={track.title}>
          {track.title}
        </strong>
        <span className="dim small truncate">
          {formatTime(track.duration)} · {track.auto ? 'autoplay' : track.requester.name}
        </span>
      </span>
      <span className="bp-row-actions">
        <button type="button" className="icon-btn sm" onClick={() => void act('skipto', { index })} disabled={!!busy} title="Tocar agora" aria-label={`Tocar ${track.title} agora`}>
          <Play size={15} />
        </button>
        <button type="button" className="icon-btn sm" onClick={() => void act('move', { from: index, to: index - 1 })} disabled={!!busy || index === 1} title="Subir" aria-label="Subir na fila">
          <ChevronUp size={15} />
        </button>
        <button type="button" className="icon-btn sm" onClick={() => void act('move', { from: index, to: index + 1 })} disabled={!!busy || last} title="Descer" aria-label="Descer na fila">
          <ChevronDown size={15} />
        </button>
        <button type="button" className="icon-btn sm" onClick={() => void act('remove', { index })} disabled={!!busy} title="Tirar da fila" aria-label={`Tirar ${track.title} da fila`}>
          <X size={15} />
        </button>
      </span>
    </li>
  );
}

function Thumb({ videoId }: { videoId: string | null }) {
  const src = trackThumb(videoId);
  return src ? <img className="bp-thumb" src={src} alt="" loading="lazy" draggable={false} /> : <span className="bp-thumb empty"><ListMusic size={14} /></span>;
}
