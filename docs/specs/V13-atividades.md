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
- Enviar um jogo: qualquer membro do servidor (nas conversas privadas só há os jogos que vêm com o OpenDiscord).
- Apagar um jogo: quem enviou ou quem pode gerenciar o servidor. Apagar encerra as partidas abertas dele. Enviar e apagar ficam no registro de auditoria.

### Enviar um jogo
- Um arquivo `.html` (jogo de um arquivo só) ou um `.zip` com o site do jogo (o `index.html` na raiz do zip ou numa pasta só, que é descartada). Um `icon.png` na raiz vira o ícone.
- Limites: 40 MB por envio (até 48 MB descompactado e 500 arquivos), 25 jogos e 300 MB por servidor, 5 jogos por membro.

### Segurança
- O jogo roda isolado: numa moldura sem acesso ao app, à conta, aos cookies, ao armazenamento do navegador nem à API do OpenDiscord. O servidor manda os arquivos com uma política que reforça o isolamento mesmo se o arquivo for aberto direto.
- O jogo só fala com o app pelo SDK: entrar, ver os jogadores, mandar mensagens (até 16 KB cada, até 60 por segundo por jogador) e guardar dados.
- O que o jogo guarda (o save) fica no app de quem joga, separado por pessoa e por jogo: até 512 mil caracteres por chave e 1 milhão por jogo.

### Jogo que vem junto
- **Choque de Aura**: um jogo de um jogador (cada um joga o seu), compilado para WebAssembly a partir do jogo de Windows. O save fica no app de quem joga.

## Implementação
- Servidor:
  - `server/src/activities.ts`: catálogo (jogos que vêm junto em `server/activities/games/<pasta>/manifest.json`, enviados na tabela `activity_games`, migração 54), limites e leitura do zip (`server/src/zip.ts`).
  - `server/src/routes/activities.ts`: listar, enviar, apagar; arquivos em `/api/activities/files/:id/*` com `Content-Security-Policy: sandbox allow-scripts allow-pointer-lock`; SDK em `/api/activities/sdk.js`.
  - `server/src/realtime.ts`: a sessão de cada canal de voz fica na memória (`act:start`, `act:join`, `act:leave`, `act:stop`, `act:send` → `act:msg`, estado em `act:state`); sair da voz sai do jogo.
- App:
  - `web/src/voice/activity.ts`: estado, ações e a ponte por `postMessage` com o jogo (SDK, mensagens, storage no `localStorage` do app).
  - `web/src/components/Activities.tsx`: quadro no palco, moldura do jogo (palco, janelinha, tela cheia) e janela de atividades com o envio.
- SDK: `server/activities/sdk.js` (funciona também fora do OpenDiscord, com um jogador só e `localStorage`).

## Teste
- `tests/api-atividades.mjs`: envio, limites, arquivos e cabeçalhos, apagar, auditoria e a sessão pelo socket (abrir, entrar, mensagens, anfitrião, encerrar).
- Testado à mão em dois navegadores (Edge): isolamento, SDK, save, mensagens, janelinha sem recarregar, troca de anfitrião, encerrar e o Choque de Aura do começo ao jogo.
