# B3 — Groove, o bot de música

O Groove é um bot (B2) que entra na chamada de voz de quem pede e toca música: busca no YouTube,
fila, votação para pular, repetição, volume e **autoplay**, que continua com músicas no mesmo estilo
quando a fila acaba. O passo a passo de instalação e a lista completa de comandos estão em
`bots/groove/README.md`.

## Bot padrão

O Groove vem em todo servidor, como o Lorito:

- Ao ligar, o servidor cria o bot do Groove (aplicação sem dono, `builtin`, com foto própria) e liga
  o programa `bots/groove` num processo à parte, com um token novo a cada vez. Todo servidor novo
  nasce com o Groove (cargo com Ver canais, Enviar mensagens, Conectar e Falar), e na primeira vez
  ele entra também nos servidores que já existiam. `GROOVE=off` desliga.
- Os dois bots padrão usam a mesma peça do servidor (`server/src/builtinBots.ts`). A migração 81
  troca a marca "o bot padrão" por uma chave (`applications.builtin_key`: `lorito`, `groove`).
- `GET /api/applications/defaults` lista os bots padrão (`id`, `name`, `permissions`). O menu do
  servidor mostra **Adicionar o …** para quem gerencia o servidor e não tem um deles como membro.
  `GET /api/applications/default` continua respondendo só o Lorito, para apps antigos.
- A imagem principal (`Dockerfile` da raiz) passa de Alpine para Debian (o binário do LiveKit para
  Node só existe para glibc) e traz ffmpeg e yt-dlp num venv. O Groove atualiza o yt-dlp ao ligar
  (`GROOVE_YTDLP_UPDATE=0` desliga).
- O Groove também roda à parte (`bots/groove/Dockerfile`), com um bot criado em **Meus bots** e
  adicionado pelo link, com as mesmas permissões.

O áudio vem do YouTube pelo yt-dlp, o que os termos de uso do YouTube não permitem. Isso está avisado
no README; cada instalação decide se usa.

## Bots na chamada de voz

Para o Groove existir, bots passaram a poder entrar em chamada de **servidor**:

- O socket do bot aceita `voice:join { channelId, muted, deafened }` e `voice:leave`, além do aviso de
  "digitando". Valem as mesmas regras de quem entra: precisa de Conectar no canal, só é ouvido com
  Falar (e sem silêncio imposto pela moderação, MD3), e canal cheio recusa.
- **Só com o servidor de voz (LiveKit) ligado.** No modo P2P a resposta é
  `{ error: "Bots só entram na chamada com o servidor de voz (LiveKit) ligado." }`. Chamadas privadas
  continuam fechadas para bots (`"Bots não entram em chamadas privadas."`).
- A resposta traz `livekit { url, token }`. O bot publica o som como uma faixa de microfone, e quem
  está na chamada ouve como a voz de qualquer pessoa.
- **Uma chamada por servidor.** Se outra conexão do mesmo bot entra num canal de voz do mesmo
  servidor, a anterior sai com `voice:kicked` ("O bot entrou em outro canal de voz deste
  servidor."). Em servidores diferentes o bot fica em várias chamadas ao mesmo tempo. Para pessoas
  nada muda: continua uma chamada por conta.
- A entrada de um bot não manda notificação de "entrou na chamada" para amigos.
- Para saber quem está em cada chamada, o bot recebe `voice:states` e o `GET /api/servers/:id` traz
  `voice`, como para membros.

## Painel na chamada

Quem está na chamada com o Groove clica no quadro dele e abre um painel com a música, a barra, os
controles, o volume, a fila e a busca. O servidor só repassa; o estado é do bot.

- O bot manda `panel:state { channelId, state }` (até 64 KB) pelo socket dele. O servidor aceita só
  de bot que está naquele canal de voz, guarda o último e repassa `bot:panel { botId, channelId,
  state }` para quem está no canal. Quando o bot sai do canal, vai `state: null`.
- Quem abre o painel pede o último com `bot:panel:get { botId }` (do canal onde a pessoa está).
- Uma ação é `bot:panel:action { botId, action, args }` (ação até 40 caracteres, argumentos até
  2 KB, 15 por 10 s por pessoa). O servidor confere que a pessoa está no mesmo canal que o bot e que
  o bot tem painel ali, e manda `panel:action { id, userId, serverId, channelId, action, args }` ao
  bot. A resposta do bot (`panel:reply { id, result }`, até 16 KB) volta só para quem clicou; sem
  resposta em 20 s, `{ error: "O bot não respondeu." }`.
- Bots não recebem essas ações de outros bots; pessoas não mandam `panel:state`.
- O estado do Groove (`kind: "music"`, `v: 1`) traz a música atual (título, duração, link, id do vídeo
  para a capa, quem pediu, se veio do autoplay), pausado, se o som já está saindo, o segundo atual,
  volume, repetição, autoplay, a próxima do autoplay, a fila (as 50 primeiras, com o total e a duração),
  se há anterior, se o servidor tem cargo DJ e os votos para pular. O app só desenha estados desse
  tipo e só mostra capas de ids de vídeo válidos (`i.ytimg.com`). Entre um estado e outro, a barra
  anda sozinha a partir do segundo recebido.
- As ações viram os comandos de mesmo nome (`pause`, `resume`, `skip`, `back`, `seek`, `volume`,
  `loop`, `shuffle`, `autoplay`, `remove`, `move`, `skipto`, `clear`, `stop`, `leave`, `play` com
  `mode` fim, começo ou agora), rodados como se a pessoa tivesse mandado no chat: mesmas regras de DJ
  e votação. A resposta do comando vai para o painel, sem a formatação do chat, em vez de para o
  chat. `search` devolve 5 resultados para escolher.
- O Groove manda o estado ao entrar (e ao voltar depois de cair), quando a música começa, quando o
  som começa a sair, ao pausar, ir para um tempo, parar, mudar o volume, escolher a próxima do
  autoplay e depois de cada comando, juntando mudanças seguidas (150 ms).

## Comandos

Prefixo `!` por padrão, trocado por servidor com `!prefix` (até 5 caracteres, só quem tem Gerenciar
servidor). Mencionar o bot mostra o prefixo. Todo comando tem nome em inglês e em português
(`!play`/`!tocar`, `!skip`/`!pular`, `!queue`/`!fila`...). Mensagens de outros bots, de webhooks e
mensagens diretas são ignoradas.

- **Tocar:** `play`, `playtop` (começo da fila), `playskip` (toca agora), `search` (5 resultados,
  responde com o número em até 30 s ou `cancelar`), `join`.
- **Controle:** `pause`, `resume`, `skip`, `forceskip`, `back`, `seek`, `forward`, `rewind`,
  `replay`, `volume` (0 a 200%), `stop` (para e limpa a fila, fica na chamada), `leave`.
- **Fila:** `queue` (10 por página, com o tempo total), `np` (barra de progresso e link), `skipto`,
  `move`, `remove`, `shuffle`, `loop` (música, fila ou nada), `loopqueue`, `removedupes`,
  `leavecleanup` (tira as músicas de quem saiu da chamada), `clear`.
- **Servidor:** `autoplay`, `announce` (avisar ou não cada música que começa), `prefix`, `ping`,
  `help`.

Quase tudo exige estar na mesma chamada que o bot. Quem não está em chamada nenhuma recebe "Você
precisa estar num canal de voz". Se o bot já toca para alguém em outra chamada do servidor, ele não
troca de canal.

## Fontes

- Texto: busca no YouTube e toca o primeiro resultado.
- Links do YouTube e do YouTube Music: vídeo, ou playlist (até 100 músicas de uma vez).
- SoundCloud: a música do link.
- Spotify: só faixa (`open.spotify.com/track/...`). O Groove lê o nome e o artista da página e procura
  no YouTube.
- Qualquer outro endereço (e playlists, álbuns e artistas do Spotify): recusa e diz o motivo.
- Transmissões ao vivo tocam sem tempo total (aparece "AO VIVO" e não dá para ir para um tempo).

## Fila e quem controla

- Até 500 músicas. Ao adicionar, a resposta diz a posição e em quanto tempo deve tocar.
- `back` usa as últimas 50 que tocaram. Com repetição de fila, a música que acaba vai para o fim; com
  repetição de música, ela repete quando acaba sozinha (pular passa para a próxima).
- **DJ:** sem cargo chamado `DJ` no servidor, todos na chamada controlam tudo. Com o cargo, os
  comandos de controle ficam para quem tem o cargo, quem tem Gerenciar canais e quem está sozinho
  com o bot. `play`, `search`, `queue`, `np`, `skip` (votação) e tirar a própria música continuam
  livres.
- **Pular:** quem pediu a música pula na hora, e também quando há até 2 pessoas ouvindo, ou o DJ se
  existe o cargo. Fora isso, votação: metade de quem ouve, arredondada para cima. Votos de quem saiu
  da chamada não contam.
- Volume (padrão 100%), autoplay (padrão ligado), avisos e prefixo ficam guardados por servidor no
  armazenamento do bot (B2), ou num arquivo com `GROOVE_STORAGE=arquivo`.

## Autoplay

Quando a fila acaba com o autoplay ligado, o Groove pega a mistura do YouTube da última música (as
primeiras 25) e escolhe, ao acaso entre as 3 primeiras que passam no filtro, uma que:

- não tocou nesta sessão (nem o vídeo, nem outra versão da mesma música: "ao vivo", "letra",
  "remaster", participação e o nome do artista são ignorados na comparação);
- dura de 1 a 10 minutos;
- não é coletânea, mix de horas ou álbum completo.

A escolhida aparece no `queue` como a próxima, com 📻, e o áudio dela já fica pronto antes de a
atual acabar, para emendar sem pausa. O anúncio vem como "📻 **Autoplay** · 🎶 **Tocando** ...". Se a
mistura não render nada, o Groove avisa que a fila acabou e fica esperando.

## Saídas e falhas

- Sai sozinho e avisa: 2 minutos sozinho na chamada, 5 minutos sem tocar nada, 30 minutos pausado.
  Também sai se for tirado da chamada, do servidor, ou se o token mudar.
- Se o Concord reinicia, o bot reconecta e volta para a mesma chamada, com a mesma fila.
- O endereço de áudio que o YouTube acabou de gerar recusa conexões por cerca de 2 segundos: o Groove
  espera esse tempo antes de tocar. Cada música tem até 3 tentativas (a última com um endereço novo).
  Música que não toca é pulada com aviso; 3 seguidas sem tocar param a fila, em vez de o autoplay
  emendar falhas.
- Erros do YouTube (vídeo privado, com restrição de idade, bloqueado no país, "confirme que não é um
  robô") viram mensagens em português.

## Áudio

O ffmpeg converte o áudio para PCM 48 kHz estéreo, que vai em blocos de 10 ms para a faixa do
LiveKit com 400 ms de folga. O volume é aplicado nos blocos (com um ganho base de 60%, para a música
não ficar mais alta que as vozes). Pausar encerra o ffmpeg e guarda a posição; continuar, ir para um
tempo e avançar abrem de novo a partir dela.

## Validação

- `tests/groove.mjs` (`node --test`): fila (adicionar no começo, repetição de música e de fila,
  voltar, pular para, mover, embaralhar, tirar repetidas, limite), tipos de link, leitura da página
  do Spotify, tempos (`90`, `1:30`, `1m30s`), textos (duração, barra de progresso, votos) e a escolha
  do autoplay.
- `tests/api-b2.mjs`: o bot entra na chamada de servidor e recebe o token do LiveKit, aparece em
  `voice` ensurdecido, e uma segunda conexão dele no mesmo servidor tira a primeira com o aviso; sem
  LiveKit, verifica a recusa.
- Chamada de verdade (Concord + LiveKit 1.14 locais, com uma pessoa na chamada num navegador e o
  som recebido medido): o som chega 2 a 3 s depois do "Tocando"; `pause` deixa a chamada em
  silêncio e `resume` continua; volume 25% fica com cerca de 1/4 do nível de 100%; `skip` passa para
  a próxima; depois de ir para o fim da última música, o autoplay emendou "Coldplay - Viva La Vida"
  depois de "Coldplay - Paradise"; `leave` tira o bot da chamada. Com o servidor reiniciado no meio
  de uma música, o bot voltou para a chamada uns 2 s depois de o servidor voltar.
- O JavaScript compilado (`npm run build` e `node dist/index.js`, como no contêiner) conectou no
  servidor de teste. As imagens Docker (a da raiz e a de `bots/groove`) não foram construídas nesta
  verificação.
- Bot padrão: com o servidor de teste ligado, a migração 81 rodou, o Groove foi criado com a foto,
  entrou no servidor que já existia e conectou. `tests/api-b2.mjs` (105 conferências) e
  `tests/api-painel-admin.mjs` (44, que não contam bots) passaram com ele presente.
- Painel (navegador de verdade, uma pessoa na chamada): o quadro do Groove mostra a música e abre o
  painel; pausar deixa a chamada em silêncio e continuar volta o som; o volume pelo painel muda para
  todos; "Adicionar" pôs uma música na fila; a busca trouxe 5 resultados e um deles foi para a fila;
  pular trocou a música; "Desconectar" tirou o Groove da chamada e fechou o painel.
