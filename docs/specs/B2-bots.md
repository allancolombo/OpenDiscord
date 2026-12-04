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
canal, hierarquia, castigos e limites valem para ele. O limite de 8 mensagens a cada 5 s conta
canal a canal para bots (para pessoas, no total), porque um bot fica em muitos servidores.

Liberado: ler a própria conta e status; listar e ver os servidores onde está; ler o histórico e as
fixadas; enviar, responder, editar, apagar e apagar em lote mensagens; reações, anexos e fixar;
criar convites, canais, cargos e webhooks; editar o servidor, os canais e os cargos; atribuir
cargos, apelidos, castigo, expulsar, banir e desbanir; sair do servidor. O socket do bot recebe os
mesmos eventos de um membro e só aceita o aviso de "digitando".

**Armazenamento do bot:** cada bot guarda no servidor um JSON de até 5 MB e lê de volta ao ligar,
sem precisar de disco próprio. Só o próprio bot acessa; pessoas recebem 403.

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
- `GET /api/applications/default`: o bot que vem em todo servidor, `{ id, name, permissions }`, ou
  `null` (veja "Lorito, o bot padrão").
- Só bot: `GET /api/bots/@me/storage` → `{ data }` (`null` se nada foi guardado);
  `PUT /api/bots/@me/storage { data }` → 204. Acima de 5 MB: 413.

Aplicações de outra pessoa respondem 404 nas rotas de gestão. Token de bot inválido: 401.

## Lorito, o bot padrão

O Lorito (`bots/lorito`) vem em todo servidor. O próprio Concord cria o bot na primeira vez que
sobe: uma aplicação sem dono, marcada `builtin` (migração 57), pública, que não aparece em Meus bots
de ninguém e que ninguém edita, renova ou apaga.

- **Servidores:** todo servidor novo já nasce com o Lorito e o cargo dele, logo acima do
  `@everyone`, com Ver canais, Enviar mensagens, Reagir, Anexar, Gerenciar mensagens, Expulsar,
  Banir e Castigo. Na primeira vez que sobe, o Lorito entra também em todos os servidores que já
  existiam (sem aviso nem mensagem). Depois disso, quem gerencia o servidor pode expulsá-lo, e ele
  não volta sozinho: o menu do servidor mostra **Adicionar o Lorito** para quem tem Gerenciar
  servidor, abrindo a tela Adicionar bot com o servidor já escolhido.
- **Programa:** o servidor roda o Lorito num processo à parte, depois de começar a ouvir. A cada
  partida gera um token novo (só o hash fica no banco) e passa para o processo, junto com o
  endereço interno (`http://127.0.0.1:PORT`) e o `PUBLIC_URL` para os links. O processo não recebe
  as variáveis de banco, segredos e senhas. Se ele cair, liga de novo (2 s, dobrando até 1 min).
  Quando o servidor para, ou cai, o Lorito grava os dados e sai.
- **Dados:** sementes, níveis e configurações ficam no armazenamento do bot (banco), então nada
  se perde a cada deploy.
- `LORITO=off` desliga tudo isso, por exemplo numa segunda cópia do servidor no mesmo banco (duas
  cópias com o Lorito ligado ficariam trocando o token uma da outra).

## Validação

Implementado na migração 53. `tests/api-b2.mjs` valida 89 respostas e garantias de contrato: hash do
token, aplicação privada, quem pode adicionar e o que pode conceder, evento `member:join`, cargo do
bot, auditoria, rotas bloqueadas, DMs e amizades recusadas, mensagens pelo socket e pela API,
renovação derrubando a conexão, saída do servidor apagando o cargo, exclusão e o limite de 10.
O teste exige um banco cujo nome termine em `_test`. As telas Meus bots e Adicionar bot e a etiqueta
BOT também foram verificadas no navegador, com o bot de exemplo `bots/lorito` respondendo no canal.

Lorito padrão (migração 57): verificado num banco novo, em três fases. Primeiro o servidor subiu com
`LORITO=off` e foram criados servidores "de antes". Depois subiu com o Lorito: ele entrou nos
servidores antigos com o cargo na posição certa, entrou e se apresentou num servidor novo, respondeu
comandos e guardou as sementes no banco. Também foram verificados o armazenamento (só bots, limite
de 5 MB, um bot não vê o do outro) e o limite de mensagens por canal. Por fim o servidor foi
religado: as sementes continuaram, o servidor de onde ele foi expulso continuou sem ele, adicionar
de novo funcionou, e o processo voltou sozinho depois de derrubado. `tests/api-b2.mjs` continua
passando com o Lorito ligado.
