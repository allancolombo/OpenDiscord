# D1 · Mensagens diretas

## O que é

Conversa privada entre duas pessoas, fora de qualquer servidor. Tem tudo que as mensagens dos canais têm:
responder, reagir, emojis, anexos, editar e apagar as próprias, "digitando…", lidas e notificações.

## Onde fica

No **Início** (logo no topo da barra de servidores), abaixo de **Amigos**, a seção **Mensagens diretas** lista
as conversas abertas, da mais recente para a mais antiga, com foto, status e contador de mensagens novas.
O botão Início soma esse contador com os pedidos de amizade.

## Como abrir uma conversa

- Na lista de amigos, botão **Mandar mensagem** ao lado de cada amigo.
- No cartão de alguém dentro de um servidor, botão **Mandar mensagem**.

Abrir de novo com a mesma pessoa volta para a mesma conversa, com o histórico.

## Quem pode conversar

- Amigos, ou pessoas que dividem pelo menos um servidor.
- Se nenhuma das duas condições vale mais (desfez a amizade e saiu do servidor), a conversa continua legível,
  mas não aceita mensagens novas. O bloqueio (D3) também impede.

## Comportamento

- A conversa só aparece para a outra pessoa quando chega a primeira mensagem.
- **Fechar** (X na lista) tira a conversa da lista sem apagar nada; a próxima mensagem traz de volta.
- Toda mensagem recebida conta como menção: acende o contador e notifica, conforme as preferências de
  notificação do aparelho.
- Ninguém modera uma conversa privada: cada um só apaga o que escreveu.

## API

- `GET /api/me/dms` → `[{ id, recipient: { ...usuário, online }, lastMessageId, lastActivityAt }]`
- `POST /api/me/dms` `{ userId }` → abre (ou reabre) a conversa
- `DELETE /api/me/dms/:id` → fecha na lista
- Mensagens, anexos, reações e lidas usam as rotas de canal de sempre com o `id` da conversa.
  Nas mensagens de conversa privada, `serverId` vem `null`.
- Eventos: `dm:open` (conversa entrou ou voltou para a lista) e `dm:close`.
- Migração 17: canal do tipo `dm` sem servidor, coluna `dm_key` (par de pessoas) e tabela `dm_participants`.
