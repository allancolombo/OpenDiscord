/**
 * Sussurro: falar só com uma pessoa (ou um grupinho) sem sair da chamada.
 *
 * Escolho com quem sussurrar pelo menu da pessoa ("Sussurrar para…"). Enquanto seguro a tecla do
 * sussurro (ou deixo o botão travado), o microfone só chega a essas pessoas: no LiveKit, o servidor
 * de mídia deixa só elas receberem a minha voz; no P2P, a voz só vai pelas conexões delas. Elas
 * veem um aviso "sussurrando para você". Funciona também no modo apertar para falar (a tecla do
 * sussurro abre o microfone).
 */
import type { Socket } from 'socket.io-client';
import { getSocket } from '../socket';
import { playSound } from '../sounds';
import { toast } from '../state';
import { readLocal, writeLocal } from '../util';
import { useVoice } from './store';
import { refreshMic } from './engine';
import * as lk from './lk';
import * as p2p from './p2p';

const KEY_STORAGE = 'opendiscord.whisperKey';
/** Tecla padrão do sussurro (dá para trocar no aviso do sussurro). */
export const DEFAULT_WHISPER_KEY = 'KeyV';

export const loadWhisperKey = () => readLocal(KEY_STORAGE) || DEFAULT_WHISPER_KEY;
export function saveWhisperKey(code: string) {
  writeLocal(KEY_STORAGE, code);
}

let keyHeld = false;
let sentTargets: string[] = [];

const state = () => useVoice.getState();

/** Liga ou desliga uma pessoa da lista do sussurro. */
export function toggleWhisperTarget(socketId: string) {
  const cur = state().whisperTargets;
  const next = cur.includes(socketId) ? cur.filter((x) => x !== socketId) : [...cur, socketId];
  useVoice.setState({ whisperTargets: next });
  if (!cur.includes(socketId) && next.length === 1) {
    toast(`🤫 Segure ${keyLabel(loadWhisperKey())} (ou trave o botão do sussurro) para falar só com quem você escolheu.`);
  }
  apply();
}

export function clearWhisperTargets() {
  useVoice.setState({ whisperTargets: [], whisperLocked: false });
  apply();
}

/** Tecla do sussurro apertada/solta (no app ou pelos atalhos globais do app desktop). */
export function setWhisperKey(down: boolean) {
  if (keyHeld === down) return;
  keyHeld = down;
  apply();
}

/** Trava o sussurro ligado (sem precisar segurar a tecla). */
export function toggleWhisperLock() {
  useVoice.setState((s) => ({ whisperLocked: !s.whisperLocked }));
  apply();
}

/** Aplica o estado atual: quem recebe o microfone e o aviso para as pessoas escolhidas. */
function apply() {
  const s = state();
  const targets = s.whisperTargets.filter((id) => id !== s.selfId);
  const active = s.status === 'connected' && targets.length > 0 && (keyHeld || s.whisperLocked);
  const was = s.whisperActive;
  if (active && (s.muted || s.deafened || s.serverMuted || s.serverDeafened)) {
    if (!was && keyHeld) toast('Você está silenciado: ative o microfone para sussurrar.');
  }
  useVoice.setState({ whisperActive: active });
  if (active) {
    if (p2p.active()) p2p.setMicOnlyFor(targets);
    else void lk.setWhisper(targets);
  } else if (was) {
    if (p2p.active()) p2p.setMicOnlyFor(null);
    else void lk.setWhisper(null);
  }
  refreshMic();
  // Avisa quem entrou e quem saiu da conversa sussurrada.
  const now = active ? targets : [];
  const stopped = sentTargets.filter((id) => !now.includes(id));
  const started = now.filter((id) => !sentTargets.includes(id));
  const socket = getSocket();
  if (stopped.length) socket?.emit('voice:whisper', { targets: stopped, on: false });
  if (started.length) socket?.emit('voice:whisper', { targets: started, on: true });
  sentTargets = now;
  if (active !== was && s.status === 'connected') playSound(active ? 'pttOn' : 'pttOff');
}

/** Saiu da chamada: tudo volta ao normal. */
export function whisperCleanup() {
  keyHeld = false;
  sentTargets = [];
  void lk.setWhisper(null);
  p2p.setMicOnlyFor(null);
}

export function keyLabel(code: string) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Mouse')) return `botão ${code.slice(5)} do mouse`;
  return code;
}

export function attachWhisperSocket(socket: Socket) {
  socket.on('voice:whisper', ({ from, on }: { from: string; userId: string; on: boolean }) => {
    if (state().status !== 'connected' || !from) return;
    useVoice.setState((s) => {
      const next = { ...s.whisperFrom };
      if (on) next[from] = true;
      else delete next[from];
      return { whisperFrom: next };
    });
  });
  socket.on('voice:peer-left', ({ socketId }: { socketId: string }) => {
    const s = state();
    if (!s.whisperTargets.includes(socketId) && !s.whisperFrom[socketId]) return;
    const whisperFrom = { ...s.whisperFrom };
    delete whisperFrom[socketId];
    useVoice.setState({ whisperTargets: s.whisperTargets.filter((x) => x !== socketId), whisperFrom });
    sentTargets = sentTargets.filter((x) => x !== socketId);
    apply();
  });

  // Tecla do sussurro dentro do app (fora de campos de texto).
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
  };
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.code !== loadWhisperKey() || typing(e) || !state().whisperTargets.length) return;
    setWhisperKey(true);
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === loadWhisperKey()) setWhisperKey(false);
  });
  window.addEventListener('blur', () => setWhisperKey(false));
}
