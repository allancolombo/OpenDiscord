# D6 · Privacidade de contato

Cada pessoa escolhe quem pode mandar mensagem direta e pedido de amizade. Fica em **Conta e segurança ›
Privacidade** (a mudança aparece na hora e é salva em seguida).

## Mensagem direta

- **Amigos e membros dos meus servidores** (padrão, como era antes) ou **Só amigos**.
- Com "só amigos", quem não é amigo não consegue abrir conversa, mandar mensagem numa conversa antiga nem ligar
  (403 com mensagem clara). Grupos (D4) não mudam: só amigos entram neles de qualquer forma.
- **Separar mensagens de quem não é amigo** (desligado por padrão, para não mudar nada para quem já usa):
  - A primeira mensagem de alguém que não é amigo, numa conversa em que você ainda não escreveu, vira uma
    **solicitação**: aparece em "Solicitações — N" no início, fora da lista normal, sem contador nem notificação.
  - Ao abrir, um aviso oferece **Aceitar**, **Ignorar** (fecha a conversa; volta como solicitação se a pessoa
    escrever de novo) e **Bloquear**.
  - Responder também aceita. Depois de aceita, a conversa se comporta como qualquer outra.

## Pedido de amizade

- **Qualquer pessoa** (padrão). Desligando, dá para escolher **Amigos de amigos** e/ou **Membros dos meus
  servidores**. Sem nenhuma opção, ninguém consegue mandar pedido.
- Quem não pode recebe "Essa pessoa não está aceitando pedidos de amizade de você." Se a própria pessoa já tinha
  mandado um pedido, aceitar continua funcionando.

## API

- `GET /api/me/privacy` · `PATCH /api/me/privacy` `{ dmPolicy?: 'servers'|'friends', dmRequests?, friendRequests?: { everyone?, friendsOfFriends?, serverMembers? } }`
  → emite `privacy:update` para os outros aparelhos.
- `GET /api/me/dms` traz `request: true` nas solicitações. `POST /api/me/dms/:id/accept` aceita.
- Migração 28: `users.dm_policy`, `dm_requests`, `fr_everyone`, `fr_fof`, `fr_servers` e `dm_participants.request`
  (NULL normal, TRUE pendente, FALSE aceita).

## Teste

`tests/ui-d6.mjs`: só amigos bloqueia a conversa, solicitação sem menção, seção e aviso na tela, aceitar pela tela,
responder aceita, as três regras de pedido de amizade e a seção Privacidade.
