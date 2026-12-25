/**
 * Atualização automática: a cada conexão o servidor diz qual versão do app ele entrega
 * (server/src/webBuild.ts). Se não é a desta página, o app recarrega sozinho, no mesmo canal e com o que
 * a pessoa estava escrevendo. Numa chamada, espera ela sair; no meio de uma janela, de um texto ou de um
 * envio, espera um pouco.
 */
import { create } from 'zustand';
import { keepDrafts } from './drafts';
import { useSending } from './sending';
import { useApp } from './state';
import { useVoice } from './voice/store';

/** null: nada a atualizar. `call`: esperando a chamada acabar. */
export const useUpdate = create<{ waiting: null | 'soon' | 'call' }>(() => ({ waiting: null }));

const TRIED_KEY = 'opendiscord.updatedTo';
/** Sem tecla nem clique por este tempo, dá para recarregar sem atrapalhar. */
const QUIET = 8_000;
/** Fora de chamada, ninguém segura a atualização por mais que isto. */
const LONGEST = 3 * 60_000;
/** Depois de um deploy todo mundo reconecta junto: cada um recarrega num momento. */
const SPREAD = 12_000;

const mine = /\/assets\/(index-[\w-]+\.js)$/.exec(document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.src ?? '')?.[1];

let target: string | null = null;
let lastInput = 0;

const inCall = () => useVoice.getState().status !== 'idle';

/** Algo se perderia ao recarregar agora (o texto da conversa não: ele é guardado). */
function busy() {
  const s = useApp.getState();
  if (s.modal || useSending.getState().list.length || Object.values(s.pendingFiles).some((f) => f.length)) return true;
  const el = document.activeElement;
  return (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !el.closest('.composer') && !!el.value;
}

export function updateNow() {
  if (!target) return;
  try {
    sessionStorage.setItem(TRIED_KEY, target);
  } catch {
    return; // Sem como lembrar que já tentou, recarregar sozinho poderia virar um ciclo.
  }
  keepDrafts();
  const s = useApp.getState();
  const channel = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
  const place = s.activeServerId ? `/?abrir=${encodeURIComponent(channel ? `${s.activeServerId}:${channel}` : s.activeServerId)}` : '/';
  window.location.replace(place);
}

/** O servidor disse qual versão entrega. */
export function checkBuild(build: string | null | undefined) {
  if (!mine || !build || build === mine || target) return;
  try {
    // Já recarregou por causa desta versão e a página continua outra (cópia velha no caminho): não insiste.
    if (sessionStorage.getItem(TRIED_KEY) === build) return;
  } catch {
    return;
  }
  target = build;
  // Dá tempo de ver o aviso, e de quem está no meio de uma frase terminar.
  lastInput = Date.now();
  const note = () => (lastInput = Date.now());
  for (const type of ['keydown', 'pointerdown', 'wheel']) window.addEventListener(type, note, { capture: true, passive: true });
  let free = Date.now() + Math.random() * SPREAD;
  let waited = 0;
  let before = Date.now();
  const tick = () => {
    const now = Date.now();
    if (inCall()) {
      useUpdate.setState({ waiting: 'call' });
      // Saiu da chamada: respira um pouco antes de recarregar.
      free = Math.max(free, now + 3000);
    } else {
      useUpdate.setState({ waiting: 'soon' });
      waited += now - before;
      const quiet = document.hidden || now - lastInput > QUIET;
      if (now >= free && useApp.getState().connected && ((quiet && !busy()) || waited > LONGEST)) updateNow();
    }
    before = now;
  };
  tick();
  window.setInterval(tick, 1000);
}
