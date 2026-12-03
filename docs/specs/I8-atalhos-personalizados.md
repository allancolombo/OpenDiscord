# I8: trocar a tecla dos atalhos

## Comportamento
- Na lista de atalhos (Ctrl + / ou "Ver e trocar os atalhos" na troca rápida), clicar num atalho entra no modo de gravar: a próxima combinação apertada vira o novo atalho.
- Esc cancela; Backspace (ou Delete) desliga o atalho.
- Uma tecla sozinha é recusada (atrapalharia a digitação): precisa de Ctrl ou Alt, ou ser F1–F12. Shift + Esc continua valendo.
- Se a combinação já é usada por outra ação, aparece o aviso dizendo qual, e nada muda.
- Atalhos trocados mostram "Padrão" para voltar à tecla original; "Voltar todos os atalhos ao padrão" desfaz tudo.
- As escolhas ficam salvas no navegador (`opendiscord.shortcuts`, só o que difere do padrão) e valem depois de recarregar.
- Ações: troca rápida, canal anterior/próximo, não lido anterior/próximo, servidor anterior/próximo, marcar servidor como lido, microfone, ensurdecer, buscar, menções, lista de atalhos e aparência. "Alt + clique na mensagem" segue fixo.
- Letras e números são reconhecidos pela posição da tecla (funciona igual em teclados ABNT e US).

## Implementação
- `web/src/shortcuts.ts`: `SHORTCUT_DEFS` (id, combinação padrão, descrição), store `useShortcutBindings`, `comboFromEvent`, `comboProblem`, `formatCombo`, `matchesShortcut`, `setShortcut`/`resetShortcut`/`resetAllShortcuts`. `installShortcuts` passa a disparar pelas combinações salvas. Durante a gravação nenhum atalho dispara.
- `Search.tsx` e `Inbox.tsx` usam `matchesShortcut` para Ctrl+F e Ctrl+I.
- `components/QuickSwitcher.tsx`: `ShortcutsModal` com edição.

## Teste
`tests/ui-keys.mjs`.
