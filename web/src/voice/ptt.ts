/**
 * Apertar para falar (V3): escuta a tecla (ou botão do mouse) configurada.
 * No navegador só funciona com a janela do app em foco; ao perder o foco, solta na hora.
 */
import { setPushToTalk } from './engine';
import { useVoice } from './store';

let installed = false;

/** Tecla que digita um caractere dentro de um campo de texto: é digitação, não fala. */
function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  const editable = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  return editable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/** Enquanto a tela de configurar a tecla está aberta, os atalhos ficam pausados. */
let capturing = false;
export const isCapturingKey = () => capturing;
export const setCapturingKey = (on: boolean) => {
  capturing = on;
  if (on) setPushToTalk(false, true);
};

export function installPushToTalk() {
  if (installed) return;
  installed = true;
  const active = () => useVoice.getState().inputMode === 'ptt' && !capturing;

  window.addEventListener(
    'keydown',
    (e) => {
      if (!active() || e.code !== useVoice.getState().pttKey) return;
      if (isTyping(e)) return;
      if (!e.repeat) setPushToTalk(true);
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (active() && e.code === useVoice.getState().pttKey) setPushToTalk(false);
    },
    true,
  );
  // Botões laterais do mouse (4 e 5): e.button 3 e 4.
  window.addEventListener('mousedown', (e) => {
    if (active() && e.button >= 3 && `Mouse${e.button + 1}` === useVoice.getState().pttKey) {
      e.preventDefault(); // não deixa o botão "voltar" do mouse navegar
      setPushToTalk(true);
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (active() && e.button >= 3 && `Mouse${e.button + 1}` === useVoice.getState().pttKey) {
      e.preventDefault();
      setPushToTalk(false);
    }
  });
  window.addEventListener('blur', () => setPushToTalk(false, true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPushToTalk(false, true);
  });
}
