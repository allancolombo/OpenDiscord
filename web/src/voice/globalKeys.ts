/**
 * App desktop: silenciar, ensurdecer e apertar para falar também com outro programa em foco (ex.:
 * dentro do jogo). A página manda as teclas escolhidas ao app (hotkeys.rs), que observa o teclado do
 * Windows sem prender a tecla e avisa aqui quando elas são apertadas e soltas. Com o Concord em
 * foco, quem trata é a própria página (shortcuts.ts e ptt.ts), como no navegador.
 */
import { desktopInvoke, desktopOverlay, isDesktopApp } from '../components/DesktopApp';
import { comboFor, useShortcutBindings } from '../shortcuts';
import { setPushToTalk, toggleDeafen, toggleMute } from './engine';
import { isCapturingKey } from './ptt';
import { useVoice } from './store';
import { loadWhisperKey, setWhisperKey } from './whisper';

type GlobalKey = { id: 'toggleMute' | 'toggleDeafen' | 'overlayEdit' | 'ptt' | 'whisper'; combo: string; hold: boolean };

function wantedKeys(): GlobalKey[] {
  const v = useVoice.getState();
  const keys: GlobalKey[] = [];
  for (const id of ['toggleMute', 'toggleDeafen', 'overlayEdit'] as const) {
    const combo = comboFor(id);
    if (combo) keys.push({ id, combo, hold: false });
  }
  if (v.inputMode === 'ptt' && v.pttKey) keys.push({ id: 'ptt', combo: v.pttKey, hold: true });
  // Sussurro: a tecla só vale com alguém escolhido (para não prender uma letra à toa no jogo).
  if (v.whisperTargets.length) keys.push({ id: 'whisper', combo: loadWhisperKey(), hold: true });
  return keys;
}

/** Só no app desktop. Devolve o "parar". */
export function syncGlobalKeys(): () => void {
  if (!isDesktopApp()) return () => {};
  const w = window as unknown as { __concordGlobalKey?: (id: string, down: boolean) => void };
  w.__concordGlobalKey = (id, down) => {
    if (isCapturingKey()) return;
    const v = useVoice.getState();
    if (id === 'whisper') {
      if (v.status !== 'idle') setWhisperKey(down);
    } else if (id === 'ptt') {
      if (v.inputMode === 'ptt' && v.status !== 'idle') setPushToTalk(down);
    } else if (down) {
      if (id === 'toggleMute') void toggleMute();
      else if (id === 'toggleDeafen') toggleDeafen();
      else if (id === 'overlayEdit') desktopOverlay.edit().catch(() => {});
    }
  };
  let last = '';
  const send = () => {
    const keys = wantedKeys();
    const json = JSON.stringify(keys);
    if (json === last) return;
    last = json;
    // Versões antigas do app não têm o comando: ignora.
    desktopInvoke('set_global_keys', { keys }).catch(() => {});
  };
  const offVoice = useVoice.subscribe(send);
  const offKeys = useShortcutBindings.subscribe(send);
  send();
  return () => {
    offVoice();
    offKeys();
    delete w.__concordGlobalKey;
    desktopInvoke('set_global_keys', { keys: [] }).catch(() => {});
  };
}
