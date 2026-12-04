/**
 * Sons do painel de sons enviados ao servidor: lista, envio (com recorte do trecho),
 * edição, exclusão e a duração máxima de cada som (ajuste do servidor).
 *
 * Cada som vale no servidor todo ou só num canal de voz. Quem tem "Gerenciar sons"
 * no cargo cuida dos sons do servidor todo (e de todos os canais); quem tem a
 * permissão liberada só num canal cuida apenas dos sons daquele canal.
 *
 * Usado na aba "Sons" das configurações do servidor e num modal aberto pelo
 * painel de sons (para quem só pode mexer nos sons de um canal).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { LoaderCircle, Pencil, Play, Scissors, Square, Trash, Upload } from 'lucide-react';
import { deleteSound, updateSound, updateSystemSettings, uploadSound, type SoundMeta } from '../actions';
import { accessOf, can, Perm } from '../permissions';
import { toast, useApp } from '../state';
import type { CustomSound, ServerDetails } from '../types';
import { cls, errorMessage } from '../util';
import {
  audioClock,
  cutSegment,
  decodeAudioFile,
  DEFAULT_SOUND_MAX_MS,
  MAX_SOUND_BYTES,
  MAX_SOUNDS,
  playBoardSound,
  playSegment,
  SOUND_MAX_MS_LIMIT,
  SOUND_MAX_MS_MIN,
  useBoard,
  waveformPeaks,
  type SegmentPlayback,
} from '../voice/soundboard';
import { Modal } from './Modals';

/** Onde um som pode valer: servidor todo (null) ou um canal de voz. */
interface Scope {
  id: string | null;
  label: string;
}

const EMOJI_SUGGESTIONS = ['🔊', '😂', '👏', '🎉', '🔥', '💀', '😱', '🥁', '🎺', '👀', '🤡', '💥'];

/** Opções do ajuste "duração máxima" (segundos). */
const MAX_DURATION_OPTIONS = [1, 2, 3, 5, 7, 10, 15, 20, 30].filter(
  (s) => s * 1000 >= SOUND_MAX_MS_MIN && s * 1000 <= SOUND_MAX_MS_LIMIT,
);

/** O arquivo original pode ser longo (uma música, um vídeo): o recorte é que vai para o servidor. */
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
const MAX_SOURCE_SECONDS = 10 * 60;
/** Trecho mais curto que dá para escolher. */
const MIN_TRIM = 0.2;

/** Lugares em que eu posso gerenciar sons, nesta ordem: servidor todo e depois os canais de voz. */
function useScopes(details: ServerDetails | undefined): Scope[] {
  const meId = useApp((s) => s.me?.id);
  return useMemo(() => {
    if (!details) return [];
    const out: Scope[] = [];
    if (can(accessOf(details, meId), Perm.MANAGE_SOUNDS)) out.push({ id: null, label: 'Todos os canais do servidor' });
    const voice = details.channels.filter((c) => c.type === 'voice').sort((a, b) => a.position - b.position);
    for (const c of voice) {
      if (can(accessOf(details, meId, c.id), Perm.MANAGE_SOUNDS)) out.push({ id: c.id, label: `🔊 ${c.name}` });
    }
    return out;
  }, [details, meId]);
}

/** Toca um som enviado aqui, com o volume do painel e o do próprio som. */
const preview = (s: CustomSound) => playBoardSound(s.id, useBoard.getState().volume * s.volume);

const fmtSeconds = (ms: number) => `${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`;
/** 0:07,3 */
const fmtClock = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toLocaleString('pt-BR', { minimumIntegerDigits: 2, minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function SoundsManager({ serverId, focusChannelId }: { serverId: string; focusChannelId?: string | null }) {
  const details = useApp((s) => s.details[serverId]);
  const meId = useApp((s) => s.me?.id);
  const scopes = useScopes(details);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const members = useMemo(() => new Map((details?.members ?? []).map((m) => [m.id, m])), [details?.members]);

  if (!details) return null;
  if (scopes.length === 0) return <p className="dim">Você não tem permissão para gerenciar sons neste servidor.</p>;

  const all = details.sounds ?? [];
  const full = all.length >= MAX_SOUNDS;
  const maxMs = details.server.soundMaxMs ?? DEFAULT_SOUND_MAX_MS;
  const canSetMax = can(accessOf(details, meId), Perm.MANAGE_SERVER);
  // O canal de onde vim (painel de sons) aparece primeiro.
  const ordered = focusChannelId ? [...scopes].sort((a, b) => Number(b.id === focusChannelId) - Number(a.id === focusChannelId)) : scopes;
  const defaultScope = scopes.some((s) => s.id === focusChannelId) ? (focusChannelId ?? null) : scopes[0]!.id;

  return (
    <div className="settings-section sounds-manager">
      <p className="dim">
        Sons curtos para o painel de sons das chamadas (MP3, OGG, WAV, WEBM, M4A ou FLAC). Áudio mais longo? Escolha o trecho
        na forma de onda antes de enviar. Cada som vale no servidor todo ou só num canal de voz.
      </p>
      <label className="sound-max">
        <span>Duração máxima de cada som</span>
        {canSetMax ? (
          <select
            className="select"
            value={maxMs}
            onChange={(e) =>
              void updateSystemSettings(serverId, { soundMaxMs: Number(e.target.value) }).catch((err) => toast(errorMessage(err)))
            }
          >
            {MAX_DURATION_OPTIONS.map((s) => (
              <option key={s} value={s * 1000}>
                {s} {s === 1 ? 'segundo' : 'segundos'}
              </option>
            ))}
            {!MAX_DURATION_OPTIONS.includes(maxMs / 1000) && <option value={maxMs}>{fmtSeconds(maxMs)}</option>}
          </select>
        ) : (
          <strong title="Quem pode gerenciar o servidor muda este limite">{fmtSeconds(maxMs)}</strong>
        )}
      </label>
      <div className="emojis-head">
        <button className="btn primary" onClick={() => setAdding((a) => !a)} disabled={full && !adding}>
          <Upload size={16} /> Enviar som
        </button>
        <span className={cls('dim', full && 'warn')}>
          {all.length} de {MAX_SOUNDS}
        </span>
      </div>
      {adding && (
        <SoundForm serverId={serverId} scopes={scopes} defaultScope={defaultScope} maxMs={maxMs} onDone={() => setAdding(false)} />
      )}
      {ordered.map((scope) => {
        const list = all.filter((s) => s.channelId === scope.id);
        // Grupo vazio só aparece para o canal de onde vim (e se o servidor já tem algum som).
        if (list.length === 0 && (scope.id !== focusChannelId || all.length === 0)) return null;
        return (
          <section key={scope.id ?? 'server'} className="sound-group">
            <h3 className="sound-group-title">{scope.label}</h3>
            {list.length === 0 ? (
              <p className="dim small">Nenhum som só deste canal ainda.</p>
            ) : (
              list.map((s) =>
                editing === s.id ? (
                  <SoundForm
                    key={s.id}
                    serverId={serverId}
                    sound={s}
                    scopes={scopes}
                    defaultScope={s.channelId}
                    maxMs={maxMs}
                    onDone={() => setEditing(null)}
                  />
                ) : (
                  <SoundRow
                    key={s.id}
                    sound={s}
                    by={s.createdBy ? members.get(s.createdBy)?.displayName : undefined}
                    onEdit={() => setEditing(s.id)}
                  />
                ),
              )
            )}
          </section>
        );
      })}
      {all.length === 0 && !adding && <p className="dim">Nenhum som enviado ainda.</p>}
    </div>
  );
}

function SoundRow({ sound, by, onEdit }: { sound: CustomSound; by?: string; onEdit: () => void }) {
  return (
    <div className="sound-row">
      <button className="icon-btn" onClick={() => preview(sound)} title="Ouvir (só você)" aria-label={`Ouvir ${sound.name}`}>
        <Play size={16} />
      </button>
      <span className="sound-row-emoji" aria-hidden>
        {sound.emoji ?? '🔊'}
      </span>
      <span className="sound-row-name truncate strong">{sound.name}</span>
      <span className="dim small sound-row-meta">
        {fmtSeconds(sound.durationMs)} · volume {Math.round(sound.volume * 100)}%{by ? ` · por ${by}` : ''}
      </span>
      <button className="icon-btn" onClick={onEdit} title="Editar" aria-label={`Editar ${sound.name}`}>
        <Pencil size={16} />
      </button>
      <button
        className="icon-btn"
        title="Apagar som"
        aria-label={`Apagar ${sound.name}`}
        onClick={() => void deleteSound(sound).catch((err) => toast(errorMessage(err)))}
      >
        <Trash size={16} />
      </button>
    </div>
  );
}

/** Nome a partir do arquivo: sem extensão, sem _ e -, até 32 letras. */
const nameFromFile = (file: string) =>
  file
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 32) || 'Som';

interface Picked {
  file: File;
  buffer: AudioBuffer;
}

function SoundForm({
  serverId,
  sound,
  scopes,
  defaultScope,
  maxMs,
  onDone,
}: {
  serverId: string;
  /** sem som = enviar um novo */
  sound?: CustomSound;
  scopes: Scope[];
  defaultScope: string | null;
  /** duração máxima deste servidor */
  maxMs: number;
  onDone: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [name, setName] = useState(sound?.name ?? '');
  const [emoji, setEmoji] = useState(sound?.emoji ?? '');
  const [scope, setScope] = useState<string | null>(defaultScope);
  const [volume, setVolume] = useState(sound?.volume ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const maxSec = maxMs / 1000;

  // Um som de um canal que eu não gerencio mais continua editável no lugar atual.
  const options = sound && !scopes.some((s) => s.id === sound.channelId) ? [...scopes, { id: sound.channelId, label: 'Lugar atual' }] : scopes;

  async function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (f.size > MAX_SOURCE_BYTES) return setError('Arquivo grande demais: escolha um de até 30 MB.');
    setLoading(true);
    try {
      const buffer = await decodeAudioFile(f);
      if (buffer.duration > MAX_SOURCE_SECONDS) return setError('Áudio longo demais: escolha um de até 10 minutos.');
      setPicked({ file: f, buffer });
      // Começa pelo início, com o máximo que o servidor deixa.
      setRange([0, Math.min(buffer.duration, maxSec)]);
      if (!name.trim()) setName(nameFromFile(f.name));
    } catch {
      setError('Não deu para ler este áudio. Use MP3, OGG, WAV, WEBM, M4A ou FLAC.');
    } finally {
      setLoading(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!sound && !picked) return setError('Escolha um arquivo de áudio.');
    const meta: SoundMeta = { name: name.trim(), emoji: emoji.trim() || null, channelId: scope, volume };
    if (!meta.name) return setError('Dê um nome ao som.');
    setBusy(true);
    setError(null);
    try {
      if (sound) {
        await updateSound(sound, meta);
      } else {
        const { file, buffer } = picked!;
        const [start, end] = range;
        const whole = start <= 0.01 && end >= buffer.duration - 0.01;
        // Sem recorte e dentro dos limites: vai o arquivo original (sem perder qualidade).
        // Com recorte (ou grande demais): vai só o trecho, em WAV.
        let blob: Blob = file;
        if (!whole || file.size > MAX_SOUND_BYTES || buffer.duration * 1000 > maxMs + 300) {
          blob = await cutSegment(buffer, start, end);
          if (blob.size > MAX_SOUND_BYTES) throw new Error('O trecho ficou grande demais (máximo de 2 MB). Escolha um trecho menor.');
        }
        await uploadSound(serverId, blob, meta, (end - start) * 1000);
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="sound-form" onSubmit={(e) => void submit(e)}>
      {!sound && (
        <div className="sound-form-file">
          <input
            ref={fileRef}
            type="file"
            accept="audio/*,.mp3,.ogg,.opus,.wav,.webm,.m4a,.flac"
            hidden
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()} disabled={loading}>
            {loading ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />} {picked ? 'Trocar arquivo' : 'Escolher arquivo'}
          </button>
          <span className="dim small truncate">
            {picked ? `${picked.file.name} · ${fmtClock(picked.buffer.duration)}` : loading ? 'Lendo o áudio…' : 'Nenhum arquivo escolhido'}
          </span>
        </div>
      )}
      {/* Áudio curtinho (menos de meio segundo) não tem o que recortar. */}
      {picked && picked.buffer.duration > MIN_TRIM * 2.5 && (
        <SoundTrimmer
          buffer={picked.buffer}
          maxSec={maxSec}
          range={range}
          onChange={setRange}
          volume={volume}
        />
      )}
      <div className="sound-form-grid">
        <label className="field">
          <span>Nome</span>
          <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Risada do Zé" />
        </label>
        <label className="field sound-form-emoji">
          <span>Emoji</span>
          <input value={emoji} maxLength={16} onChange={(e) => setEmoji(e.target.value)} placeholder="🔊" aria-label="Emoji do som" />
        </label>
      </div>
      <div className="sound-emoji-picks" role="group" aria-label="Sugestões de emoji">
        {EMOJI_SUGGESTIONS.map((x) => (
          <button key={x} type="button" className={cls('sound-emoji-pick', emoji === x && 'active')} onClick={() => setEmoji(x)}>
            {x}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Onde vale</span>
        <select className="select" value={scope ?? ''} onChange={(e) => setScope(e.target.value || null)}>
          {options.map((s) => (
            <option key={s.id ?? ''} value={s.id ?? ''}>
              {s.id ? `Só no canal ${s.label.replace(/^🔊 /, '')}` : s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>
          Volume do som <span className="dim">{Math.round(volume * 100)}%</span>
        </span>
        <input
          type="range"
          className="sound-form-range"
          min={5}
          max={100}
          step={5}
          value={Math.round(volume * 100)}
          onChange={(e) => setVolume(Number(e.target.value) / 100)}
        />
      </label>
      {error && <div className="form-error">{error}</div>}
      <div className="sound-form-actions">
        {sound && (
          <button type="button" className="btn ghost" onClick={() => playBoardSound(sound.id, useBoard.getState().volume * volume)}>
            <Play size={16} /> Ouvir
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={onDone} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="btn primary" disabled={busy || loading || (!sound && !picked)}>
          {busy && <LoaderCircle size={16} className="spin" />} {sound ? 'Salvar' : 'Enviar'}
        </button>
      </div>
    </form>
  );
}

/**
 * Forma de onda com a janela do trecho que vai virar o som. Arrastar as bordas muda
 * início/fim, arrastar o meio move a janela, clicar fora leva a janela até ali.
 * A janela nunca passa da duração máxima do servidor.
 */
export function SoundTrimmer({
  buffer,
  maxSec,
  range,
  onChange,
  volume,
}: {
  buffer: AudioBuffer;
  maxSec: number;
  range: [number, number];
  onChange: (r: [number, number]) => void;
  volume: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const playing = useRef<{ pb: SegmentPlayback; raf: number } | null>(null);
  const total = buffer.duration;
  const [start, end] = range;
  const len = end - start;
  const peaks = useMemo(() => waveformPeaks(buffer, 800), [buffer]);
  const HEIGHT = 84;

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Desenha a onda: dentro do trecho na cor de destaque, fora apagada.
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !width) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(width * dpr);
    cv.height = Math.round(HEIGHT * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, HEIGHT);
    const css = getComputedStyle(cv);
    const on = css.getPropertyValue('--accent').trim() || '#10b4af';
    const off = css.getPropertyValue('--text-3').trim() || '#7d8799';
    const cols = peaks.length / 2;
    const mid = HEIGHT / 2;
    for (let x = 0; x < width; x++) {
      const c = Math.min(cols - 1, Math.floor((x / width) * cols));
      const t = (x / width) * total;
      const inside = t >= start && t <= end;
      g.fillStyle = inside ? on : off;
      g.globalAlpha = inside ? 1 : 0.4;
      const hi = mid - peaks[c * 2 + 1]! * (mid - 3);
      const lo = mid - peaks[c * 2]! * (mid - 3);
      g.fillRect(x, hi, 1, Math.max(1, lo - hi));
    }
    g.globalAlpha = 1;
  }, [peaks, width, start, end, total]);

  const stop = () => {
    if (!playing.current) return;
    playing.current.pb.stop();
    cancelAnimationFrame(playing.current.raf);
    playing.current = null;
    setPlayhead(null);
  };
  useEffect(() => stop, []);
  // Mexeu no trecho enquanto tocava: para (senão a linha ficaria fora da janela).
  useEffect(() => stop(), [start, end]);

  function listen() {
    if (playing.current) return stop();
    const pb = playSegment(buffer, start, end, volume, () => stop());
    if (!pb) return;
    const tick = () => {
      const t = start + Math.max(0, audioClock() - pb.startsAt);
      setPlayhead(Math.min(t, end));
      if (playing.current) playing.current.raf = requestAnimationFrame(tick);
    };
    playing.current = { pb, raf: requestAnimationFrame(tick) };
  }

  const timeAt = (clientX: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1) * total;
  };

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const r = wrapRef.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const px = (sec: number) => (sec / total) * r.width;
    const t = timeAt(e.clientX);
    let mode: 'start' | 'end' | 'move';
    let s0 = start;
    const l0 = len;
    if (Math.abs(x - px(start)) <= 10) mode = 'start';
    else if (Math.abs(x - px(end)) <= 10) mode = 'end';
    else {
      mode = 'move';
      // Clique fora da janela: centraliza a janela ali.
      if (t < start || t > end) {
        s0 = clamp(t - l0 / 2, 0, total - l0);
        onChange([s0, s0 + l0]);
      }
    }
    const grab = t - s0;
    const fixedEnd = end;
    const fixedStart = start;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const tt = timeAt(ev.clientX);
      if (mode === 'start') onChange([clamp(tt, Math.max(0, fixedEnd - maxSec), fixedEnd - MIN_TRIM), fixedEnd]);
      else if (mode === 'end') onChange([fixedStart, clamp(tt, fixedStart + MIN_TRIM, Math.min(total, fixedStart + maxSec))]);
      else {
        const s = clamp(tt - grab, 0, total - l0);
        onChange([s, s + l0]);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  /** Campos de início/fim (segundos): mantêm a janela válida. */
  const setStart = (v: number) => {
    const s = clamp(v, 0, total - MIN_TRIM);
    onChange([s, clamp(end, s + MIN_TRIM, Math.min(total, s + maxSec))]);
  };
  const setEnd = (v: number) => {
    const en = clamp(v, MIN_TRIM, total);
    onChange([clamp(start, Math.max(0, en - maxSec), en - MIN_TRIM), en]);
  };

  const pct = (t: number) => `${(t / total) * 100}%`;
  const tooLong = total > maxSec + 0.3;

  return (
    <div className="trim">
      <div className="trim-head">
        <Scissors size={15} aria-hidden />
        <span>
          Trecho: <strong>{fmtClock(start)}</strong> a <strong>{fmtClock(end)}</strong> ({fmtSeconds(len * 1000)})
        </span>
        <span className="dim small">máximo {fmtSeconds(maxSec * 1000)}</span>
      </div>
      {tooLong && <p className="dim small trim-hint">O áudio tem {fmtClock(total)}: arraste a janela até a parte que você quer.</p>}
      <div
        ref={wrapRef}
        className="trim-wave"
        style={{ height: HEIGHT }}
        onPointerDown={onPointerDown}
        role="group"
        aria-label="Forma de onda: arraste para escolher o trecho"
      >
        <canvas ref={canvasRef} style={{ width: '100%', height: HEIGHT }} />
        <div className="trim-shade" style={{ left: 0, width: pct(start) }} />
        <div className="trim-shade" style={{ left: pct(end), right: 0 }} />
        <div className="trim-sel" style={{ left: pct(start), width: pct(len) }}>
          <span className="trim-handle start" />
          <span className="trim-handle end" />
        </div>
        {playhead !== null && <div className="trim-playhead" style={{ left: pct(playhead) }} />}
      </div>
      <div className="trim-controls">
        <button type="button" className="btn ghost sm" onClick={listen}>
          {playhead !== null ? <Square size={14} /> : <Play size={14} />} {playhead !== null ? 'Parar' : 'Ouvir trecho'}
        </button>
        <label className="trim-num">
          Início
          <input type="number" min={0} max={total} step={0.1} value={start.toFixed(1)} onChange={(e) => setStart(Number(e.target.value))} />
        </label>
        <label className="trim-num">
          Fim
          <input type="number" min={0} max={total} step={0.1} value={end.toFixed(1)} onChange={(e) => setEnd(Number(e.target.value))} />
        </label>
      </div>
    </div>
  );
}

/** Aberto pelo painel de sons: gerenciar os sons (do canal da chamada primeiro). */
export function SoundsModal({ serverId, channelId }: { serverId: string; channelId?: string | null }) {
  const server = useApp((s) => s.details[serverId]?.server.name);
  return (
    <Modal title="Sons do painel" subtitle={server} wide>
      <SoundsManager serverId={serverId} focusChannelId={channelId} />
    </Modal>
  );
}
