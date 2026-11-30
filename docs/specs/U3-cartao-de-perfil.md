# U3 · Cartão de perfil (com pronomes e banner do U5)

Clicar no nome de alguém abre o cartão. Ele mostra:

- o banner (uma cor ou uma imagem);
- a foto, com o status;
- o nome, o @usuário e os pronomes;
- os botões de mensagem, amizade e bloqueio;
- o **Sobre mim**;
- **Membro desde**, com a data de criação da conta e a data em que a pessoa entrou neste servidor;
- **Em comum**, com os servidores e amigos que vocês dividem;
- os cargos, seguidos das ações de moderação que já existiam.

## Editar

Em **Meu perfil**:

- **Banner:** escolha uma das 8 cores, envie uma imagem ou toque em **Tirar**.
  - A imagem é recortada no navegador em 680×240.
- **Pronomes:** até 40 caracteres.
- **Sobre mim:** até 190 caracteres. As quebras de linha são mantidas.

Cada campo é salvo quando você sai dele.

## Quem vê

Para ver o perfil, é preciso ter algo em comum com a pessoa:

- um servidor;
- uma conversa;
- uma amizade ou um pedido de amizade.

Quem foi bloqueado pela pessoa recebe 404. Os itens de "em comum" ficam limitados a 20.

## API

- `PATCH /api/me` aceita `bio`, `pronouns` e `bannerColor` (`#rrggbb` ou `null`), além de `displayName`.
- `PUT /api/me/banner` e `DELETE /api/me/banner`.
- `GET /api/users/:id/profile` devolve `{ user, bio, pronouns, bannerColor, bannerUrl, createdAt, mutualServers, mutualFriends }`.
- A migração 29 adiciona `users.bio`, `pronouns`, `banner_color` e `banner_id`.

## Teste

`tests/ui-u3.mjs` cobre:

- validação dos campos;
- perfil com servidor em comum;
- desconhecido sem acesso;
- cartão completo;
- edição pela tela.
