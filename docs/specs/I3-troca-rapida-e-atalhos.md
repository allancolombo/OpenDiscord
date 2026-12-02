# I3 — Troca rápida e atalhos

## Troca rápida (Ctrl + K)
- Abre uma busca para pular para qualquer servidor, canal (texto ou voz), conversa direta, grupo ou amigo (abre conversa nova se ainda não houver).
- Sem texto, mostra só o que tem mensagem nova. Com texto, ordena: começa com o termo, contém o termo, servidor/usuário contém o termo; menções e não lidos primeiro no empate. Acentos e maiúsculas não importam.
- Prefixos: `#` canais de texto, `!` canais de voz, `*` servidores, `@` pessoas e conversas.
- Setas escolhem, Enter vai, Esc fecha. Canal de voz pelo atalho entra na chamada.
- Ao abrir, carrega os canais dos servidores ainda não visitados na sessão.

## Atalhos
| Tecla | Ação |
|---|---|
| Ctrl + K | Troca rápida |
| Alt + ↑ / ↓ | Canal anterior / próximo (ordem do menu lateral) |
| Alt + Shift + ↑ / ↓ | Canal não lido anterior / próximo (todos os servidores carregados) |
| Ctrl + Alt + ↑ / ↓ | Servidor anterior / próximo |
| Shift + Esc | Marcar o servidor atual como lido |
| Ctrl + Shift + M | Silenciar / ativar o microfone |
| Ctrl + Shift + D | Ensurdecer |
| Ctrl + F, Ctrl + I, Alt + clique | Já existiam (busca, menções, marcar como não lida) |
| Ctrl + / | Lista dos atalhos |

Com uma janela aberta, só Ctrl+K e Ctrl+/ funcionam.

## Código
`shortcuts.ts` (lista e tratamento global, instalado no `Shell`) e `components/QuickSwitcher.tsx` (modais `quickSwitcher` e `shortcuts`).

## Teste
`ui-i3.mjs` (14 verificações); `ui-n4`, `ui-v3` e `ui-m10` continuam passando.
