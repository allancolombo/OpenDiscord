import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { setUserAudio, useUserAudio, userAudioOf } from '../voice/userAudio';

/** Slider 0–200% e "Silenciar para mim" de uma pessoa. Só afeta o que eu ouço. */
export function UserVolumeControls({ userId }: { userId: string }) {
  const ua = useUserAudio((s) => userAudioOf(s, userId));
  const pct = Math.round(ua.volume * 100);
  return (
    <div className="user-volume">
      <label className="user-volume-row">
        <span>Volume do usuário</span>
        <span className="dim small">{pct}%</span>
      </label>
      <input
        type="range"
        min={0}
        max={200}
        step={5}
        value={pct}
        aria-label="Volume do usuário"
        onChange={(e) => setUserAudio(userId, { volume: Number(e.target.value) / 100 })}
      />
      <label className="user-volume-check">
        <input type="checkbox" checked={ua.muted} onChange={(e) => setUserAudio(userId, { muted: e.target.checked })} />
        Silenciar para mim
      </label>
      {(pct !== 100 || ua.muted) && (
        <button type="button" className="btn ghost sm" onClick={() => setUserAudio(userId, { volume: 1, muted: false })}>
          Restaurar padrão
        </button>
      )}
    </div>
  );
}

/** Botão do quadro da chamada que abre o ajuste num balão. */
export function TileVolumeButton({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const ua = useUserAudio((s) => userAudioOf(s, userId));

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
      <button
        className="tile-vol-btn"
        onClick={() => setOpen((o) => !o)}
        title="Volume do usuário"
        aria-label="Volume do usuário"
        aria-expanded={open}
      >
        {ua.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
      {open && (
        <div className="tile-vol-pop">
          <UserVolumeControls userId={userId} />
        </div>
      )}
    </div>
  );
}

/** Indicador no nome do quadro: silenciado para mim ou volume ≠ 100%. */
export function UserVolumeBadge({ userId }: { userId: string }) {
  const ua = useUserAudio((s) => userAudioOf(s, userId));
  if (ua.muted) return <VolumeX size={14} aria-label="Silenciado para você" />;
  if (ua.volume !== 1) return <span className="vol-pct">{Math.round(ua.volume * 100)}%</span>;
  return null;
}
