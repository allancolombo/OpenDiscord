# B3 — Groove, o bot de música

O Groove é um bot (B2) que entra na chamada de voz de quem pede e toca música: busca no YouTube,
fila, votação para pular, repetição, volume e **autoplay**, que continua com músicas no mesmo estilo
quando a fila acaba. Por padrão a música toca **no app de cada um** (o player do YouTube de cada pessoa,
sincronizado pelo bot); com `GROOVE_AUDIO=servidor`, o bot baixa o áudio e manda pela chamada. O passo a passo de instalação e a lista completa de comandos estão em
`bots/groove/README.md`.

## Bot padrão

O Groove vem em todo servidor, como o Lorito:

- Perfil desenhado em SVG (`server/src/botArt/grooveArt.ts`), em verde de gibi e videogame antigo:
  a foto é um disco de vinil de fone e óculos; o banner diz PRESS PLAY com um equalizador; o fundo
  do cartão tem os comandos em adesivos. O servidor grava foto, banner, fundo, cores, moldura,
  efeito, nome estilizado e "sobre mim" uma vez por versão (`profile` em `server/src/groove.ts`,
  mecanismo em `server/src/botProfile.ts`, o mesmo do Lorito).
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

No modo `servidor`, o áudio vem do YouTube pelo yt-dlp, o que os termos de uso do YouTube não
permitem. Isso está avisado no README; cada instalação decide se usa. No modo `app` (o padrão), cada
pessoa toca a música no player oficial do YouTube embutido no app, e o yt-dlp só faz buscas, playlists
e a mistura do autoplay, sem baixar áudio.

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

## Música no app de cada um (modo `app`)

Em produção, o YouTube bloqueia o download do áudio pelo IP do servidor ("confirme que não é um
robô"). Por isso o padrão (`GROOVE_AUDIO=app`) é igual ao **Assistir juntos** e à **Rádio da chamada**:
o bot não manda som, só diz qual música toca e em que segundo ela está, e cada pessoa ouve no próprio
app, pela própria internet. `GROOVE_AUDIO=servidor` volta para o áudio pela chamada (seção Áudio).

- **O relógio é do bot.** Ele guarda o segundo em que a música começou (ou de onde continuou) e
  calcula a posição; pausar, continuar e ir para um tempo mexem nesse relógio. A música acaba pelo
  relógio (duração + 1,5 s de folga), sem depender de ninguém ouvindo, e o autoplay segue igual.
- **Quem ouve.** O estado do painel ganha `mode: "app"` e `listeners` (ids de quem está ouvindo e
  continua na chamada). Quem pede música (`play`, pelo chat ou pelo painel) passa a ouvir; os outros
  veem o convite **Ouvir junto** / **Agora não** no canto da tela, e o painel ganha o botão **Ouvir
  junto** / **Ouvindo**. A ação `listen { on }` liga e desliga. Quem sai da chamada para de ouvir.
  A votação para pular conta só quem está ouvindo.
- **O player de cada um.** No canto de baixo da tela (junto da Rádio da chamada), com a música, a
  barra, pausar e pular (valem para todos), o volume (só para quem mexe, guardado no aparelho;
  ensurdecer zera), a fila (abre o painel) e **Parar de ouvir**. Ele abre a música no segundo do bot e
  corrige quando escapa mais de 2,5 s. Com o painel do bot aberto, fica só a barrinha de cima.
- **Transição (crossfade).** Com a transição ligada (padrão 6 s; `crossfade 1–12`, `crossfade off`
  ou o botão **Transição** do painel, guardado por servidor), a próxima música começa `crossfade`
  segundos antes do fim da atual, quando já se sabe qual vem depois (a próxima da fila, ou a do
  autoplay já escolhida). O estado do painel traz `crossfade` (segundos) e `fade { from, seconds }`
  (a atual entrou por cima da música de chave `from`). O app de quem ouve deixa o player da anterior
  tocar até o fim, por cima e sumindo, com o volume descendo, enquanto o da nova sobe (curva de
  potência igual: seno e cosseno). As duas seguem o relógio do bot, então todo mundo ouve a mesma
  transição. Sem transição: pular, voltar, ir para um tempo, pausar (corta a anterior), repetir a
  mesma música, música de menos de 30 s, música sem duração conhecida (até um player contar) e a
  última da fila sem autoplay (toca até o fim). Não existe no modo `servidor`.
- **O player avisa o bot** (só de quem está ouvindo e só da música atual): `meta { key, duration }`
  (o bot passa a saber a duração de links colados, que chegam sem ela), `ended { key }` (só vale
  para música sem duração conhecida ou a menos de 5 s do fim) e `broken { key, code }` (o vídeo não
  toca no player).
- **Vídeo que não toca fora do YouTube.** Antes de tocar, o bot confere no oEmbed do YouTube
  (401/403 = privado ou o dono não deixa tocar em outros sites). Se não toca (pelo oEmbed ou pelo
  aviso `broken` de um player), procura outra versão pelo título (até 6 resultados, a primeira que
  toca e não é ao vivo) e avisa "⚠️ X não toca fora do YouTube. Tocando outra versão: Y", mantendo
  quem pediu. Sem outra versão, pula com aviso. O autoplay também pula sugestões que não tocam.
  O `broken` de um player não vale se o player de outra pessoa já mandou `meta` desta música (o
  problema é só daquele player). Trocas e pulos seguidos sem nenhum `meta` contam juntos: no
  terceiro, o bot para a fila e avisa, em vez de trocar de música para sempre. Isso acontece, por
  exemplo, com o app aberto por número de IP: o YouTube recusa o player (erro 150) em toda música
  (visto com `http://127.0.0.1`; por `http://localhost` toca).
- Links de vídeo são lidos pelo oEmbed (título e canal), sem o yt-dlp, que é o que o YouTube
  bloqueia. Buscas, playlists e a mistura do autoplay continuam pelo yt-dlp (lista simples, sem
  áudio). SoundCloud é recusado neste modo ("Toco só do YouTube"); o `volume` do bot também (cada um
  ajusta o seu).
- O bot continua entrando na chamada (a faixa fica em silêncio), para aparecer no quadro e seguir as
  mesmas regras de quem está na chamada.
- **Fone na chamada.** Quem está ouvindo ganha um fone por cima da foto no quadro da chamada e um
  fone pequeno ao lado do nome na lista do canal de voz.
- **Overlay do app de Windows.** A chamada mandada ao overlay ganha `listening` por pessoa (o fone
  ao lado do nome) e `music { title, artist, cover, playing }` quando eu estou ouvindo: um cartão com a
  capa quadrada (com um equalizador enquanto toca), o nome da música e o artista, como o do Spotify.
  Chega com a próxima versão do app de Windows.
- `bot:panel` e a resposta de `bot:panel:get` trazem `age` (ms desde que o bot mandou o estado), para
  o player de quem abre o app no meio da música não começar atrasado.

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
- **Servidor:** `autoplay`, `crossfade` (transição no fim de cada música, só no modo `app`; ver
  quem pode mudar como no `volume`: o cargo DJ), `announce` (avisar ou não cada música que começa),
  `prefix`, `ping`, `help`.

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

## Áudio (modo `servidor`)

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
- `tests/groove-app.mjs` (`node --test`, depois de `npm run build -w bots/groove`): o player do modo
  `app` de verdade, com relógio falso e chamada, chat e YouTube de mentira. A música anda pelo relógio
  e acaba sozinha sem baixar áudio; pausar segura o relógio e o fim; sem duração, o aviso do player
  vale (e um aviso de fim cedo demais não pula); vídeo que não toca vira outra versão de quem pediu, e
  sem outra versão é pulado; só quem aceitou conta como ouvinte e sai quem saiu da chamada; o
  autoplay pula sugestões que não tocam.
- Modo `app` (navegador de verdade, Concord + LiveKit locais, uma pessoa na chamada): quem pediu já
  ouviu, com o player do YouTube a 0,1 a 0,9 s do relógio do bot e o fone no quadro e na lista;
  pausar e continuar pelo player pausaram e voltaram o YouTube; depois de ir para os últimos 10 s,
  a música acabou pelo relógio e o autoplay emendou a próxima, que começou a tocar sozinha; vídeos
  oficiais que não tocam fora do YouTube viraram outra versão; **Parar de ouvir** tirou o player e o
  fone e mostrou o convite; **Agora não** fechou o convite; **Ouvir junto** no painel voltou a tocar
  (com o painel aberto, o player ficou só com a barrinha e continuou tocando); pular pelo player
  trocou a música; `leave` tirou o player da tela. O cartão do overlay foi conferido desenhando a
  página do overlay com uma chamada de exemplo (com e sem música, pausada e sem capa).
