/**
 * Dificulta o acesso casual às ferramentas do navegador: desativa o menu do
 * clique direito (fora de campos de texto) e os atalhos do DevTools/código-fonte.
 *
 * Isto NÃO é segurança: quem quiser ainda abre o DevTools pelo menu do navegador,
 * desativa o JavaScript ou usa um proxy. Toda regra que importa (permissões,
 * cargos, quem pode o quê) é validada no servidor.
 */

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest('input, textarea, [contenteditable="true"]') !== null);

export function installProtection() {
  document.addEventListener(
    'contextmenu',
    (e) => {
      // Em campos de texto o menu continua (colar, corretor ortográfico).
      if (!isEditable(e.target)) e.preventDefault();
    },
    { capture: true },
  );

  document.addEventListener(
    'keydown',
    (e) => {
      const key = e.key.toLowerCase();
      const ctrlOrCmd = e.ctrlKey || e.metaKey;
      const blocked =
        e.key === 'F12' ||
        // Ctrl+Shift+I / J / C (DevTools, Console, Inspecionar) e Cmd+Option+I / J / C no Mac
        (ctrlOrCmd && (e.shiftKey || e.altKey) && ['i', 'j', 'c'].includes(key)) ||
        // Ctrl+U (ver código-fonte)
        (ctrlOrCmd && key === 'u');
      if (blocked) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true },
  );
}
