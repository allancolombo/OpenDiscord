# B2 — Bots

Qualquer conta pode criar até 10 aplicações em **Meus bots** (menu da própria conta, no canto da
lista de canais). Cada aplicação tem um usuário-bot próprio, sem e-mail e sem senha, que aparece
com a etiqueta **BOT** nas mensagens, na lista de membros e na ficha do membro (Configurações do
servidor › Membros). O token secreto do bot só
aparece ao criar ou renovar; o banco guarda o SHA-256. Renovar invalida o token anterior e derruba
as conexões abertas do bot. O dono também troca o nome, a descrição e a foto, e escolhe se o bot é
público (qualquer gestor de servidor pode adicioná-lo pelo link) ou privado (só o dono adiciona).

Apagar a aplicação tira o bot de todos os servidores, apaga a foto e desativa o usuário-bot; as
mensagens antigas continuam no histórico com o nome "Bot excluído". Excluir a conta (A5) apaga
também as aplicações dela.

## Adicionar a um servidor

O link `/?bot=ID&permissoes=N` abre a tela **Adicionar bot** (é preciso estar logado). Ela mostra
o bot e lista os servidores onde a pessoa tem **Gerenciar servidor**; as permissões vêm marcadas
pelo link e só dá para manter as que a própria pessoa tem. Ao confirmar:

- o bot entra como membro e aparece em tempo real para quem está no servidor;
- se alguma permissão foi escolhida, ganha um cargo com o nome dele, logo acima do `@everyone`,
  com essas permissões. É um cargo comum: quem gerencia cargos pode mudar as permissões, subir o
  cargo na hierarquia (para o bot moderar quem tem cargo) ou apagá-lo. O cargo some quando o bot
  sai, é expulso ou banido;
- o canal de avisos recebe o aviso de entrada (M12) e o registro de auditoria ganha `bot.add`.

Bot banido do servidor não pode ser adicionado (403). Bot que já está no servidor: 409.

## O que o bot pode fazer

O bot usa a mesma API e o mesmo Socket.IO do app, com `Authorization: Bot <token>` (na conexão do
socket, `auth.token = "Bot <token>"`). Ele age como um membro: todas as permissões, exceções de
canal, hierarquia, castigos e limites (8 mensagens a cada 5 s, por exemplo) valem para ele.

Liberado: ler a própria conta e status; listar e ver os servidores onde está; ler o histórico e as
fixadas; enviar, responder, editar, apagar e apagar em lote mensagens; reações, anexos e fixar;
criar convites, canais, cargos e webhooks; editar o servidor, os canais e os cargos; atribuir
cargos, apelidos, castigo, expulsar, banir e desbanir; sair do servidor. O socket do bot recebe os
mesmos eventos de um membro e só aceita o aviso de "digitando".

Bloqueado (403): criar ou entrar em servidores por convite, amizades, mensagens diretas e grupos,
chamadas de voz, configurações da conta e a própria tela de aplicações. Ninguém manda pedido de
amizade (400) ou abre conversa direta (403) com um bot. Bots não entram com senha e não ganham
insígnias.

## Contrato

- `GET /api/applications`: minhas aplicações, sem o token.
- `POST /api/applications { name (2 a 32), description? }`: 201 com a aplicação e o `token`.
- `PATCH /api/applications/:id { name?, description?, public? }`; `PUT/DELETE /api/applications/:id/avatar`.
- `POST /api/applications/:id/token`: novo `token`.
- `DELETE /api/applications/:id`: 204.
- `GET /api/applications/:id/authorize`: o bot, o dono e os servidores que posso gerenciar, com
  `botIsMember` e `myPermissions`. Privada de outra pessoa: 404.
- `POST /api/applications/:id/authorize { serverId, permissions }`: 201 com o servidor.

Aplicações de outra pessoa respondem 404 nas rotas de gestão. Token de bot inválido: 401.

## Validação

Implementado na migração 53. `tests/api-b2.mjs` valida 89 respostas e garantias de contrato: hash do
token, aplicação privada, quem pode adicionar e o que pode conceder, evento `member:join`, cargo do
bot, auditoria, rotas bloqueadas, DMs e amizades recusadas, mensagens pelo socket e pela API,
renovação derrubando a conexão, saída do servidor apagando o cargo, exclusão e o limite de 10.
O teste exige um banco cujo nome termine em `_test`. As telas Meus bots e Adicionar bot e a etiqueta
BOT também foram verificadas no navegador, com o bot de exemplo `bots/lorito` respondendo no canal.
