# D3 · Bloquear pessoa

## Como bloquear

No cartão de alguém (clicando no nome), botão **Bloquear**, com confirmação. Para desfazer: **Desbloquear** no
mesmo cartão ou na aba **Bloqueados** da lista de amigos (a aba aparece quando há alguém bloqueado).

## O que muda

- A amizade e os pedidos pendentes entre os dois são desfeitos.
- A pessoa bloqueada não consegue mandar pedido de amizade nem mensagem direta para quem bloqueou, nem abrir
  conversa nova. Quem bloqueou também não manda mensagem direta enquanto o bloqueio valer (a caixa de mensagem
  explica o motivo).
- Nos servidores, as mensagens de quem foi bloqueado aparecem **recolhidas**: um aviso "N mensagens
  bloqueadas" por bloco de mensagens seguidas, com **Mostrar** e **Ocultar**. Elas não tocam som nem notificam.
- A pessoa bloqueada **não é avisada**: para ela, a amizade simplesmente some, e as tentativas de contato
  recebem uma mensagem genérica.
- Bloquear não afeta o que a pessoa faz nos servidores (ela continua escrevendo nos canais).

## API

- `POST /api/me/relationships/:userId/block` → `{ user, kind: 'blocked', since }`
- `DELETE /api/me/relationships/:userId` → desbloquear (mesma rota de desfazer amizade)
- A lista `GET /api/me/relationships` traz os bloqueados com `kind: 'blocked'`. Usa a tabela do D2.
