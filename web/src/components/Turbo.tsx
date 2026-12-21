/**
 * Configurações > Turbo (todo mundo): o plano, o que ele libera, o status da pessoa e o som de
 * entrada na chamada. A assinatura ainda não abriu, então o botão fica bloqueado.
 * Configurações > Admin > Turbo (superadmin): dar e tirar o Turbo de alguém.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BadgeCheck, Brush, Film, Frame, LoaderCircle, Lock, Palette, Play, RotateCcw, ShieldCheck, Sparkles, Type, Upload, Volume2, Zap } from 'lucide-react';
import { api } from '../api';
import { loadProfileItems, useProfileItems, type ProfileItemKind } from '../profileItems';
import { previewTurboSound } from '../sounds';
import { toast } from '../state';
import { clearTurboSound, loadTurbo, uploadTurboSound, useTurbo, type TurboStatus } from '../turbo';
import { cls, errorMessage } from '../util';
import { cutSegment, decodeAudioFile } from '../voice/soundboard';
import { DECORATIONS, EFFECTS, NAME_FONTS } from './ProfileCard';
import { SoundTrimmer } from './Sounds';

const when = (ts: number) => new Date(ts).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

/** O que o Turbo libera; `kind` conta os itens Turbo daquele tipo (os do app e os cadastrados). */
const PERKS: { kind?: ProfileItemKind; label: string; icon: ReactNode; note?: string }[] = [
  { label: 'Selo Turbo e borda que brilha no seu perfil', icon: <BadgeCheck size={16} />, note: 'todo mundo vê' },
  { label: 'Tema Deadlock para o app inteiro', icon: <Palette size={16} />, note: 'em Aparência e acessibilidade' },
  { label: 'GIF animado no banner', icon: <Film size={16} />, note: 'até 8 MB' },
  { label: 'Espirro do turbo quando você entra na chamada', icon: <Volume2 size={16} />, note: 'a sala toda ouve' },
  { kind: 'effect', label: 'Efeitos animados exclusivos', icon: <Sparkles size={16} /> },
  { kind: 'decoration', label: 'Decorações exclusivas para a foto', icon: <Frame size={16} /> },
  { kind: 'theme', label: 'Temas exclusivos para o cartão', icon: <Brush size={16} /> },
  { kind: 'font', label: 'Fontes para o nome', icon: <Type size={16} /> },
];
const BUILTIN_TURBO: Partial<Record<ProfileItemKind, number>> = {
  effect: EFFECTS.filter((e) => e.turbo).length,
  decoration: DECORATIONS.filter((d) => d.turbo).length,
  font: NAME_FONTS.filter((f) => f.turbo).length,
};

export function TurboPanel() {
  const status = useTurbo((s) => s.status);
  const items = useProfileItems((s) => s.items);
  useEffect(() => {
    void loadTurbo(true);
    void loadProfileItems();
  }, []);
  const count = (kind: ProfileItemKind) =>
    (BUILTIN_TURBO[kind] ?? 0) + items.filter((i) => i.enabled && i.tier === 'turbo' && (i.kind === kind || (kind === 'theme' && i.kind === 'gradient'))).length;

  return (
    <div className="turbo-panel">
      <div className={cls('turbo-hero', status?.active && 'on')}>
        <span className="turbo-mark">
          <Zap size={22} />
        </span>
        <div>
          <h3>Concord Turbo</h3>
          <p>Mais jeitos de deixar o seu perfil com a sua cara.</p>
        </div>
      </div>

      {!status ? (
        <LoaderCircle size={18} className="spin dim" />
      ) : status.active ? (
        <div className="turbo-status on">
          <Zap size={15} /> Você tem Turbo{status.since ? ` desde ${when(status.since)}` : ''}
          {status.grantedBy ? `, dado por ${status.grantedBy}` : ''}
          {status.until ? `, até ${when(status.until)}` : ''}.{status.note ? ` “${status.note}”` : ''}
        </div>
      ) : status.superadmin ? (
        <div className="turbo-status admin">
          <ShieldCheck size={15} /> Como administração, você já usa todos os itens, inclusive os do Turbo.
        </div>
      ) : (
        <div className="turbo-status">
          <Lock size={15} /> Você ainda não tem Turbo. Os itens Turbo aparecem com cadeado em Editar perfil.
        </div>
      )}

      <ul className="turbo-perks">
        {PERKS.map((p) => {
          const n = p.kind ? count(p.kind) : 0;
          return (
            <li key={p.label}>
              {p.icon}
              <span>{p.label}</span>
              <span className="dim">{p.note ?? (n > 0 ? `${n} disponíve${n === 1 ? 'l' : 'is'}` : 'em breve')}</span>
            </li>
          );
        })}
      </ul>

      {status && <TurboSound status={status} />}

      <div className="turbo-buy">
        <button type="button" className="btn primary" disabled title="A assinatura ainda não abriu">
          <Lock size={14} /> Assinar Turbo
        </button>
        <span className="dim">Em breve. Por enquanto o Turbo é dado pela administração.</span>
      </div>
    </div>
  );
}

/** O som de entrada pode ter até 2 s; o arquivo escolhido pode ser maior (recorta-se o trecho). */
const SOUND_MAX_SEC = 2;
const SOURCE_MAX_BYTES = 30 * 1024 * 1024;
const SOURCE_MAX_SEC = 10 * 60;

/** Som de entrada na chamada: ouvir, trocar por um som próprio (até 2 s) ou voltar ao espirro. */
function TurboSound({ status }: { status: TurboStatus }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ name: string; buffer: AudioBuffer } | null>(null);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const can = status.active;

  async function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (f.size > SOURCE_MAX_BYTES) return setError('Arquivo grande demais: escolha um de até 30 MB.');
    setBusy(true);
    try {
      const buffer = await decodeAudioFile(f);
      if (buffer.duration > SOURCE_MAX_SEC) return setError('Áudio longo demais: escolha um de até 10 minutos.');
      setPicked({ name: f.name, buffer });
      setRange([0, Math.min(buffer.duration, SOUND_MAX_SEC)]);
    } catch {
      setError('Não deu para ler este áudio. Use MP3, OGG, WAV, WEBM, M4A ou FLAC.');
    } finally {
      setBusy(false);
    }
  }

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(ok);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      const [start, end] = range;
      // Sempre vai o trecho em WAV (o servidor mede a duração pelo cabeçalho).
      await uploadTurboSound(await cutSegment(picked!.buffer, start, Math.min(end, start + SOUND_MAX_SEC)));
      setPicked(null);
    }, 'Som de entrada trocado.');

  return (
    <section className="turbo-sound">
      <div className="turbo-sound-head">
        <Volume2 size={18} />
        <div>
          <strong>Som de entrada na chamada</strong>
          <span className="dim">
            Quando você entra numa chamada, todo mundo na sala ouve. Agora: {status.sound ? 'o seu som' : 'o espirro do turbo'}.
            {status.sound && !can && ' Ele fica guardado e volta a tocar quando você tiver Turbo.'}
          </span>
        </div>
      </div>
      <div className="turbo-sound-actions">
        <button type="button" className="btn ghost sm" onClick={() => previewTurboSound(status.sound)}>
          <Play size={14} /> Ouvir
        </button>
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
        <button
          type="button"
          className="btn ghost sm"
          disabled={!can || busy}
          title={can ? 'Escolha um áudio; se passar de 2 s, você escolhe o trecho' : 'Só com Turbo'}
          onClick={() => fileRef.current?.click()}
        >
          {can ? <Upload size={14} /> : <Lock size={14} />} Enviar um som (até 2 s)
        </button>
        {status.sound && (
          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(clearTurboSound, 'Voltou o espirro do turbo.')}>
            <RotateCcw size={14} /> Voltar ao espirro
          </button>
        )}
        {busy && <LoaderCircle size={15} className="spin dim" />}
      </div>
      {picked && (
        <div className="turbo-sound-new">
          {picked.buffer.duration > 0.5 ? (
            <SoundTrimmer buffer={picked.buffer} maxSec={SOUND_MAX_SEC} range={range} onChange={setRange} volume={1} />
          ) : (
            <span className="dim small">Som de {picked.buffer.duration.toFixed(1).replace('.', ',')} s.</span>
          )}
          <div className="turbo-sound-actions">
            <span className="dim small truncate">{picked.name}</span>
            <span className="spacer" />
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setPicked(null)}>
              Cancelar
            </button>
            <button type="button" className="btn primary sm" disabled={busy} onClick={() => void save()}>
              Salvar som
            </button>
          </div>
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
    </section>
  );
}

interface TurboMember {
  userId: string;
  username: string;
  displayName: string;
  grantedAt: number;
  /** até quando vale (null: sem prazo) */
  expiresAt: number | null;
  grantedBy: string | null;
  note: string | null;
}

/** Prazos prontos ao dar o Turbo (dias). */
const DAY_PRESETS = [7, 30, 90, 365];
const MAX_DAYS = 3650;
const DAY_MS = 86_400_000;

/** "faltam 12 dias" / "vence hoje" / "venceu". */
function remaining(until: number) {
  const days = Math.ceil((until - Date.now()) / DAY_MS);
  if (until <= Date.now()) return 'venceu';
  return days <= 1 ? 'vence em menos de 1 dia' : `faltam ${days} dias`;
}

export function AdminTurboPanel() {
  const [members, setMembers] = useState<TurboMember[] | null>(null);
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [days, setDays] = useState('30');
  const [forever, setForever] = useState(false);
  const [busy, setBusy] = useState(false);
  const dayCount = Number(days);
  const daysOk = forever || (Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= MAX_DAYS);

  const load = useCallback(() => {
    api<TurboMember[]>('/admin/turbo').then(setMembers, (err) => toast(errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      load();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const grant = () =>
    run(async () => {
      const name = who.trim();
      if (!name) throw new Error('Informe o nome de usuário.');
      if (!daysOk) throw new Error(`O prazo vai de 1 a ${MAX_DAYS} dias.`);
      await api('/admin/turbo', { method: 'POST', body: { username: name, note: note.trim() || null, days: forever ? null : dayCount } });
      setWho('');
      setNote('');
    }, forever ? 'Turbo dado, sem prazo.' : `Turbo dado por ${dayCount} dia${dayCount === 1 ? '' : 's'}.`);

  const revoke = (m: TurboMember) => {
    if (!confirm(`Tirar o Turbo de ${m.displayName} (@${m.username})? O que ela usa de nível Turbo sai do perfil.`)) return;
    void run(() => api(`/admin/turbo/${m.userId}`, { method: 'DELETE' }), 'Turbo tirado.');
  };

  return (
    <div className="admin-games admin-turbo">
      <h3>
        <Zap size={18} /> Turbo
      </h3>
      <p className="field-note">
        A assinatura ainda não abriu: por aqui a administração dá e tira o Turbo. Quem tem usa os itens de nível Turbo na hora; vencido o prazo, o
        Turbo sai sozinho. Dar de novo para quem já tem troca o recado e o prazo (contado de hoje). O Claude também faz isso (“dê Turbo para @fulano
        por 30 dias”).
      </p>
      <form
        className="admin-item-new"
        onSubmit={(e) => {
          e.preventDefault();
          void grant();
        }}
      >
        <input className="admin-search-input" placeholder="Nome de usuário (ex.: @rodrigo)" value={who} maxLength={64} onChange={(e) => setWho(e.target.value)} />
        <input className="admin-search-input" placeholder="Recado (opcional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        <button type="submit" className="btn primary sm" disabled={busy || !who.trim() || !daysOk}>
          <Zap size={14} /> Dar Turbo
        </button>
        <div className="turbo-days" role="group" aria-label="Prazo do Turbo">
          <span className="dim">Prazo:</span>
          <label className={cls('turbo-days-input', forever && 'off')}>
            <input
              type="number"
              min={1}
              max={MAX_DAYS}
              step={1}
              value={days}
              disabled={forever}
              aria-label="Quantos dias"
              onChange={(e) => setDays(e.target.value)}
            />
            dias
          </label>
          {DAY_PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              className={cls('pe-chip', !forever && dayCount === d && 'active')}
              onClick={() => {
                setForever(false);
                setDays(String(d));
              }}
            >
              {d === 365 ? '1 ano' : `${d} dias`}
            </button>
          ))}
          <button type="button" className={cls('pe-chip', forever && 'active')} aria-pressed={forever} onClick={() => setForever((f) => !f)}>
            Sem prazo
          </button>
          {!forever && daysOk && <span className="dim">até {when(Date.now() + dayCount * DAY_MS)}</span>}
        </div>
      </form>
      {!members ? (
        <LoaderCircle size={18} className="spin dim" />
      ) : members.length === 0 ? (
        <p className="dim">Ninguém tem Turbo ainda.</p>
      ) : (
        <ul className="admin-game-list">
          {members.map((m) => (
            <li key={m.userId} className="admin-game">
              <div className="admin-item-row">
                <Zap size={15} className="turbo-icon" />
                <strong>{m.displayName}</strong>
                <span className="dim">@{m.username}</span>
                <span className="dim claude-token-meta">
                  desde {when(m.grantedAt)}
                  {m.expiresAt ? ` · até ${when(m.expiresAt)} (${remaining(m.expiresAt)})` : ' · sem prazo'}
                  {m.grantedBy ? ` · por ${m.grantedBy}` : ''}
                  {m.note ? ` · “${m.note}”` : ''}
                </span>
                <button type="button" className="btn danger sm" disabled={busy} onClick={() => revoke(m)}>
                  Tirar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
