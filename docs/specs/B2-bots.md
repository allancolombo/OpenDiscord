# B2 — Bots

Quem a administração liberou, ou quem tem a conta conectada ao GitHub (veja "Autorização para criar
bots"), pode criar até 10 aplicações em
**Meus bots** (menu da própria conta, no canto da lista de canais). Cada aplicação tem um usuário-bot próprio, sem e-mail e sem senha, que aparece
com a etiqueta **BOT** nas mensagens, na lista de membros e na ficha do membro (Configurações do
servidor › Membros). O token secreto do bot só
aparece ao criar ou renovar; o banco guarda o SHA-256. Renovar invalida o token anterior e derruba
as conexões abertas do bot. O dono também troca o nome, a descrição e a foto, e escolhe se o bot é
público (qualquer gestor de servidor pode adicioná-lo pelo link) ou privado (só o dono adiciona).

Apagar a aplicação tira o bot de todos os servidores, apaga a foto e desativa o usuário-bot; as
mensagens antigas continuam no histórico com o nome "Bot excluído". Excluir a conta (A5) apaga
também as aplicações dela.

## Autorização para criar bots

Criar bots depende de autorização (migração 58, tabela `bot_access`). Em **Meus bots**, quem ainda
não pode vê o formulário **Peça autorização para criar bots** e conta para que é o bot (10 a 500
caracteres). O pedido fica esperando; a administração (superadmins) vê os pedidos em
**Configurações > Admin > Bots**, os que esperam primeiro, com o motivo
e quantos bots a pessoa já tem, e aprova ou recusa. A pessoa recebe a resposta na hora
(`bots:access`), com um aviso, e a tela libera a criação: o formulário, o token de cada bot e o guia
**Como fazer, ligar e adicionar o seu bot**, com um exemplo em Node.js que responde `!ping`.

- Recusado pode pedir de novo. Aprovado pode ser revogado; recusar ou revogar não apaga os bots
  que a pessoa já tem, só impede criar outros.
- Superadmins sempre podem criar. Quem já tinha bot antes da migração 58 entrou aprovado.
- O bot é da conta de quem criou e só fica online enquanto o programa dele estiver rodando (no
  computador da pessoa ou num servidor que ela contratar).

### Atalho pelo GitHub

Quem conecta a conta ao GitHub (entrando com o GitHub, criando a conta por ele ou em Configurações >
Conta e segurança) já pode criar bots, sem esperar a administração, e ganha a insígnia **Dev** (U8).
Em **Meus bots**, o pedido de autorização e o pedido esperando mostram o botão **Conectar o GitHub**
(só quando o login com GitHub está configurado no servidor).

- A liberação fica em `bot_access` com `via = 'github'` (migração 66) e aparece no painel da
  administração como "Liberado pelo GitHub". A administração pode revogar como qualquer outra; ao
  decidir, o `via` some e a decisão passa a ser dela.
- Um pedido esperando vira aprovado. Uma recusa ou revogação da administração continua valendo: o
  GitHub não passa por cima.
- Desconectar o GitHub tira a liberação que veio dele (os bots já criados continuam) e a insígnia
  Dev. Uma liberação dada pela administração não sai.
- A migração 66 liberou quem já tinha o GitHub conectado e não tinha liberação (ou só tinha pedido
  esperando).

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
mesmos eventos de um membro e só aceita o aviso de "digitando" e entrar e sair de chamada.

**Chamada de voz (B3):** com o servidor de voz (LiveKit) ligado, o bot entra em canal de voz de
servidor (`voice:join`, `voice:leave`) com as mesmas permissões de quem entra, e publica o som pelo
LiveKit. Fica em uma chamada por servidor: outra conexão dele no mesmo servidor tira a anterior. Sem
LiveKit, e em chamadas privadas, a entrada é recusada. O bot de música `bots/groove` usa isso
(`docs/specs/B3-groove.md`).

**Armazenamento do bot:** cada bot guarda no servidor um JSON de até 5 MB e lê de volta ao ligar,
sem precisar de disco próprio. Só o próprio bot acessa; pessoas recebem 403.

Bloqueado (403): criar ou entrar em servidores por convite, amizades, mensagens diretas e grupos,
chamadas privadas, configurações da conta e a própria tela de aplicações. Ninguém manda pedido de
amizade (400) ou abre conversa direta (403) com um bot. Bots não entram com senha e não ganham
insígnias.

## Contrato

- `GET /api/applications`: minhas aplicações, sem o token.
- `POST /api/applications { name (2 a 32), description? }`: 201 com a aplicação e o `token`. Sem
  autorização: 403.
- `GET /api/bots/access`: `{ status, reason, requestedAt, decidedAt, via }`, com `status` `none`,
  `pending`, `approved` ou `denied`, e `via` `github` (liberado pelo GitHub) ou `null`.
- `POST /api/bots/access { reason }`: 201 com o pedido esperando. Já esperando ou já aprovado: 409.
- Só administração: `GET /api/admin/bot-requests` (até 200, os que esperam primeiro, cada um com o `via`) e
  `POST /api/admin/bot-requests/:userId { approve }` (aprovar, recusar ou revogar; 404 sem pedido).
  Eventos: `bots:access` para a pessoa, `admin:botRequests { userId, kind: new | decided }` para a
  administração.
- `PATCH /api/applications/:id { name?, description?, public? }`; `PUT/DELETE /api/applications/:id/avatar`.
- `POST /api/applications/:id/token`: novo `token`.
- `DELETE /api/applications/:id`: 204.
- `GET /api/applications/:id/authorize`: o bot, o dono e os servidores que posso gerenciar, com
  `botIsMember` e `myPermissions`. Privada de outra pessoa: 404.
- `POST /api/applications/:id/authorize { serverId, permissions }`: 201 com o servidor.
- `GET /api/applications/defaults`: os bots que vêm em todo servidor (o Lorito e o Groove, B3), cada
  um `{ id, name, permissions }`; só os que estão ligados.
- `GET /api/applications/default`: só o Lorito, `{ id, name, permissions }`, ou `null` (veja "Lorito,
  o bot padrão"). Fica para apps antigos; os novos usam `/defaults`.
- Só bot: `GET /api/bots/@me/storage` → `{ data }` (`null` se nada foi guardado);
  `PUT /api/bots/@me/storage { data }` → 204. Acima de 5 MB: 413.
- Só bot: `POST /api/channels/:id/messages` e `PATCH /api/messages/:id` aceitam `card`, o visual da
  mensagem (`server/src/messageCard.ts`): `title` e, se quiser, `subtitle`, `icon` (emoji), `user` (id de
  quem aparece na foto), `big`, `video` (id do YouTube, para a capa), `playing`, `badge`, `tone` (`ok`,
  `bad`, `party`), `anime` (o estilo do Lorito ou do Groove, com a expressão do bot), `text`, `progress { value de 0 a 1, label? }`, `fields [{ name, value, wide? }]`,
  `rows [{ name, value?, icon?, user?, video?, ratio? }]` e `footer`. Com `ratio`, as `rows` viram ranking.
  O `content` continua obrigatório: é o que vai na notificação e aparece em apps antigos. Imagens por
  endereço não são aceitas. Pessoa mandando `card`: 403. Fora das regras: 400.

Aplicações de outra pessoa respondem 404 nas rotas de gestão. Token de bot inválido: 401.

## Lorito, o bot padrão

O Lorito (`bots/lorito`) vem em todo servidor. O próprio Concord cria o bot na primeira vez que
sobe: uma aplicação sem dono, marcada `builtin` (migração 57; desde a 81, com `builtin_key = 'lorito'`,
porque o Groove também é padrão), pública, que não aparece em Meus bots de ninguém e que ninguém
edita, renova ou apaga. A parte comum aos dois fica em `server/src/builtinBots.ts`.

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
- **Perfil:** desenhado em SVG (`server/src/botArt/loritoArt.ts`): a foto é um periquito animado
  (GIF: fala, pisca e muda de rosa para azul), o banner é um pôr do sol retrô com o Lorito de óculos
  escuros e o fundo do cartão é um padrão de papagaios. Ao subir, o servidor transforma em imagem
  (sharp) e grava no perfil do bot a foto, o banner, a foto do tema, as cores, a moldura, o efeito,
  o nome estilizado e o "sobre mim", uma vez por versão (`app_settings.lorito_profile`; mecanismo
  em `server/src/botProfile.ts`). Para trocar, mude o desenho ou o estilo e aumente a `version` do
  `profile` em `server/src/lorito.ts`. Os bots que vêm com o Concord usam os itens do Turbo no perfil
  (foto do tema, efeitos), sem o selo nem a borda.
- **Comandos de moderação e configuração:** só o dono do servidor e quem tem a permissão de cada
  comando; os outros recebem 🚫 e o `l!ajuda` marca esses comandos com 🔒.
- `LORITO=off` desliga tudo isso, por exemplo numa segunda cópia do servidor no mesmo banco (duas
  cópias com o Lorito ligado ficariam trocando o token uma da outra).

## Validação

Implementado na migração 53. `tests/api-b2.mjs` valida 100 respostas e garantias de contrato: hash do
token, aplicação privada, quem pode adicionar e o que pode conceder, evento `member:join`, cargo do
bot, auditoria, rotas bloqueadas, DMs e amizades recusadas, mensagens pelo socket e pela API,
renovação derrubando a conexão, saída do servidor apagando o cargo, exclusão e o limite de 10, e
(B3) o bot entrando em chamada de servidor, ou a recusa sem LiveKit.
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

Autorização para criar bots e foto do Lorito (migração 58): verificado num banco que já tinha bots,
em duas partidas. Na primeira, a migração aprovou quem já tinha bot, quem nunca pediu levou 403 ao
criar, o pedido ficou esperando (motivo curto: 400; pedir de novo: 409), o Lorito ganhou a foto
(PNG em `/api/media`), o `l!avatar` mandou o link dela e o chat mostrou a imagem, e um membro comum
levou 🚫 em todos os comandos de moderação e configuração enquanto o dono usava normalmente. Na
segunda, a foto continuou a mesma, a administração viu o pedido e aprovou, a pessoa recebeu a
resposta na hora e criou o bot, adicionou a um servidor dela, e o programa de exemplo do guia ligou,
ficou online, respondeu `!ping` e ficou offline ao ser fechado. Revogar impediu criar outros sem
derrubar o bot existente, e o pedido novo chegou à administração em tempo real. As telas (pedido,
pedido enviado, liberação na hora, guia e painel da administração) foram conferidas no navegador.
`tests/api-b2.mjs` cobre o pedido: 403 sem autorização, 400, 201, 409 e 403 no painel.

Atalho pelo GitHub (migração 66): `tests/api-perfil-github.mjs` confere a liberação ao conectar (e o
bot criado na hora), o `via` no painel, o pedido esperando aprovado, a recusa mantida, a revogação
apagando o `via`, desconectar tirando a liberação sem apagar o bot nem a decisão da administração, e
a migração liberando quem já tinha GitHub. A tela Meus bots com o botão Conectar o GitHub foi
conferida no navegador.
