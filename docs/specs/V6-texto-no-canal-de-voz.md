# V6 — Texto no canal de voz

## O que faz
- Todo canal de voz tem uma conversa de texto própria. No topo da tela do canal de voz, o botão **Abrir a conversa do canal** abre a conversa ao lado da chamada (380 px; em telas estreitas ela ocupa a tela e o botão X volta para a chamada).
- A conversa tem tudo dos canais de texto: anexos, menções, reações, respostas, fixar, apagar, filtro automático e modo lento seguem as mesmas permissões.
- Com a conversa fechada, uma mensagem nova acende um ponto vermelho no botão; no menu de canais, o canal de voz fica em destaque (não lido) e mostra as menções, igual a um canal de texto.
- A escolha (aberta ou fechada) fica salva no navegador (`opendiscord.voiceChat`).

## Regras
- Num canal de voz, a conversa só conta como lida com o painel de texto aberto e a aba visível.
- O "digitando…" também funciona no canal de voz.

## Servidor
- `isMessageChannel` passa a aceitar `voice`: as rotas de mensagens, anexos e leitura funcionam em canais de voz.
- As consultas de não lidas incluem canais de voz.

## Teste
`ui-v6.mjs` (11 verificações); `ui-m11`, `ui-n1`, `ui-s6`, `ui-v1` e `ui-d5` continuam passando.
