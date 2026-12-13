import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import { Eye, Zap } from 'lucide-react';
import { getSocket } from '../socket';
import { api } from '../api';
import { errorMessage } from '../util';
import { toast, useApp } from '../state';
import { isDoNotDisturb } from '../presence';
import { useSounds } from '../sounds';

/**
 * Chamar a atenção nas conversas privadas, como no antigo MSN: cutucar (tremer a tela), o gordão
 * dançando e chuvas de emoji. O servidor só repassa (evento `nudge`); nada fica gravado.
 */
export type NudgeKind = 'nudge' | 'gordao' | 'kiss' | 'hearts' | 'laugh';

export const NUDGE_OPTIONS: { kind: NudgeKind; emoji: string; label: string; verb: string }[] = [
  { kind: 'nudge', emoji: '👉', label: 'Cutucar (tremer a tela)', verb: 'cutucou você!' },
  { kind: 'gordao', emoji: '🕺', label: 'Mandar o gordão dançando', verb: 'mandou o gordão dançar na sua tela!' },
  { kind: 'kiss', emoji: '💋', label: 'Chuva de beijos', verb: 'mandou beijos!' },
  { kind: 'hearts', emoji: '💖', label: 'Chuva de corações', verb: 'mandou corações!' },
  { kind: 'laugh', emoji: '😂', label: 'Chuva de risadas', verb: 'está rindo muito!' },
];

interface Effect {
  id: number;
  kind: NudgeKind;
}

/** `enabled`: o superadmin pode desligar para todo mundo (evento `features` do servidor). */
const useNudges = create<{ effects: Effect[]; enabled: boolean }>(() => ({ effects: [], enabled: true }));
export const setNudgeFeature = (enabled: boolean) => useNudges.setState({ enabled });
let nextId = 1;

const DURATION: Record<NudgeKind, number> = { nudge: 900, gordao: 5200, kiss: 3800, hearts: 3800, laugh: 3800 };

/** Toca o efeito na tela. `from` é o nome de quem mandou (null quando fui eu). */
export function playNudge(kind: NudgeKind, from: string | null) {
  const opt = NUDGE_OPTIONS.find((o) => o.kind === kind);
  if (!opt) return;
  const quiet = from !== null && isDoNotDisturb();
  if (from !== null) toast(`${opt.emoji} ${from} ${opt.verb}`);
  if (quiet) return;
  if (kind === 'nudge') shakeScreen();
  buzz(kind);
  const id = nextId++;
  useNudges.setState((s) => ({ effects: [...s.effects.slice(-3), { id, kind }] }));
  window.setTimeout(() => useNudges.setState((s) => ({ effects: s.effects.filter((e) => e.id !== id) })), DURATION[kind]);
}

/** Evento recebido do servidor. */
export function receiveNudge({ channelId, userId, kind }: { channelId: string; userId: string; kind: NudgeKind }) {
  const dm = useApp.getState().dms.find((d) => d.id === channelId);
  const user = dm?.recipient.id === userId ? dm.recipient : null;
  const name = user ? user.displayName || user.username : 'Alguém';
  playNudge(kind, name);
}

export function sendNudge(channelId: string, kind: NudgeKind) {
  const socket = getSocket();
  if (!socket) return toast('Sem conexão com o servidor.');
  socket.emit('nudge', { channelId, kind }, (res: { ok?: boolean; error?: string } | undefined) => {
    if (res?.ok) playNudge(kind, null);
    else toast(res?.error ?? 'Não deu para chamar a atenção agora.');
  });
}

function shakeScreen() {
  const root = document.documentElement;
  root.classList.remove('nudge-shake');
  void root.offsetWidth; // reinicia a animação se vier outra cutucada em seguida
  root.classList.add('nudge-shake');
  window.setTimeout(() => root.classList.remove('nudge-shake'), 900);
}

let audio: AudioContext | null = null;

/**
 * Um som sintetizado para cada efeito, feito na hora (sem arquivos). Segue o volume das
 * configurações de som; com os sons desligados, só o efeito visual aparece.
 */
function buzz(kind: NudgeKind) {
  const { enabled, volume, defaultSounds } = useSounds.getState();
  if (!enabled || !defaultSounds || volume <= 0) return;
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    if (ctx.state === 'suspended') void ctx.resume();
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(ctx.destination);
    SOUNDS[kind](ctx, out, ctx.currentTime + 0.02);
  } catch {
    // sem áudio, só o efeito visual
  }
}

type Synth = (ctx: AudioContext, out: AudioNode, t: number) => void;

/** Uma nota com ataque e queda suaves. */
function tone(ctx: AudioContext, out: AudioNode, t: number, freq: number, len: number, type: OscillatorType, peak: number, glideTo?: number) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + len + 0.02);
  return osc;
}

/** Ruído branco filtrado (estalos, chimbal, beijo). */
function noise(ctx: AudioContext, out: AudioNode, t: number, len: number, filter: BiquadFilterType, freq: number, peak: number, q = 1) {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(f).connect(g).connect(out);
  src.start(t);
}

/** Bumbo: seno que despenca de tom. */
function kick(ctx: AudioContext, out: AudioNode, t: number) {
  tone(ctx, out, t, 140, 0.22, 'sine', 0.5, 45);
}

const SOUNDS: Record<NudgeKind, Synth> = {
  // Cutucar: celular vibrando em cima da mesa, três trancos fortes.
  nudge(ctx, out, t) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.connect(out);
    for (let i = 0; i < 3; i++) {
      const start = t + i * 0.24;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(95, start);
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.type = 'square';
      lfo.frequency.value = 32;
      depth.gain.value = 0.5;
      lfo.connect(depth).connect(g.gain);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.5, start + 0.015);
      g.gain.setValueAtTime(0.5, start + 0.14);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.19);
      osc.connect(g).connect(lp);
      osc.start(start);
      lfo.start(start);
      osc.stop(start + 0.2);
      lfo.stop(start + 0.2);
      noise(ctx, out, start, 0.05, 'bandpass', 2400, 0.25, 3); // a "batida" na mesa
    }
  },

  // Gordão: uma batidinha de discoteca de dois compassos, com baixo, chimbal e melodia.
  gordao(ctx, out, t) {
    const beat = 0.2;
    const bass = [110, 110, 165, 110, 147, 147, 131, 165];
    const melody = [440, 0, 523, 494, 440, 0, 392, 440, 523, 0, 587, 523, 494, 440, 392, 440];
    for (let i = 0; i < 16; i++) {
      const at = t + i * beat;
      if (i % 2 === 0) kick(ctx, out, at);
      else noise(ctx, out, at, 0.05, 'highpass', 7000, 0.18);
      if (i % 2 === 0) tone(ctx, out, at, bass[(i / 2) % bass.length], beat * 1.8, 'square', 0.12);
      if (melody[i]) tone(ctx, out, at, melody[i], beat * 0.9, 'triangle', 0.18);
    }
    // final com um "tchã!"
    const end = t + 16 * beat;
    for (const f of [440, 554, 659, 880]) tone(ctx, out, end, f, 0.6, 'sawtooth', 0.06);
    kick(ctx, out, end);
  },

  // Beijo: o "mmm" subindo e o estalo do "muá".
  kiss(ctx, out, t) {
    tone(ctx, out, t, 300, 0.28, 'sine', 0.2, 520);
    noise(ctx, out, t + 0.26, 0.06, 'bandpass', 1800, 0.6, 2);
    tone(ctx, out, t + 0.26, 1400, 0.08, 'sine', 0.25, 600);
    // o segundo beijo, mais curto
    tone(ctx, out, t + 0.5, 340, 0.18, 'sine', 0.15, 560);
    noise(ctx, out, t + 0.66, 0.05, 'bandpass', 2000, 0.5, 2);
    tone(ctx, out, t + 0.66, 1500, 0.07, 'sine', 0.2, 650);
  },

  // Corações: arpejo de sininhos subindo, com brilho.
  hearts(ctx, out, t) {
    const notes = [523, 659, 784, 1047, 1319, 1568];
    notes.forEach((f, i) => {
      const at = t + i * 0.09;
      tone(ctx, out, at, f, 0.9, 'sine', 0.16);
      tone(ctx, out, at, f * 2.01, 0.5, 'sine', 0.05); // harmônico de sino
    });
    for (let i = 0; i < 6; i++) tone(ctx, out, t + 0.55 + i * 0.07, 2000 + Math.random() * 1500, 0.15, 'sine', 0.04);
  },

  // Risada: "rá rá rá rá" descendo, com voz de desenho animado.
  laugh(ctx, out, t) {
    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.value = 900;
    formant.Q.value = 4;
    const formant2 = ctx.createBiquadFilter();
    formant2.type = 'bandpass';
    formant2.frequency.value = 1500;
    formant2.Q.value = 6;
    formant.connect(out);
    formant2.connect(out);
    const pitches = [420, 400, 370, 340, 310, 290];
    pitches.forEach((p, i) => {
      const at = t + i * 0.17;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(p * 1.08, at);
      osc.frequency.exponentialRampToValueAtTime(p * 0.9, at + 0.12);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.9, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.13);
      osc.connect(g);
      g.connect(formant);
      g.connect(formant2);
      osc.start(at);
      osc.stop(at + 0.15);
      noise(ctx, out, at, 0.04, 'highpass', 3000, 0.08); // o "h" do "rá"
    });
  },
};

/** Camada dos efeitos, por cima de tudo. Fica montada no App. */
export function NudgeLayer() {
  const effects = useNudges((s) => s.effects);
  if (!effects.length) return null;
  return (
    <div className="nudge-layer" aria-hidden>
      {effects.map((e) =>
        e.kind === 'gordao' ? <Gordao key={e.id} /> : e.kind === 'nudge' ? null : <Rain key={e.id} kind={e.kind} />,
      )}
    </div>
  );
}

const RAIN_EMOJI: Record<string, string[]> = {
  kiss: ['💋', '😘', '💋', '😚'],
  hearts: ['💖', '💕', '❤️', '💗', '💘'],
  laugh: ['😂', '🤣', '😆', '😹'],
};

function Rain({ kind }: { kind: NudgeKind }) {
  const [drops] = useState(() =>
    Array.from({ length: 32 }, (_, i) => ({
      i,
      emoji: RAIN_EMOJI[kind][i % RAIN_EMOJI[kind].length],
      left: Math.random() * 100,
      delay: Math.random() * 1.6,
      size: 22 + Math.random() * 26,
      spin: (Math.random() - 0.5) * 120,
    })),
  );
  return (
    <>
      {drops.map((d) => (
        <span
          key={d.i}
          className="nudge-drop"
          style={{ left: `${d.left}%`, animationDelay: `${d.delay}s`, fontSize: d.size, '--spin': `${d.spin}deg` } as CSSProperties}
        >
          {d.emoji}
        </span>
      ))}
    </>
  );
}

/** O gordão: um bonequinho gorducho desenhado aqui, que atravessa a tela dançando. */
function Gordao() {
  return (
    <div className="nudge-gordao">
      <svg viewBox="0 0 120 160" width="180" height="240">
        <g className="gordao-body">
          {/* braços */}
          <path className="gordao-arm-l" d="M28 78 Q8 60 14 38" stroke="#f2c29b" strokeWidth="11" strokeLinecap="round" fill="none" />
          <path className="gordao-arm-r" d="M92 78 Q112 60 106 38" stroke="#f2c29b" strokeWidth="11" strokeLinecap="round" fill="none" />
          {/* pernas */}
          <rect className="gordao-leg-l" x="38" y="122" width="16" height="30" rx="7" fill="#2f4a8a" />
          <rect className="gordao-leg-r" x="66" y="122" width="16" height="30" rx="7" fill="#2f4a8a" />
          {/* barriga com camiseta */}
          <ellipse cx="60" cy="98" rx="38" ry="34" fill="#e8463a" />
          <ellipse cx="60" cy="108" rx="9" ry="5" fill="#c4352b" />
          <path d="M28 120 Q60 136 92 120 L90 128 Q60 142 30 128 Z" fill="#2f4a8a" />
          {/* cabeça */}
          <circle cx="60" cy="44" r="24" fill="#f2c29b" />
          <path d="M38 38 Q42 18 60 18 Q80 18 82 38 Q72 28 60 30 Q48 28 38 38 Z" fill="#3b2a1e" />
          <rect x="44" y="38" width="13" height="8" rx="3" fill="#111" />
          <rect x="63" y="38" width="13" height="8" rx="3" fill="#111" />
          <rect x="56" y="40" width="8" height="2" fill="#111" />
          <path d="M50 54 Q60 62 70 54" stroke="#7a3b2a" strokeWidth="3" fill="none" strokeLinecap="round" />
          <circle cx="44" cy="54" r="3.5" fill="#f19c8f" />
          <circle cx="76" cy="54" r="3.5" fill="#f19c8f" />
        </g>
      </svg>
      <span className="gordao-notes">♪ ♫ ♪</span>
    </div>
  );
}

/** Botão do campo de mensagem nas conversas privadas. */
export function NudgeButton({ channelId }: { channelId: string }) {
  const enabled = useNudges((s) => s.enabled);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (!enabled) return null;
  return (
    <div className="nudge-wrap" ref={ref}>
      <button
        type="button"
        className={open ? 'composer-btn active' : 'composer-btn'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        title="Chamar a atenção"
        aria-label="Chamar a atenção"
        aria-expanded={open}
      >
        <Zap size={22} />
      </button>
      {open && (
        <div className="nudge-menu" role="menu">
          {NUDGE_OPTIONS.map((o) => (
            <div key={o.kind} className="nudge-item">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  sendNudge(channelId, o.kind);
                }}
              >
                <span className="nudge-emoji">{o.emoji}</span>
                {o.label}
              </button>
              <button
                type="button"
                className="nudge-preview"
                title="Ver como fica (só na sua tela)"
                aria-label={`Ver como fica: ${o.label}`}
                onClick={() => playNudge(o.kind, 'Prévia:')}
              >
                <Eye size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Configurações > sons: testa cada efeito na própria tela, sem mandar para ninguém. */
export function NudgePreviewRow() {
  const enabled = useNudges((s) => s.enabled);
  if (!enabled) return null;
  return (
    <div className="nudge-test">
      <strong>Chamar a atenção (estilo MSN)</strong>
      <small>Veja na sua tela como cada efeito chega para a outra pessoa. Nada é enviado.</small>
      <div className="nudge-test-buttons">
        {NUDGE_OPTIONS.map((o) => (
          <button key={o.kind} type="button" className="nudge-test-btn" onClick={() => playNudge(o.kind, 'Prévia:')}>
            {o.emoji} {o.label.replace(/ \(.*\)/, '')}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Configurações > Recursos (só superadmin): liga e desliga o "chamar a atenção" para todo mundo. */
export function AdminFeaturesPanel() {
  const enabled = useNudges((s) => s.enabled);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ nudge: boolean }>('/admin/features')
      .then((r) => setNudgeFeature(r.nudge))
      .catch(() => {});
  }, []);
  async function toggle(on: boolean) {
    setBusy(true);
    try {
      const r = await api<{ nudge: boolean }>('/admin/features', { method: 'PUT', body: { nudge: on } });
      setNudgeFeature(r.nudge);
      toast(r.nudge ? 'Chamar a atenção ligado para todo mundo.' : 'Chamar a atenção desligado para todo mundo.');
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
    <InviteOnlySwitch />
    <div className="switch-row">
      <input id="feature-nudge" type="checkbox" checked={enabled} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
      <label htmlFor="feature-nudge">
        <strong>Chamar a atenção (estilo MSN)</strong>
        <small>
          Cutucar, gordão dançando e chuvas de emoji nas conversas privadas. Desligado, o botão de raio some para todo mundo
          e o servidor recusa os pedidos.
        </small>
      </label>
    </div>
    </>
  );
}

/** Cadastro só por convite: ligado, ninguém cria conta sem um convite. */
function InviteOnlySwitch() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ inviteOnly: boolean }>('/admin/features')
      .then((r) => setOn(r.inviteOnly))
      .catch(() => {});
  }, []);
  async function toggle(v: boolean) {
    setBusy(true);
    try {
      const r = await api<{ inviteOnly: boolean }>('/admin/features', { method: 'PUT', body: { inviteOnly: v } });
      setOn(r.inviteOnly);
      toast(r.inviteOnly ? 'Agora só entra quem tem convite.' : 'Cadastro aberto para todo mundo.');
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="switch-row">
      <input id="feature-invite-only" type="checkbox" checked={!!on} disabled={busy || on === null} onChange={(e) => void toggle(e.target.checked)} />
      <label htmlFor="feature-invite-only">
        <strong>Cadastro só por convite</strong>
        <small>
          Ligado, só cria conta quem tem um código de convite (ou um convite para o e-mail do Google/GitHub). Cada pessoa tem
          um saldo de convites que diminui a cada nível; o superadmin não tem limite.
        </small>
      </label>
    </div>
  );
}
