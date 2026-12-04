# V13: atividades (jogos web na chamada)

## Problema
Numa chamada de voz, o pessoal quer jogar alguma coisa junto sem sair da conversa nem instalar nada.

## Comportamento
- Na chamada (de servidor ou privada), o botão de controle (controle de videogame) abre a janela **Atividades**: os jogos que vêm com o OpenDiscord e os que o pessoal do servidor enviou.
- **Jogar** abre o jogo para o canal. Ele aparece no palco da chamada como um quadro a mais (com a etiqueta "JOGO"), do mesmo jeito que uma transmissão, e quem está na chamada ouve um aviso e vê o convite **Entrar no jogo** com quem já está jogando.
- Cada pessoa joga na própria tela: o jogo roda no app de cada um. Jogos para vários jogadores conversam entre si pelo SDK (mensagens para todos ou para um jogador).
- Um jogo por canal de voz de cada vez. Quem abriu é o **anfitrião** (coroa); se ele sair, o anfitrião passa para quem entrou depois. Quando o último jogador sai, a atividade acaba.
- Na lista de canais, quem está jogando aparece com a etiqueta "JOGANDO"; clicar nela leva para o jogo.
- O jogo não para quando a pessoa sai da tela da chamada: ele vira uma janelinha no canto e volta para o palco, no mesmo ponto, ao voltar para a chamada. Dá para colocar em tela cheia.
- **Sair** fecha o jogo só para você. **Encerrar para todos** fecha para todo mundo: pode quem abriu, o anfitrião ou quem pode mover membros na voz. Quando o jogo acaba por outra pessoa, aparece o aviso "A atividade foi encerrada."
- Se a conexão cair no meio, ao reconectar a pessoa volta para o jogo sozinha.

### Quem pode
- Abrir um jogo: quem pode transmitir vídeo no canal.
- Enviar um jogo ou adicionar por link: qualquer membro do servidor (nas conversas privadas só há os jogos que vêm com o OpenDiscord).
- Apagar um jogo: quem enviou ou quem pode gerenciar o servidor. Apagar encerra as partidas abertas dele. Enviar, adicionar e apagar ficam no registro de auditoria.

### Enviar um jogo
- Um arquivo `.html` (jogo de um arquivo só) ou um `.zip` com o site do jogo (o `index.html` na raiz do zip ou numa pasta só, que é descartada). Um `icon.png` na raiz vira o ícone.
- Limites: 40 MB por envio (até 48 MB descompactado e 500 arquivos), 25 jogos e 300 MB por servidor, 5 jogos por membro (contando os por link).

### Adicionar por link
- **Adicionar por link**: o link de um jogo que já está na web (ex.: `https://lolidle.com/jogar`), o nome (sugerido pelo endereço) e a descrição. Só `https`; não vale um link do próprio servidor nem um que já esteja na lista.
- Ao adicionar, o servidor busca a página (só os cabeçalhos, com as mesmas proteções da prévia de links: endereço público, cada redirecionamento conferido, 6 s) e vê se o site deixa ser aberto dentro de outro (`frame-ancestors` da CSP; sem ela, `X-Frame-Options`). Site que não existe, não responde ou dá erro (404, 500…) não entra. Cada pessoa pode fazer o servidor buscar até 10 links por minuto.
- Na hora de jogar:
  - **Site que deixa**: abre no palco como os outros jogos (janelinha, tela cheia), com o botão **Abrir fora** caso o site não funcione dentro.
  - **Site que não deixa** (como o LoLdle, o Poki e o Google):
    - **No app de Windows** o jogo abre dentro do app mesmo assim: numa segunda página (outro WebView2) dentro da janela, por cima do quadro. Para o site é uma página comum, não uma moldura, então a trava não vale. A página acompanha o quadro (palco, janelinha no canto, tela cheia) e se esconde quando algo do app fica por cima dela (uma janela, um menu, um balão); avisos (o de baixo, "Insígnia nova!") não a escondem. Tem **Abrir fora** como os outros. Apps de antes desta versão continuam abrindo no navegador padrão.
    - **No navegador** (e no app Android) cada pessoa joga numa janela à parte (aba nova). O palco mostra o jogo, quem está jogando e **Abrir o jogo** para abrir de novo; o card diz "abre numa janela à parte" e quem adiciona é avisado.
- O jogo por link não tem arquivos aqui (não ocupa os 300 MB) e não tem ícone (aparece um globo). Se usar o SDK, ele funciona como nos jogos enviados.

### Segurança
- O jogo roda isolado: numa moldura sem acesso ao app, à conta, aos cookies, ao armazenamento do navegador nem à API do OpenDiscord. O servidor manda os arquivos com uma política que reforça o isolamento mesmo se o arquivo for aberto direto.
- O jogo por link roda na origem do próprio site (por isso o link do próprio servidor é recusado, inclusive em outra porta): também não alcança o app. A moldura não deixa o site trocar a página do app (sem `allow-top-navigation`) nem abrir `prompt()`/`alert()` por cima dele (sem `allow-modals`); links que o jogo abrir vão para uma janela à parte.
- No app de Windows, a página do jogo (site que não deixa abrir em moldura) não chama nenhum comando do app: eles valem só para a página principal (a capability é da página `main`, não da janela). Ela nunca carrega o endereço do servidor (nem em outra porta); microfone, câmera, notificações, localização e downloads são negados sem perguntar; janelas que ela abre vão para o navegador padrão. Recarregar a página do app fecha o jogo.
- O jogo só fala com o app pelo SDK: entrar, ver os jogadores, mandar mensagens (até 16 KB cada, até 60 por segundo por jogador) e guardar dados.
- O que o jogo guarda (o save) fica no app de quem joga, separado por pessoa e por jogo: até 512 mil caracteres por chave e 1 milhão por jogo.

### Jogo que vem junto
- **Choque de Aura**: um jogo de um jogador (cada um joga o seu), compilado para WebAssembly a partir do jogo de Windows. O save fica no app de quem joga.

## Implementação
- Servidor:
  - `server/src/activities.ts`: catálogo (jogos que vêm junto em `server/activities/games/<pasta>/manifest.json`, enviados na tabela `activity_games`, migração 54; os por link nas colunas `url` e `embed`, migração 56), limites, leitura do zip (`server/src/zip.ts`) e a conferência do link (`allowsFraming`, `checkGameLink`).
  - `server/src/linkPreview.ts`: `probeUrl` busca só os cabeçalhos com as proteções da prévia de links.
  - `server/src/routes/activities.ts`: listar, enviar, adicionar por link (`POST /api/servers/:id/activities/link`), apagar; arquivos em `/api/activities/files/:id/*` com `Content-Security-Policy: sandbox allow-scripts allow-pointer-lock`; SDK em `/api/activities/sdk.js`.
  - `server/src/realtime.ts`: a sessão de cada canal de voz fica na memória (`act:start`, `act:join`, `act:leave`, `act:stop`, `act:send` → `act:msg`, estado em `act:state`); sair da voz sai do jogo.
- App:
  - `web/src/voice/activity.ts`: estado, ações e a ponte por `postMessage` com o jogo (SDK, mensagens, storage no `localStorage` do app).
  - `web/src/components/Activities.tsx`: quadro no palco, moldura do jogo (palco, janelinha, tela cheia; a área do jogo aberto pelo app de Windows; ou o aviso do jogo aberto à parte) e janela de atividades com o envio e o link.
  - `web/src/voice/gameView.ts`: no app de Windows, diz ao app onde fica o quadro e quando esconder o jogo (confere uma grade de pontos com `elementFromPoint`).
- App de Windows: `desktop/src-tauri/src/game_view.rs` (comandos `game_view_open`, `game_view_place`, `game_view_close`; a página do jogo é uma webview filha da janela, recurso `unstable` do Tauri).
- SDK: `server/activities/sdk.js` (funciona também fora do OpenDiscord, com um jogador só e `localStorage`).

## Teste
- `tests/api-atividades.mjs`: envio, jogos por link (com um site local: o que deixa e o que não deixa abrir dentro, os recusados, o limite de buscas), limites, arquivos e cabeçalhos, apagar, auditoria e a sessão pelo socket (abrir, entrar, mensagens, anfitrião, encerrar).
- `tests/link-fetch.mjs`: o servidor buscando um site pelo nome e a regra de `X-Frame-Options`/`frame-ancestors`.
- Testado à mão em dois navegadores (Edge): isolamento, SDK, save, mensagens, janelinha sem recarregar, troca de anfitrião, encerrar e o Choque de Aura do começo ao jogo; por link, o formulário, o site dentro da chamada (na origem dele, sem trocar a página do app nem abrir `prompt()`), **Abrir fora** e o site que abre numa janela à parte para quem abre e para quem entra.
- Testado no app de Windows (build de teste contra o servidor local, com o Poki): o jogo abre dentro do app no tamanho do quadro, some debaixo da janela de atividades e volta ao fechar, acompanha a janelinha no canto (com o aviso de insígnia por cima) e a tela cheia (também com um clique do mouse do Windows estando o teclado no jogo), não chama os comandos do app, fecha ao sair do jogo e ao recarregar a página; a página do app continua chamando os comandos dela.
