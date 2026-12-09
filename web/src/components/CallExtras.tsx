/**
 * Peças da chamada para os extras: avisos em cima dos controles (pedido de controle da tela,
 * quem está controlando, sussurro), a camada que captura mouse e teclado ao controlar a tela
 * de alguém, e os selinhos nos quadros.
 */
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Lock, LockOpen, MousePointer2, MousePointerClick, Pencil, X } from 'lucide-react';
import type { Member, VoiceParticipant } from '../types';
import { cls } from '../util';
import { useVoice } from '../voice/store';
import { answerControl, askControl, sendControl, stopControl, useControl } from '../voice/control';
import { clearWhisperTargets, keyLabel, loadWhisperKey, toggleWhisperLock, toggleWhisperTarget } from '../voice/whisper';
import { answerInk, revokeInk, useInk } from '../voice/ink';
import { videoContentRect } from './InkLayer';
import { grantPerf, perfLabel, setSharePerf, usePerf } from '../voice/perf';

const nameOf = (members: Map<string, Member>, participants: VoiceParticipant[], socketId: string) => {
  const p = participants.find((x) => x.socketId === socketId);
  return (p && members.get(p.userId)?.displayName) ?? 'Alguém';
};

/** Avisos em cima dos controles da chamada. */
export function CallPrompts({ participants, members }: { participants: VoiceParticipant[]; members: Map<string, Member> }) {
  const ink = useInk(useShallow((s) => ({ asks: s.asks, allowedViewers: s.allowedViewers })));
  const c = useControl(useShallow((s) => ({ asks: s.asks, controlledBy: s.controlledBy, controlling: s.controlling })));
  const w0 = useVoice(useShallow((s) => ({ targets: s.whisperTargets, active: s.whisperActive, locked: s.whisperLocked })));
  // Lista à parte: o useShallow só compara o primeiro nível (um array novo dentro do objeto travaria a tela).
  const from = useVoice(useShallow((s) => Object.keys(s.whisperFrom)));
  const w = { ...w0, from };
  const askPerf = usePerf((s) => s.state === 'permission' && s.pref !== 'off');
  const granting = usePerf((s) => s.granting);
  const name = (id: string) => nameOf(members, participants, id);
  const userOf = (userId: string) => members.get(userId)?.displayName ?? 'Alguém';
  if (!ink.asks.length && !ink.allowedViewers.length && !c.asks.length && !c.controlledBy && !c.controlling && !w.targets.length && !w.from.length && !askPerf) return null;
  return (
    <div className="call-prompts">
      {ink.asks.map((ask) => (
        <div key={ask.requestId} className="call-prompt ask" role="alertdialog" aria-label="Pedido para desenhar na transmissão">
          <Pencil size={18} />
          <span><strong>{userOf(ask.userId)}</strong> pediu para desenhar na sua transmissão.</span>
          <button type="button" className="btn primary sm" onClick={() => answerInk(ask, true)}>Permitir</button>
          <button type="button" className="btn ghost sm" onClick={() => answerInk(ask, false)}>Recusar</button>
        </div>
      ))}
      {ink.allowedViewers.map((id) => (
        <div key={id} className="call-prompt info" role="status">
          <Pencil size={18} />
          <span><strong>{name(id)}</strong> tem permissão para desenhar na sua transmissão.</span>
          <button type="button" className="btn danger sm" onClick={() => revokeInk(id)}>Revogar permissão</button>
        </div>
      ))}
      {c.asks.map((ask) => (
        <div key={ask.socketId} className="call-prompt ask" role="alertdialog" aria-label="Pedido de controle da tela">
          <MousePointerClick size={18} />
          <span>
            <strong>{userOf(ask.userId)}</strong> pediu para controlar a sua tela (mouse e teclado).
          </span>
          <button type="button" className="btn primary sm" onClick={() => answerControl(ask, true)}>
            Permitir
          </button>
          <button type="button" className="btn ghost sm" onClick={() => answerControl(ask, false)}>
            Recusar
          </button>
        </div>
      ))}
      {c.controlledBy && (
        <div className="call-prompt warn" role="status">
          <MousePointer2 size={18} />
          <span>
            <strong>{name(c.controlledBy)}</strong> está controlando a sua tela.
          </span>
          <button type="button" className="btn danger sm" onClick={stopControl}>
            Parar controle
          </button>
        </div>
      )}
      {c.controlling && (
        <div className="call-prompt info" role="status">
          <MousePointer2 size={18} />
          <span>
            Você está controlando a tela de <strong>{name(c.controlling)}</strong>. Clique na live para usar o mouse e o teclado.
          </span>
          <button type="button" className="btn ghost sm" onClick={stopControl}>
            Soltar controle
          </button>
        </div>
      )}
      {w.targets.length > 0 && (
        <div className={cls('call-prompt whisper', w.active && 'active')} role="status">
          <span className="whisper-emoji" aria-hidden>
            🤫
          </span>
          <span>
            {w.active ? 'Sussurrando para ' : `Segure ${keyLabel(loadWhisperKey())} para sussurrar para `}
            {w.targets.map((id, i) => (
              <span key={id} className="whisper-chip">
                {i > 0 && ', '}
                <strong>{name(id)}</strong>
                <button type="button" onClick={() => toggleWhisperTarget(id)} aria-label={`Tirar ${name(id)} do sussurro`} title="Tirar do sussurro">
                  <X size={11} />
                </button>
              </span>
            ))}
          </span>
          <button
            type="button"
            className={cls('btn sm', w.locked ? 'primary' : 'ghost')}
            onClick={toggleWhisperLock}
            title={w.locked ? 'Destravar (volta a precisar segurar a tecla)' : 'Sussurrar sem segurar a tecla'}
            aria-pressed={w.locked}
          >
            {w.locked ? <Lock size={14} /> : <LockOpen size={14} />} {w.locked ? 'Travado' : 'Travar'}
          </button>
          <button type="button" className="btn ghost sm" onClick={clearWhisperTargets} title="Parar de sussurrar">
            Encerrar
          </button>
        </div>
      )}
      {askPerf && (
        <div className="call-prompt info" role="status">
          <span className="whisper-emoji" aria-hidden>
            📊
          </span>
          <span>
            Mostrar o seu <strong>FPS e ping</strong> para a chamada enquanto joga? O Windows pede uma permissão de administrador, só desta vez.
          </span>
          <button type="button" className="btn primary sm" disabled={granting} onClick={() => void grantPerf()}>
            Permitir
          </button>
          <button type="button" className="btn ghost sm" disabled={granting} onClick={() => setSharePerf(false)}>
            Agora não
          </button>
        </div>
      )}
      {w.from.length > 0 && (
        <div className="call-prompt whisper-in" role="status">
          <span className="whisper-emoji" aria-hidden>
            🤫
          </span>
          <span>
            <strong>{w.from.map(name).join(', ')}</strong> {w.from.length > 1 ? 'estão sussurrando' : 'está sussurrando'} para você.
          </span>
        </div>
      )}
    </div>
  );
}

/** Selinhos extras no quadro: "sussurrando para você" e o botão de pedir controle na live. */
export function TileExtraBadges({ p, kind, isSelf, watching }: { p: VoiceParticipant; kind: string; isSelf: boolean; watching: boolean }) {
  const whisper = useVoice((s) => kind === 'user' && !!s.whisperFrom[p.socketId]);
  const controlling = useControl((s) => s.controlling === p.socketId);
  const someone = useControl((s) => s.controlling !== null);
  if (kind === 'user') {
    return whisper ? (
      <span className="tile-whisper" title="Sussurrando só para você">
        🤫 sussurrando para você
      </span>
    ) : null;
  }
  if (kind !== 'screen' || isSelf || !watching || controlling || someone) return null;
  return (
    <button
      type="button"
      className="tile-unwatch tile-control-ask"
      onClick={(e) => {
        e.stopPropagation();
        askControl(p.socketId);
      }}
      title="Pedir para controlar o mouse e o teclado de quem transmite"
    >
      <MousePointerClick size={14} />
      <span>Pedir controle</span>
    </button>
  );
}

/**
 * Por cima da live de quem me deu o controle: o mouse e o teclado viram gestos na tela dele.
 * Clique na live para começar (o teclado só vai enquanto a live estiver com o foco).
 */
export function ControlLayer({ streamer }: { streamer: string }) {
  const active = useControl((s) => s.controlling === streamer);
  const drawing = useInk((s) => s.drawing === streamer);
  const ref = useRef<HTMLDivElement>(null);
  const keys = useRef(new Set<string>());

  // Perdeu o foco: solta as teclas que estavam apertadas (senão ficariam presas lá).
  const releaseKeys = () => {
    for (const code of keys.current) sendControl({ t: 'key', code, down: false });
    keys.current.clear();
  };
  useEffect(() => () => releaseKeys(), []);
  useEffect(() => {
    if (active) ref.current?.focus();
  }, [active]);

  if (!active) return null;

  const pos = (e: { clientX: number; clientY: number }) => {
    const box = ref.current?.parentElement;
    const r = box ? videoContentRect(box) : null;
    if (!r || !r.width || !r.height) return null;
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || y < 0 || x > 1 || y > 1) return null;
    return { x: Math.round(x * 10_000), y: Math.round(y * 10_000) };
  };

  return (
    <div
      ref={ref}
      className={cls('control-layer', drawing && 'paused')}
      tabIndex={0}
      aria-label="Controlando a tela: use o mouse e o teclado aqui"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerMove={(e: ReactPointerEvent) => {
        const p = pos(e);
        if (p) sendControl({ t: 'move', ...p });
      }}
      onPointerDown={(e: ReactPointerEvent) => {
        e.stopPropagation();
        ref.current?.focus();
        const p = pos(e);
        if (!p || e.button > 2) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        sendControl({ t: 'down', b: e.button, ...p });
      }}
      onPointerUp={(e: ReactPointerEvent) => {
        e.stopPropagation();
        const p = pos(e) ?? { x: 0, y: 0 };
        if (e.button > 2) return;
        sendControl({ t: 'up', b: e.button, ...p });
      }}
      onWheel={(e: ReactWheelEvent) => {
        e.stopPropagation();
        const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        if (dy) sendControl({ t: 'wheel', dy: Math.round(dy) });
      }}
      onKeyDown={(e: ReactKeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.code.startsWith('Meta') || e.code.startsWith('OS')) return;
        keys.current.add(e.code);
        sendControl({ t: 'key', code: e.code, down: true });
      }}
      onKeyUp={(e: ReactKeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        keys.current.delete(e.code);
        sendControl({ t: 'key', code: e.code, down: false });
      }}
      onBlur={releaseKeys}
    />
  );
}

/** FPS e ping de quem está jogando, no quadro da pessoa. */
export function PerfBadge({ socketId, isSelf }: { socketId: string; isSelf: boolean }) {
  const p = usePerf((s) => (isSelf ? s.mine : (s.bySocket[socketId] ?? null)));
  if (!p) return null;
  const label = perfLabel(p);
  if (!label) return null;
  const bad = (p.fps !== null && p.fps < 30) || (p.ping !== null && p.ping > 120);
  return (
    <span className={cls('tile-perf', bad && 'bad')} title="FPS e ping no jogo">
      {label}
    </span>
  );
}
