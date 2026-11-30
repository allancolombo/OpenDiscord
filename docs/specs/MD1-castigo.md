# MD1 · Castigo temporário

## O que é

A moderação pode deixar alguém **de castigo** por um tempo. Enquanto durar, a pessoa continua no servidor e
continua **lendo** os canais que já via, mas não consegue:

- enviar ou editar mensagens, anexar arquivos ou reagir;
- entrar em canais de voz nem falar (se estiver numa chamada, sai dela na hora);
- usar qualquer outra permissão do servidor.

Ao fim do prazo, tudo volta sozinho, sem precisar de ninguém.

## Como usar

No cartão do membro (clicando no nome), a seção **Castigo** oferece: 60 segundos, 5 minutos, 10 minutos, 1 hora,
1 dia ou 1 semana. Com o castigo valendo, o cartão mostra até quando, deixa mudar a duração e tem
**Remover castigo**.

## Permissões e regras

- Permissão nova **Pôr membros de castigo** (`MODERATE_MEMBERS`, bit 21). Não vem ligada no `@everyone`.
- Só vale sobre quem está **abaixo** na hierarquia. Não dá para castigar a si mesmo, o dono nem quem é Administrador.
- O prazo máximo é de 28 dias, e não pode estar no passado.
- Exceções de canal não furam o castigo: depois de aplicar as exceções, só sobra "Ver canais".

## O que a pessoa vê

- A caixa de mensagem fica travada com "Você está de castigo até hoje às 16:42." e destrava sozinha quando o tempo acaba.
- Na lista de membros aparece um relógio vermelho ao lado do nome, para todo mundo.

## API

- `PATCH /api/servers/:id/members/:userId/timeout` com `{ "until": <ms desde 1970> }` ou `{ "until": null }` para tirar.
- Evento em tempo real `member:timeout` com `{ serverId, userId, timeoutUntil }`.
- A lista de membros traz `timeoutUntil` (ou `null` quando não há castigo valendo).
- Migração 14: coluna `members.timeout_until`.
