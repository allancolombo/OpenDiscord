# Groove 🎵

O bot de música do Concord. Entra na chamada de voz de quem pede e toca músicas do YouTube (e do
YouTube Music e links de música do Spotify, que ele procura no YouTube). Tem fila, votação para
pular, repetição, busca com escolha e **autoplay**: quando a fila acaba, ele continua com músicas no
mesmo estilo da última que tocou.

**A música toca no app de cada um** (veja **Cada um ouve no próprio app**): o Groove diz qual música
toca e em que segundo, e o app de cada pessoa toca no player do YouTube, como no **Assistir juntos**.
Quem pede já ouve; os outros clicam em **Ouvir junto**. Com `GROOVE_AUDIO=servidor` ele volta a
baixar o áudio e mandar pela chamada (aí também toca SoundCloud e tem volume para todos).

**Ele vem em todo servidor**, como o Lorito: o servidor do Concord cria o bot (com a foto dele) e
liga este programa junto, sem configurar nada além do LiveKit. A imagem principal (`Dockerfile` da
raiz) já traz o ffmpeg e o yt-dlp. `GROOVE=off` no servidor desliga. Se alguém expulsar o Groove,
**Adicionar o Groove** no menu do servidor traz de volta.

Na chamada, clicar no quadro do Groove abre o **painel** (veja **Painel na chamada**).

Ele usa só a API pública de bots (`docs/specs/B2-bots.md`) e a entrada de bots em chamada
(`docs/specs/B3-groove.md`), então também roda à parte, com um bot seu (as seções **Criar o bot**,
**Rodando no seu PC** e **Deixando ligado no Easypanel** são para isso).

> ⚠️ Com `GROOVE_AUDIO=servidor`, o Groove baixa o áudio do YouTube com o
> [yt-dlp](https://github.com/yt-dlp/yt-dlp). Os termos de uso do YouTube não permitem isso: use por
> sua conta e risco, nos seus servidores. O YouTube também recusa o endereço IP de servidores em
> nuvem com frequência (veja **Quando o YouTube bloqueia**). No modo padrão (`app`), o yt-dlp só
> busca (nomes, playlists e a mistura do autoplay) e o som vem do player oficial do YouTube.

## O que precisa

- O Concord com o **servidor de voz (LiveKit) ligado** (`LIVEKIT_URL` no servidor). Bots só entram
  em chamada pelo LiveKit; no modo P2P o `!play` responde que não dá.
- Rodando à parte: um bot criado em **Meus bots**.
- Para rodar no seu PC: Node 24, [ffmpeg](https://ffmpeg.org) e yt-dlp no PATH (ou indique os
  caminhos em `FFMPEG_PATH` e `YTDLP_PATH`). No contêiner já vem tudo.

## Criar o bot

1. No app, abra o menu da sua conta (embaixo da lista de canais) › **Meus bots** e crie o bot
   (o nome `Groove` e uma foto, se quiser). Copie o token: ele só aparece agora (se perder, use
   **Gerar novo token**).
2. Em **Link para adicionar**, marque **Ver canais**, **Enviar mensagens**, **Conectar** e **Falar**,
   abra o link e escolha o servidor. Repita para cada servidor.

## Rodando no seu PC

1. Copie `.env.example` para `.env` e preencha pelo menos o `GROOVE_TOKEN`.
2. Na raiz do repositório (o Groove é um dos workspaces):

   ```powershell
   npm install
   npm run dev -w bots/groove
   ```

   (O `npm run dev` da raiz já liga o Groove que vem em todo servidor; rode este só para um bot seu,
   com `GROOVE=off` no servidor se os dois usarem o mesmo prefixo.)

   Ao conectar aparece `[groove] conectado como @… em N servidor(es)`. Entre numa chamada do
   servidor e mande `!play` com o nome de uma música num canal de texto.

## Deixando ligado no Easypanel

O `Dockerfile` desta pasta roda o Groove num contêiner com ffmpeg e yt-dlp, ao lado do servidor do
Concord. Faça os passos de **Criar o bot** no site publicado e depois, no projeto do Easypanel onde
está o servidor:

1. **Criar serviço › App**, com o nome `groove`.
2. **Fonte:** o mesmo repositório do GitHub do servidor, branch `master`. O caminho de build é a
   **raiz** do repositório (`/`).
3. **Build:** tipo **Dockerfile**, arquivo `bots/groove/Dockerfile`.
4. **Ambiente** (variáveis):

   ```
   GROOVE_TOKEN=<o token do bot>
   GROOVE_URL=https://<o endereço público do site>
   ```

5. **Montagens:** nenhuma. Prefixo, volume e autoplay de cada servidor ficam no armazenamento do bot,
   no próprio Concord.
6. **Domínios e portas:** nenhum. O Groove não recebe conexões: conecta no Concord e no LiveKit
   (o endereço do LiveKit vem do próprio Concord, o mesmo que o navegador usa).
7. **Implantar.** Nos logs do serviço aparecem a versão do yt-dlp e `[groove] conectado como @…`.

A cada vez que liga, o contêiner atualiza o yt-dlp (o YouTube muda sempre, e uma versão velha para
de tocar). Se algo parar de tocar de repente, reiniciar o serviço costuma resolver. Quando o Concord
é reimplantado, o Groove reconecta sozinho e volta para a chamada onde estava.

## Variáveis

No Groove que vem com o servidor, o servidor preenche o token e os endereços; `YTDLP_PATH`,
`FFMPEG_PATH`, `GROOVE_AUDIO`, `GROOVE_YTDLP_*` e `GROOVE_DEBUG` definidos no serviço do servidor
chegam a ele.

| Variável | O que é |
|---|---|
| `GROOVE_TOKEN` | o token do bot (obrigatório) |
| `GROOVE_URL` | endereço da API do Concord (padrão `http://localhost:3001`) |
| `GROOVE_PUBLIC_URL` | endereço que as pessoas abrem, se for outro (padrão: o `GROOVE_URL`) |
| `GROOVE_AUDIO` | `app` (padrão): cada um ouve no próprio app; `servidor`: o bot manda o áudio pela chamada |
| `GROOVE_STORAGE` | `arquivo` guarda as configurações no `GROOVE_DATA`, em vez de no Concord |
| `GROOVE_DATA` | arquivo das configurações com `GROOVE_STORAGE=arquivo` (padrão `data/groove.json`) |
| `YTDLP_PATH` | caminho do yt-dlp (padrão `yt-dlp`; no contêiner já vem certo) |
| `FFMPEG_PATH` | caminho do ffmpeg (padrão `ffmpeg`) |
| `GROOVE_YTDLP_COOKIES` | arquivo de cookies do YouTube (formato Netscape), veja abaixo |
| `GROOVE_YTDLP_ARGS` | opções a mais para o yt-dlp, separadas por espaço |
| `GROOVE_YTDLP_JS` | interpretador de JavaScript do yt-dlp (padrão `node`) |
| `GROOVE_YTDLP_UPDATE` | `0` não atualiza o yt-dlp ao ligar |
| `GROOVE_DEBUG` | `1` mostra no log quanto áudio está saindo |

## Quando o YouTube bloqueia

Servidores em nuvem às vezes recebem do YouTube um "confirme que você não é um robô". No modo
`app` (o padrão) isso quase não pesa: o áudio nunca sai do servidor, e links de vídeo são lidos sem o
yt-dlp. Só buscas, playlists e o autoplay usam o yt-dlp. Se até a busca for bloqueada (ou no modo
`servidor`), o Groove responde no chat que o YouTube está pedindo login (bloqueio de robôs). O que
fazer:

1. Reinicie o serviço (atualiza o yt-dlp). No Groove que vem com o servidor, é o serviço do servidor.
2. Se continuar, exporte os cookies do YouTube de uma conta **descartável** (nunca a sua principal:
   o YouTube pode suspender a conta) com uma extensão de "cookies.txt", coloque o arquivo no
   contêiner (no Easypanel, **Montagens › Arquivo**, por exemplo em `/app/cookies.txt`) e defina
   `GROOVE_YTDLP_COOKIES=/app/cookies.txt` (no serviço do servidor, para o Groove que vem com ele).

## Cada um ouve no próprio app

- Quem pede música (`!play` ou pelo painel) já ouve. Para os outros da chamada aparece no canto da
  tela o convite com a capa: **Ouvir junto** ou **Agora não**. O painel do Groove também tem o botão
  **Ouvir junto** / **Ouvindo**.
- Quem ouve ganha, no canto da tela, o player com o vídeo, a barra, pausar e pular (valem para
  todos), o **seu** volume, a fila e **Parar de ouvir**. Ele continua tocando em qualquer tela do app
  enquanto você está na chamada e se acerta sozinho com o Groove se escapar mais de 2,5 s.
- **Transição:** no fim de cada música, a próxima já entra por cima (a que acaba abaixa enquanto a
  nova sobe), venha ela da fila ou do autoplay, igual para todo mundo. Vem ligada com 6 s;
  `!crossfade 10` muda, `!crossfade off` desliga, e o botão **Transição** do painel liga e desliga.
  Pular, voltar ou ir para um tempo trocam na hora, e a última música da fila (sem autoplay) toca
  até o fim.
- Na chamada, quem está ouvindo ganha um fone por cima da foto (e um fone pequeno ao lado do nome
  na lista do canal). No app de Windows, o overlay do jogo mostra a música que você ouve com a capa,
  como o do Spotify.
- Quando o dono do vídeo não deixa tocar fora do YouTube, o Groove procura outra versão da mesma
  música e avisa; sem outra versão, pula. O autoplay também evita esses vídeos. Se só o player de
  uma pessoa não toca, a música dos outros continua; se nenhum player toca 3 seguidas, ele para a
  fila e avisa.
- **Nenhuma música toca?** Abra o Concord pelo endereço com nome (`http://localhost:3000`, o seu
  domínio), não pelo número de IP (`http://127.0.0.1:3000`, `http://192.168…`): aberto por IP, o
  YouTube costuma recusar o player em toda música (erro 150; visto com `127.0.0.1`).
- `!volume` responde que cada um ajusta o próprio volume, e SoundCloud não toca neste modo.
- A votação para pular conta só quem está ouvindo.

## Painel na chamada

Quem está na chamada com o Groove clica no quadro dele (ou na etiqueta com a música, em cima do
quadro) e abre o painel ao lado:

- a música com a capa, quem pediu e a barra (clique num ponto para ir até ele);
- repetir (desligado › fila › música), voltar, pausar/continuar, pular e embaralhar;
- o volume: no modo `app`, o seu (o mesmo do player do canto); no modo `servidor`, o do Groove para
  todos (o volume só seu fica no nome do quadro, como de qualquer pessoa);
- a caixa para pôr música (nome ou link) ou buscar e escolher entre 5 resultados (pôr na fila ou
  tocar agora);
- a fila: tocar agora, subir, descer e tirar, e qual vem pelo autoplay quando ela está vazia;
- **Autoplay**, **Transição** e **Ouvir junto** (esses dois no modo `app`) e **Desconectar** no rodapé.

Cada botão roda o comando do chat com o mesmo nome (`pause`, `skip`, `volume`, `move`...): valem as
mesmas regras do cargo DJ e da votação, e a resposta aparece no painel em vez de no chat.

## Comandos

O prefixo padrão é `!` e cada servidor escolhe o seu com `!prefix`. Mencionar o bot mostra o
prefixo. Todo comando tem nome em inglês e em português.

| Comando | Outros nomes | O que faz |
|---|---|---|
| `!play <música ou link>` | `p`, `tocar`, `toca` | toca ou põe no fim da fila; aceita busca, vídeo, playlist (até 100), SoundCloud e música do Spotify |
| `!playtop <…>` | `pt`, `topo` | põe no começo da fila 🎧 |
| `!playskip <…>` | `ps`, `tocaragora` | toca agora, pulando a atual 🎧 |
| `!search <busca>` | `buscar`, `procurar` | mostra 5 resultados; responda com o número (ou `cancelar`) |
| `!join` | `entrar`, `vem` | entra na sua chamada |
| `!leave` | `dc`, `sair`, `tchau` | sai da chamada e limpa a fila 🎧 |
| `!np` | `nowplaying`, `tocando`, `agora` | a música atual, com barra de progresso e link |
| `!queue [página]` | `q`, `fila`, `lista` | a fila, 10 por página, com o tempo total e o próximo do autoplay |
| `!skip` | `s`, `next`, `pular` | pula; com mais gente na chamada, vira votação |
| `!forceskip` | `fs`, `pularja` | pula sem votação 🎧 |
| `!skipto <n>` | `st`, `pularpara` | pula para a posição `n` da fila 🎧 |
| `!back` | `voltar`, `anterior` | volta para a música anterior 🎧 |
| `!pause` / `!resume` | `pausar` / `continuar` | pausa e continua 🎧 |
| `!seek <tempo>` | `irpara` | vai para o tempo (`90`, `1:30`, `1m30s`) 🎧 |
| `!forward [s]` / `!rewind [s]` | `avancar` / `retroceder` | avança ou volta (10 s se não disser) 🎧 |
| `!replay` | `recomecar`, `denovo` | recomeça a música 🎧 |
| `!volume [0–200]` | `vol`, `v` | mostra ou muda o volume (mudar é 🎧) |
| `!stop` | `parar` | para e limpa a fila, mas continua na chamada 🎧 |
| `!clear` | `limpar` | limpa a fila 🎧 |
| `!remove <n>` | `rm`, `tirar` | tira da fila (a sua música, ou qualquer uma com 🎧) |
| `!move <de> <para>` | `mv`, `mover` | muda a posição na fila 🎧 |
| `!shuffle` | `embaralhar` | embaralha a fila 🎧 |
| `!loop [off\|track\|queue]` | `repetir` | repete a música (ou a fila, ou nada) 🎧 |
| `!loopqueue` | `lq`, `repetirfila` | repete a fila 🎧 |
| `!removedupes` | `tirarrepetidas` | tira músicas repetidas da fila 🎧 |
| `!leavecleanup` | `limparausentes` | tira da fila as músicas de quem saiu da chamada 🎧 |
| `!autoplay` | `ap`, `radio` | liga ou desliga o autoplay (vem ligado) 🎧 |
| `!crossfade [1–12\|off]` | `cf`, `fade`, `transicao` | mostra ou muda a transição no fim de cada música (vem com 6 s; só no modo `app`; mudar é 🎧) |
| `!announce` | `avisos` | liga ou desliga o aviso de cada música que começa (Gerenciar servidor) |
| `!prefix [novo]` | `prefixo` | mostra ou troca o prefixo, até 5 caracteres (trocar: Gerenciar servidor) |
| `!ping` | | tempo de resposta |
| `!help` | `ajuda`, `comandos` | a lista de comandos |

## Quem controla a música (🎧)

- **Sem cargo chamado `DJ`** no servidor, todo mundo que está na chamada com o bot usa tudo.
- **Com um cargo `DJ`**, os comandos marcados com 🎧 ficam para quem tem o cargo, quem tem
  Gerenciar canais ou quem está sozinho com o bot na chamada.
- **Pular:** quem pediu a música pula na hora, e também quando há até 2 pessoas na chamada (ou o DJ,
  se existir o cargo). Fora isso, é votação: metade de quem está ouvindo, arredondada para cima.
- Para tocar, pular, mexer na fila etc., é preciso estar na mesma chamada que o bot.

## Autoplay

Quando a fila acaba e o autoplay está ligado (padrão), o Groove pega a mistura do YouTube da última
música e escolhe uma que ainda não tocou, com duração de música (1 a 10 minutos), sem coletâneas e
sem outra versão da mesma música. Ele mostra no `!queue` qual vem depois e já deixa pronta para
emendar sem pausa. Músicas do autoplay aparecem com 📻.

## Quando ele sai sozinho

- Sozinho na chamada por 2 minutos.
- Sem nada tocando por 5 minutos (fila vazia e autoplay desligado).
- Pausado por 30 minutos.
- Ao ser expulso da chamada ou do servidor, ou se o token for trocado.

Ele avisa no canal de texto onde a música foi pedida.

## Como é feito

```
src/
  index.ts      liga tudo e lê as variáveis
  commands.ts   os comandos e as respostas
  player.ts     a música de um servidor: fila, relógio (modo app) ou ffmpeg (modo servidor), posição,
                quem está ouvindo, autoplay
  voice.ts      a entrada na chamada (Socket.IO) e o áudio no LiveKit
  sources.ts    yt-dlp (busca, playlists, mistura do YouTube, endereço do áudio) e oEmbed (links e
                se o vídeo toca fora do YouTube)
  queue.ts      a fila (repetição, mover, embaralhar...)
  autoplay.ts   a escolha da próxima música no mesmo estilo
  links.ts      o que é cada link
  store.ts      configurações por servidor
  panel.ts      o painel da chamada: o estado que vai para o app e as ações que voltam
  sdk/          o mesmo SDK pequeno do Lorito, com a lista de quem está em cada chamada
```

No modo `app`, o bot só guarda o relógio (em que segundo a música está) e o manda no estado do
painel; o app de cada um (`web/src/components/BotMusic.tsx`) toca no player do YouTube e se acerta
por ele. No modo `servidor`, o áudio sai do ffmpeg em PCM 48 kHz estéreo e vai, em blocos de 10 ms,
para uma faixa de microfone publicada no LiveKit, com 400 ms de folga. Os testes ficam em
`tests/groove.mjs` e `tests/groove-app.mjs` (veja `tests/README.md`).
