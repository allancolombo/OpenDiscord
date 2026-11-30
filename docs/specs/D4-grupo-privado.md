# D4 · Grupo privado

Conversa privada com **até 10 pessoas**, com nome e ícone opcionais e um dono.

## Criar e entrar

- **+** ao lado de "Mensagens diretas" abre **Nova conversa em grupo**: escolha amigos (só amigos entram em
  grupos). Com uma pessoa só, abre a conversa a dois de sempre; com duas ou mais, cria o grupo.
- No grupo, **Adicionar amigos ao grupo** (ícone de pessoa com +) faz o mesmo para incluir mais gente. Qualquer
  participante pode adicionar amigos seus, até o limite de 10.

## No grupo

- Nome: clique no título para editar (Enter salva, Esc cancela). Sem nome, o grupo aparece com os nomes das
  pessoas.
- **Participantes**: lista com quem está online, coroa no dono, **Trocar ícone**/**Tirar** e **Sair do grupo**.
- O dono pode **tirar** alguém e **passar o grupo** (coroa) para outra pessoa.
- Se o dono sai, a pessoa mais antiga no grupo vira dona. Se todos saem, o grupo é apagado.
- Quem sai ou é tirado deixa de ver o grupo na hora.
- Avisos automáticos no grupo: adicionou, tirou, saiu, mudou o nome, trocou o ícone e passou o grupo.
- Chamadas (D5) funcionam igual: toca para todos, e o aviso diz "fulano está ligando no grupo X".
- Toda mensagem conta como nova para os outros participantes (como na conversa a dois). Bloqueio entre duas
  pessoas não trava o grupo; as mensagens de quem você bloqueou continuam recolhidas (D3).

## API

- `POST /api/me/groups` `{ userIds, name? }` → 201 com a conversa.
- `PATCH /api/me/groups/:id` `{ name }` · `PUT|DELETE /api/me/groups/:id/icon`.
- `PUT /api/me/groups/:id/members/:userId` (adicionar) · `DELETE /api/me/groups/:id/members/:userId` (tirar,
  ou sair com o próprio id) · `PUT /api/me/groups/:id/owner` `{ userId }`.
- `GET /api/me/dms` passa a trazer `group: { name, iconUrl, ownerId, recipients }` (null na conversa a dois).
- Mudanças chegam como `dm:open` (versão nova da conversa) e `dm:close` para quem saiu.
- Migração 27: `channels.dm_group`, `dm_owner_id`, `icon_id` e `dm_participants.joined_at`.

## Ajuste junto

Avisos automáticos de quem você bloqueou (por exemplo "fulano entrou", do M12) não entram mais no bloco de
mensagens recolhidas.

## Teste

`tests/ui-d4.mjs`: só amigos, criar pela tela, tempo real, mensagens, renomear, adicionar, só o dono tira,
perder acesso ao ser tirado, dono sai e o mais antigo assume, limite de 10.
