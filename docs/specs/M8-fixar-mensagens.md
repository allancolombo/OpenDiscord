# M8 · Fixar mensagens

## Quem pode

- Nova permissão **Fixar mensagens** (bit 23), que também pode ser liberada ou negada canal a canal.
  Quem tem **Gerenciar mensagens** também fixa. Administradores e o dono, sempre.
- Nas conversas privadas, os dois participantes podem fixar.

## Como funciona

- Passe o mouse na mensagem e use o alfinete: **Fixar** ou **Desafixar**. Mensagens fixadas mostram um
  alfinete pequeno ao lado do horário.
- Cada canal tem no máximo **50** mensagens fixadas; ao passar disso, o servidor pede para desafixar alguma.
- O botão de alfinete no cabeçalho do canal abre a lista das fixadas (da mais recente para a mais antiga),
  com autor, data, conteúdo, **Ir para** (rola até a mensagem e a destaca) e, para quem pode, o X para
  desafixar. A lista aberta se atualiza sozinha quando alguém fixa ou desafixa.
- Fixar gera um **aviso no canal**: "Fulano fixou uma mensagem neste canal. Ver as fixadas", com link para
  a mensagem. Desafixar não gera aviso.
- Avisos automáticos não podem ser editados, respondidos nem fixados; quem gerencia mensagens pode apagá-los.
  Eles não tocam som nem geram notificação.
- Fixar e desafixar ficam no registro de auditoria do servidor.

## API

- `GET /api/channels/:id/pins` → mensagens fixadas.
- `PUT /api/channels/:id/pins/:messageId` / `DELETE …` → fixa / desafixa (204).
- Evento `channel:pins` `{ channelId }` quando a lista muda.
- As mensagens ganham `type` (`default` ou `pin`), `pinned` e `pinnedAt`. O aviso de fixação é uma mensagem
  `type: "pin"` cujo `replyTo` aponta para a mensagem fixada.
- Migração 22: `messages.type`, `messages.pinned_at`, `messages.pinned_by`.
