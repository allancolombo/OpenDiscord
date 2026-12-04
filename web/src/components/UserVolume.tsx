import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { audioStore, setUserAudio, userAudioOf, type AudioKind } from '../voice/userAudio';

const LABELS: Record<AudioKind, { volume: string; mute: string; muted: string }> = {
  voice: { volume: 'Volume do usuário', mute: 'Silenciar para mim', muted: 'Silenciado para você' },
  stream: { volume: 'Volume da transmissão', mute: 'Silenciar transmissão', muted: 'Transmissão silenciada para você' },
};

const useAudioOf = (userId: string, kind: AudioKind) => audioStore(kind)((s) => userAudioOf(s, userId));

/**
 * Slider 0–200% e "silenciar" de uma pessoa. Só afeta o que eu ouço.
 * `kind`: a voz da pessoa ou o áudio da transmissão de tela dela (ajustes separados).
 */
export function UserVolumeControls({
  userId,
  kind = 'voice',
  compact,
}: {
  userId: string;
  kind?: AudioKind;
  /** só o slider (no menu de pessoas o "Silenciar" é um item próprio) */
  compact?: boolean;
}) {
  const ua = useAudioOf(userId, kind);
  const pct = Math.round(ua.volume * 100);
  const label = LABELS[kind];
  return (
    <div className="user-volume">
      <label className="user-volume-row">
        <span>{label.volume}</span>
        <span className="dim small">{pct}%</span>
      </label>
      <input
        type="range"
        min={0}
        max={200}
        step={5}
        value={pct}
        aria-label={label.volume}
        onChange={(e) => setUserAudio(userId, { volume: Number(e.target.value) / 100 }, kind)}
      />
      {!compact && <label className="user-volume-check">
        <input type="checkbox" checked={ua.muted} onChange={(e) => setUserAudio(userId, { muted: e.target.checked }, kind)} />
        {label.mute}
      </label>}
      {!compact && (pct !== 100 || ua.muted) && (
        <button type="button" className="btn ghost sm" onClick={() => setUserAudio(userId, { volume: 1, muted: false }, kind)}>
          Restaurar padrão
        </button>
      )}
    </div>
  );
}

/** Botão do quadro da chamada que abre o ajuste num balão. */
export function TileVolumeButton({ userId, kind = 'voice' }: { userId: string; kind?: AudioKind }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const ua = useAudioOf(userId, kind);
  const label = LABELS[kind].volume;

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const stop = (e: MouseEvent) => e.stopPropagation();
  return (
    <div ref={ref} className={`tile-vol${open ? ' open' : ''}`} onClick={stop}>
      <button className="tile-vol-btn" onClick={() => setOpen((o) => !o)} title={label} aria-label={label} aria-expanded={open}>
        {ua.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      {open && (
        <div className="tile-vol-pop">
          <UserVolumeControls userId={userId} kind={kind} />
        </div>
      )}
    </div>
  );
}

/** Indicador no nome do quadro: silenciado para mim ou volume ≠ 100%. */
export function UserVolumeBadge({ userId, kind = 'voice' }: { userId: string; kind?: AudioKind }) {
  const ua = useAudioOf(userId, kind);
  if (ua.muted) return <VolumeX size={14} aria-label={LABELS[kind].muted} />;
  if (ua.volume !== 1) return <span className="vol-pct">{Math.round(ua.volume * 100)}%</span>;
  return null;
}
