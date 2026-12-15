# B3 — Groove, o bot de música

O Groove é um bot (B2) que entra na chamada de voz de quem pede e toca música: busca no YouTube,
fila, votação para pular, repetição, volume e **autoplay**, que continua com músicas no mesmo estilo
quando a fila acaba. Ele roda à parte (`bots/groove`, com Dockerfile próprio), com um bot criado em
**Meus bots** e adicionado aos servidores pelo link, com Ver canais, Enviar mensagens, Conectar e
Falar. O passo a passo de instalação e a lista completa de comandos estão em `bots/groove/README.md`.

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
  servidor de teste. A imagem do Dockerfile não foi construída nesta verificação.
