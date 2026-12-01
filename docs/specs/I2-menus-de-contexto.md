# I2 — Menus de contexto

## O que faz
Clique direito (ou toque longo de meio segundo no celular) abre um menu com as ações disponíveis ali. Só aparecem as ações que a pessoa pode fazer.

- **Mensagem**: adicionar reação, responder, editar, fixar/desafixar, copiar texto, copiar link, marcar como não lida, limpar reações, selecionar várias, apagar.
- **Pessoa** (nome ou foto na conversa, lista de membros, quem está no canal de voz): ver perfil, enviar mensagem direta, mencionar (põe `@usuário` na caixa de mensagem), copiar nome de usuário.
- **Canal**: marcar como lido, silenciar/tirar o silêncio, configurações de notificação, convidar, editar, excluir. Canal de voz também tem "Entrar na chamada" e "Abrir a conversa do canal". Categoria: editar e excluir.
- **Servidor** (barra da esquerda): marcar tudo como lido, convidar, silenciar, notificações, configurações do servidor, sair ou excluir.
- Pastas de servidores continuam abrindo a configuração da pasta (S7).

## Comportamento
- O menu fica dentro da tela, fecha com Esc, clique fora, rolagem ou ao redimensionar; setas para cima/baixo navegam.
- Em caixas de texto o clique direito continua sendo o do navegador (colar, corretor). Fora delas, o menu do navegador segue bloqueado.

## Servidor
- `POST /api/channels/:id/ack` aceita corpo sem `messageId`: marca como lido até a mensagem mais nova do canal.

## Código
- `components/ContextMenu.tsx`: `openContextMenu`, `contextMenuProps` (clique direito + toque longo) e `ContextMenuHost`.
- `components/menus.tsx`: o que cada menu oferece (`memberMenu`, `channelMenu`, `serverMenu`).

## Teste
`ui-i2.mjs` (18 verificações); `ui-s7`, `ui-m3`, `ui-m11` e `ui-md5` continuam passando.
