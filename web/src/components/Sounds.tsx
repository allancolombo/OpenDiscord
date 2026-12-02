/**
 * Sons do painel de sons enviados ao servidor: lista, envio, edição e exclusão.
 *
 * Cada som vale no servidor todo ou só num canal de voz. Quem tem "Gerenciar sons"
 * no cargo cuida dos sons do servidor todo (e de todos os canais); quem tem a
 * permissão liberada só num canal cuida apenas dos sons daquele canal.
 *
 * Usado na aba "Sons" das configurações do servidor e num modal aberto pelo
 * painel de sons (para quem só pode mexer nos sons de um canal).
 */
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, Pencil, Play, Trash, Upload } from 'lucide-react';
import { deleteSound, updateSound, uploadSound, type SoundMeta } from '../actions';
import { accessOf, can, Perm } from '../permissions';
import { toast, useApp } from '../state';
import type { CustomSound, ServerDetails } from '../types';
import { cls, errorMessage } from '../util';
import { MAX_SOUND_BYTES, MAX_SOUND_MS, MAX_SOUNDS, measureAndPreview, playBoardSound, useBoard } from '../voice/soundboard';
import { Modal } from './Modals';

/** Onde um som pode valer: servidor todo (null) ou um canal de voz. */
interface Scope {
  id: string | null;
  label: string;
}

const EMOJI_SUGGESTIONS = ['🔊', '😂', '👏', '🎉', '🔥', '💀', '😱', '🥁', '🎺', '👀', '🤡', '💥'];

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

export function SoundsManager({ serverId, focusChannelId }: { serverId: string; focusChannelId?: string | null }) {
  const details = useApp((s) => s.details[serverId]);
  const scopes = useScopes(details);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const members = useMemo(() => new Map((details?.members ?? []).map((m) => [m.id, m])), [details?.members]);

  if (!details) return null;
  if (scopes.length === 0) return <p className="dim">Você não tem permissão para gerenciar sons neste servidor.</p>;

  const all = details.sounds ?? [];
  const full = all.length >= MAX_SOUNDS;
  // O canal de onde vim (painel de sons) aparece primeiro.
  const ordered = focusChannelId ? [...scopes].sort((a, b) => Number(b.id === focusChannelId) - Number(a.id === focusChannelId)) : scopes;
  const defaultScope = scopes.some((s) => s.id === focusChannelId) ? (focusChannelId ?? null) : scopes[0]!.id;

  return (
    <div className="settings-section sounds-manager">
      <p className="dim">
        Sons curtos para o painel de sons das chamadas (até {MAX_SOUND_MS / 1000} segundos e 1 MB; MP3, OGG, WAV, WEBM, M4A ou FLAC).
        Cada som vale no servidor todo ou só num canal de voz.
      </p>
      <div className="emojis-head">
        <button className="btn primary" onClick={() => setAdding((a) => !a)} disabled={full && !adding}>
          <Upload size={16} /> Enviar som
        </button>
        <span className={cls('dim', full && 'warn')}>
          {all.length} de {MAX_SOUNDS}
        </span>
      </div>
      {adding && (
        <SoundForm serverId={serverId} scopes={scopes} defaultScope={defaultScope} onDone={() => setAdding(false)} />
      )}
      {ordered.map((scope) => {
        const list = all.filter((s) => s.channelId === scope.id);
        if (list.length === 0 && scope.id !== focusChannelId) return null;
        return (
          <section key={scope.id ?? 'server'} className="sound-group">
            <h3 className="sound-group-title">{scope.label}</h3>
            {list.length === 0 ? (
              <p className="dim small">Nenhum som só deste canal ainda.</p>
            ) : (
              list.map((s) =>
                editing === s.id ? (
                  <SoundForm key={s.id} serverId={serverId} sound={s} scopes={scopes} defaultScope={s.channelId} onDone={() => setEditing(null)} />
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

function SoundForm({
  serverId,
  sound,
  scopes,
  defaultScope,
  onDone,
}: {
  serverId: string;
  /** sem som = enviar um novo */
  sound?: CustomSound;
  scopes: Scope[];
  defaultScope: string | null;
  onDone: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [durationMs, setDurationMs] = useState(sound?.durationMs ?? 0);
  const [name, setName] = useState(sound?.name ?? '');
  const [emoji, setEmoji] = useState(sound?.emoji ?? '');
  const [scope, setScope] = useState<string | null>(defaultScope);
  const [volume, setVolume] = useState(sound?.volume ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Um som de um canal que eu não gerencio mais continua editável no lugar atual.
  const options = sound && !scopes.some((s) => s.id === sound.channelId) ? [...scopes, { id: sound.channelId, label: 'Lugar atual' }] : scopes;

  async function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (f.size > MAX_SOUND_BYTES) return setError('Arquivo grande demais: o máximo é 1 MB.');
    try {
      const ms = await measureAndPreview(f, { play: false });
      if (ms > MAX_SOUND_MS + 300) return setError(`Som longo demais (${fmtSeconds(ms)}): o máximo é ${MAX_SOUND_MS / 1000} segundos.`);
      setFile(f);
      setDurationMs(ms);
      if (!name.trim()) setName(nameFromFile(f.name));
    } catch {
      setError('Não deu para ler este áudio. Use MP3, OGG, WAV, WEBM, M4A ou FLAC.');
    }
  }

  function listen() {
    if (file) void measureAndPreview(file, { play: true, volume }).catch(() => {});
    else if (sound) playBoardSound(sound.id, useBoard.getState().volume * volume);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!sound && !file) return setError('Escolha um arquivo de áudio.');
    const meta: SoundMeta = { name: name.trim(), emoji: emoji.trim() || null, channelId: scope, volume };
    if (!meta.name) return setError('Dê um nome ao som.');
    setBusy(true);
    setError(null);
    try {
      if (sound) await updateSound(sound, meta);
      else await uploadSound(serverId, file!, meta, durationMs);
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
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}>
            <Upload size={16} /> {file ? 'Trocar arquivo' : 'Escolher arquivo'}
          </button>
          <span className="dim small truncate">{file ? `${file.name} · ${fmtSeconds(durationMs)}` : 'Nenhum arquivo escolhido'}</span>
        </div>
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
        <button type="button" className="btn ghost" onClick={listen} disabled={!file && !sound}>
          <Play size={16} /> Ouvir
        </button>
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={onDone} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="btn primary" disabled={busy || (!sound && !file)}>
          {busy && <LoaderCircle size={16} className="spin" />} {sound ? 'Salvar' : 'Enviar'}
        </button>
      </div>
    </form>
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
