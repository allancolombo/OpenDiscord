# Testes

## Placar do CS2

```powershell
node --import tsx --test tests/cs2.mjs
```

Sem rede: confere os nomes em português do mapa ("de_dust2" vira "Dust II"), do modo e da arma, o placar
do lado da pessoa (TR ou CT), o número da rodada, o resultado e o texto curto do placar. Também confere a
limpeza no servidor: mapa, modo, lado, rodadas, bomba e arma fora do formato viram vazio, e números e o
nome têm limite. A leitura do jogo (integração de estado do CS2, `desktop/src-tauri/src/cs2.rs`) tem testes
em Rust:

```powershell
cd desktop/src-tauri; cargo test --lib cs2::
```

Eles conferem o placar da própria pessoa, os números dela quando morre e assiste um colega, o fim de
jogo virando "última partida" uma vez só, a leitura das bibliotecas da Steam e o arquivo de configuração.

## Visual do Valorant

```powershell
node --import tsx --test tests/valorant-art.mjs
```

Sem rede: confere o nome do agente e do mapa (como o app desktop manda, com "KAY/O" e "Campo de treino")
virando o id do valorant-api.com, os endereços do rosto, do corpo inteiro e da faixa do mapa, e o elo
("Ouro 2", "Radiante") virando o número do elo do jogo e o ícone. Também confere as cores do cartão por
agente (as da ultimate; agente novo usa a cor do fundo dele no jogo; sem agente, o vermelho).

## Música do perfil (Turbo) — links e trecho

```powershell
node --import tsx --test tests/profile-music.mjs
```

Sem rede nem banco: confere os links aceitos (YouTube, YouTube Music e músicas do Spotify, com o segundo
do `t=`) e os recusados com o motivo (playlist, álbum, artista, link curto do Spotify, SoundCloud, outros
sites), a leitura da página da música do Spotify (título, artista e duração), a ordem de tentar os vídeos
da busca no YouTube (primeiro os de duração parecida, sem transmissões ao vivo) e o início do trecho de
30 s (nunca depois do fim da música). Também confere qual jogo favorito ganha o visual do Concord (CS2,
Valorant, LoL e Deadlock, pelo appid da Steam, pelo exe ou pelo nome do jogo).

## Insígnias — regras que não precisam de banco

```powershell
node --import tsx --test tests/badge-catalog.mjs
```

Sem rede nem banco: confere que toda insígnia fixa pode ser escondida do perfil, os níveis da Mente
Brilhante (ideias aprovadas) e os nomes reservados de quem faz o Concord (`DEVELOPER_USERNAMES`), que
ganham a insígnia Desenvolvedor do Concord. A gravação no banco está no teste U8/U9 (`api-u8.mjs`).

## Triunfo e Resiliência — quais partidas contam

```powershell
node --import tsx --test tests/game-results.mjs
```

Sem rede nem banco: confere quais partidas que o app manda viram vitória ou derrota (empate, personalizada,
fim antigo demais ou no futuro ficam de fora). A gravação no banco está no teste U8/U9 (`api-u8.mjs`). A
leitura do resultado no LoL e no Valorant tem testes em Rust (`lol.rs` e `valorant.rs`).

## Visual Hextech do LoL

```powershell
node --import tsx --test tests/lol-hextech.mjs
```

Sem rede: confere o nome do campeão (em português ou inglês, com acento e apóstrofo) virando o id do
Data Dragon da Riot, os endereços dos retratos e do splash, e o elo (tier, divisão, PdL e cor da gema).

## Placar do Deadlock

```powershell
node --import tsx --test tests/deadlock.mjs
```

Sem rede: monta o placar com respostas de exemplo da API da comunidade (deadlock-api.com): vitórias e
derrotas do dia, última partida, partida ao vivo com os dois times, elo e modos. Também confere a
limpeza no servidor: imagens só do deadlock-api.com, textos e números limitados e no máximo 12 jogadores.

## Promoções de jogos

O cofre tem testes adicionais: `node --import tsx --test tests/secret-crypto.mjs` e,
com `DATABASE_URL` apontando ao banco `_test`, `node --import tsx --test tests/api-integration-secrets.mjs`.
O segundo testa autorização, confirmação de senha, login recente sem senha, limite de tentativas,
criptografia real no PostgreSQL, migração do ambiente, adulteração, revogação e rotação da chave mestra.
Execute os testes de integração separadamente: usam a integração global `itad` no banco de testes.

```powershell
node --import tsx --test tests/game-deals.mjs
$env:DATABASE_URL='postgres://opendiscord:opendiscord@localhost:5432/opendiscord_deals_test'
node --import tsx --test tests/api-game-deals.mjs
```

Crie o banco terminado em `_test` antes de executar o teste de integração. Ele aplica
as migrações e remove os próprios dados ao terminar. Usa PostgreSQL real e respostas
simuladas da IsThereAnyDeal; não precisa de chave e não consulta lojas reais. Cobre
filtros, moeda, expiração, permissões, uma consulta só para vários servidores, consulta concorrente,
deduplicação, canal sem mensagens nem não lidas, pausa, erros externos e exclusão do canal.

## Áudio da transmissão desktop

```powershell
node --experimental-vm-modules --test tests/screen-audio.mjs
cargo test --manifest-path desktop/src-tauri/Cargo.toml loopback_pcm_over_websocket -- --ignored --nocapture
```

O teste JavaScript verifica áudio estéreo, buffer limitado, recuperação após silêncio,
encerramento e falhas de inicialização/conexão. O teste Rust requer Windows com serviço
de áudio e saída disponíveis: reproduz um sinal muito baixo no próprio processo e
confere PCM não silencioso recebido pelo WebSocket real da captura WASAPI.

Para validar a chamada completa, use dois clientes: compartilhe uma janela com som,
confirme som e volume independente no receptor, pare e reinicie a transmissão.
Ao compartilhar uma tela inteira, confirme que a voz da chamada não retorna na live.
A captura por processo requer Windows build 20348 ou superior; versões anteriores
continuam transmitindo vídeo e exibem aviso de áudio indisponível. É necessário
atualizar tanto o desktop quanto a página web para habilitar a captura de áudio.

## Reconexão de voz

```powershell
node --experimental-vm-modules --test tests/voice-recovery.mjs
```

Executa o motor e o estado de voz reais com mídia, socket e relógio simulados;
requer Node.js com `stripTypeScriptTypes` (22.13 ou superior). Cobre retomada após
reinício, timeout, recarga durante indisponibilidade, preservação de mute/deafen,
cancelamento por saída/expulsão e respostas atrasadas. Não requer banco ou microfone.
Não substitui o teste de áudio entre navegadores com o servidor real.

## Indicador de quem fala

```powershell
node --test tests/speaking-meter.mjs
```

Carrega `web/src/voice/speaking.ts` direto no Node (24 ou superior, que remove os tipos
sozinho) e lê fala sintética do jeito que o motor lê o `AnalyserNode`. Confere que fala baixa
(-42 dB, comum com a supressão por IA, que desliga o ganho automático) e palavras curtas
acendem o verde, que ele não pisca entre as sílabas, que silêncio e ruído residual não acendem
e que mutar apaga na hora. Não requer navegador, banco ou microfone.

## Folga da transmissão (V14)

```powershell
node --test tests/stream-buffer.mjs
```

Carrega `web/src/voice/streamBuffer.ts` direto no Node (24 ou superior). Confere a folga de quem
assiste (perto do mínimo numa internet boa; com perda, um ping por reenvio que a perda pede; sobe
na hora, segura depois de travar, desce no máximo 10% por leitura; limites de cada modo) e a cópia
de quem transmite (baixa depois de 2 leituras ruins, sobe um nível por vez, mesmo FPS, texto nítido
segura a resolução). Não requer navegador, banco ou microfone. O resultado em navegador, com rede
ruim simulada, está em `docs/specs/V14-folga-da-transmissao.md`.

## B1 — webhooks de entrada

Use Node.js compatível com o projeto, dependências instaladas (`npm ci`) e um PostgreSQL
isolado. O teste cria usuários e servidores descartáveis. Não use o banco de desenvolvimento
com dados reais: o script exige um nome de banco terminado em `_test`.

Exemplo no PowerShell, com uma porta de teste livre:

```powershell
docker run --detach --name opendiscord-b1-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_b1_test -p 127.0.0.1:55439:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55439/opendiscord_b1_test'
$env:UPLOADS_DIR = 'data/b1-test-uploads'
node --import tsx server/src/index.ts --port=3309
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55439/opendiscord_b1_test'
$env:B1_BASE_URL = 'http://127.0.0.1:3309'
node tests/api-b1.mjs
```

O teste confere autenticação, gestão, isolamento de canal privado, validação do payload,
hash do segredo, evento Socket.IO, histórico, respostas, busca, fixadas, moderação,
limites concorrentes, renovação, revogação, auditoria e exclusão do canal.
Ele não testa a conectividade de um fornecedor externo nem uma implantação pública.

## B2 — bots

Mesmo cuidado do B1: PostgreSQL isolado, banco terminado em `_test`.

```powershell
docker run --detach --name opendiscord-b2-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_b2_test -p 127.0.0.1:55441:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55441/opendiscord_b2_test'
$env:UPLOADS_DIR = 'data/b2-test-uploads'
node --import tsx server/src/index.ts --port=3310
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55441/opendiscord_b2_test'
$env:B2_BASE_URL = 'http://127.0.0.1:3310'
node tests/api-b2.mjs
```

O teste confere o pedido de autorização para criar bots (403 sem ela, pedido esperando, 409 ao
pedir de novo), a criação da aplicação (token guardado como hash, sem login por senha), aplicação
privada, quem pode adicionar o bot e o que pode conceder, o evento `member:join`, o cargo do bot,
a auditoria, as rotas bloqueadas para bots, DMs e amizades recusadas, mensagens pelo socket e pela
API, a renovação do token derrubando a conexão, a saída do servidor apagando o cargo, a exclusão
da aplicação e o limite de 10 por conta. Passa com o Lorito ligado (ele entra em todo servidor
criado e não atrapalha as contagens) e com `LORITO=off`. Não testa os comandos do Lorito: para
eles, use os de `bots/lorito/README.md` num canal de um servidor de teste.

O teste também cobre o bot em chamada de voz (B3). Com o LiveKit ligado no servidor (`LIVEKIT_URL`
etc.), confere que o bot entra num canal de voz, recebe o token do LiveKit, aparece ensurdecido e
que uma segunda conexão dele no mesmo servidor tira a primeira com aviso. Sem LiveKit, confere que a
entrada é recusada.

## B3 — Groove, o bot de música

Partes que não precisam de rede (fila, links, Spotify, tempos, textos e a escolha do autoplay):

```powershell
node --test tests/groove.mjs
```

O player do modo `app` (cada um ouve no próprio app) roda de verdade, compilado, com relógio falso e
chamada, chat e YouTube de mentira: a música acabando pelo relógio, pausa, duração contada pelo player,
vídeo que não toca fora do YouTube, quem está ouvindo, o autoplay e a transição entre músicas:

```powershell
npm run build -w bots/groove
```

```powershell
node --test tests/groove-app.mjs
```

O teste importa o TypeScript do bot direto: rode `npm install` na raiz antes (o Groove é um dos
workspaces).

Para ouvir de verdade, é preciso o Concord com o LiveKit ligado (o bot entra na chamada nos dois
modos). No Windows dá para usar o
`livekit-server.exe` do GitHub do LiveKit em modo de desenvolvimento:

```powershell
.\livekit-server.exe --dev --bind 127.0.0.1 --node-ip 127.0.0.1
```

(`--node-ip` evita que ele anuncie o IP de uma VPN.) Suba o Concord com
`LIVEKIT_URL=ws://localhost:7880`, `LIVEKIT_API_KEY=devkey` e `LIVEKIT_API_SECRET=secret` (e
`YTDLP_PATH` se o yt-dlp não estiver no PATH). O Groove vem com o servidor: no log aparece
`[groove] conectado como @…`, e ele já está em todo servidor. Entre na chamada pelo navegador e
confira, num canal de texto:

No modo padrão (`app`):

1. `!play` com o nome de uma música: o bot entra, avisa `Tocando`, e no canto da tela de quem pediu
   aparece o player do Groove tocando; a foto ganha o fone.
2. Em outro navegador, com outra conta na chamada, aparece o convite: **Ouvir junto** toca no mesmo
   ponto; **Agora não** fecha o convite.
3. Pausar e pular pelo player valem para todos; o volume do player é só seu.
4. `!seek` para perto do fim: 6 s antes de acabar, o autoplay toca uma música parecida, com 📻, por
   cima da que acaba (uma abaixa e a outra sobe, e o vídeo da anterior some aos poucos).
5. Com duas músicas na fila, a segunda também entra por cima no fim da primeira. `!crossfade off`
   (ou o botão **Transição** do painel) faz a próxima começar só depois do fim; `!skip` troca na hora.
6. **Parar de ouvir** tira o player e o fone; `!leave` tira o bot da chamada.

No modo `servidor` (`GROOVE_AUDIO=servidor` no Concord):

1. `!play` com o nome de uma música: o bot entra, avisa `Tocando` e o som chega em poucos segundos.
2. `!pause` deixa a chamada em silêncio; `!resume` continua do mesmo ponto (`!np` mostra o tempo).
3. `!volume 25` abaixa bem; `!volume 100` volta.
4. Um segundo `!play` entra na fila; `!skip` passa para ela.
5. `!seek` para perto do fim da última música: quando acaba, o autoplay toca uma música parecida,
   com 📻, e o `!queue` mostra a próxima dele.
6. `!leave` tira o bot da chamada.

Painel: com o Groove tocando, clique no quadro dele na chamada.

1. O painel abre ao lado, com a capa, o título e a barra andando; os quadros abrem espaço.
2. Pausar deixa a chamada em silêncio e o botão vira Continuar; continuar volta o som.
3. O volume no painel muda para todos (aparece "Volume em N%").
4. "Adicionar" com o nome de uma música põe na fila; a lupa mostra 5 resultados para escolher.
5. Pular troca a música; as setas da fila mudam a ordem; o X tira.
6. "Desconectar" tira o Groove da chamada e fecha o painel.
7. Expulse o Groove do servidor: o menu do servidor mostra **Adicionar o Groove** para quem
   gerencia o servidor.

Se o bot responder que o YouTube está pedindo login (bloqueio de robôs), veja **Quando o YouTube
bloqueia** no README do bot.

## U8/U9 — insígnias e perfil personalizado

Mesmo cuidado do B1: PostgreSQL isolado, banco terminado em `_test`. O servidor precisa subir com
`BADGE_STAR_ONE_IN=1`, para a Estrela Cadente sair no primeiro sorteio.

```powershell
docker run --detach --name opendiscord-u8-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_u8_test -p 127.0.0.1:55440:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55440/opendiscord_u8_test'
$env:UPLOADS_DIR = 'data/u8-test-uploads'
$env:BADGE_STAR_ONE_IN = '1'
node --import tsx server/src/index.ts --port=3311
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55440/opendiscord_u8_test'
$env:U8_BASE_URL = 'http://127.0.0.1:3311'
node tests/api-u8.mjs
```

O teste confere o catálogo, o Pioneiro do Beta, os níveis calculados a partir do tempo de jogo, online e em
chamada, o Triunfo e a Resiliência (a partida que chega pelo placar do jogo conta uma vez só, e a colada na
anterior, a personalizada e a antiga ficam de fora), o progresso (só para a própria pessoa), insígnias ocultas, a validação do estilo do perfil, dar e tirar
Honraria como superadmin (e a recusa para quem não é), o evento `badge:unlocked`, a contagem de quem tem, a
Estrela Cadente e a gravação do tempo em `user_stats`. Também confere a tela inicial: um jogo só conta no servidor
da chamada em que a pessoa está. Demora até uns 2 minutos, porque espera o sorteio e a gravação do minuto.
Pare o servidor e o contêiner ao terminar. O `api-u8.mjs` espera o catálogo só com as insígnias do
app: rode ele num banco próprio, não no mesmo deste teste.

## Perfil e GitHub — foto do tema e atalho dos bots

Mesmo cuidado: PostgreSQL isolado, banco terminado em `_test`. O teste usa a função que o login com
GitHub chama (`grantBotsViaGithub`) e a migração 66 compiladas, então rode `npm run build -w server`
antes.

```powershell
docker run --detach --name opendiscord-perfil-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_perfil_test -p 127.0.0.1:55442:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55442/opendiscord_perfil_test'
$env:UPLOADS_DIR = 'data/perfil-test-uploads'
node --import tsx server/src/index.ts --port=3312
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55442/opendiscord_perfil_test'
$env:PERFIL_BASE_URL = 'http://127.0.0.1:3312'
node tests/api-perfil-github.mjs
```

O teste confere o GitHub liberando a criação de bots e dando a insígnia Dev (esconder, sair ao
desconectar, o bot criado continuando), o pedido esperando aprovado, a recusa da administração
mantida, a revogação, a migração 66 de novo, e a foto do tema: só com Turbo, PNG e GIF, a anterior
apagada, escondida quando o Turbo sai e tirar sem Turbo. Espera até 1 minuto o servidor reler os
superadmins. Pare o servidor e o contêiner ao terminar.

## V13 — atividades (jogos na chamada)

Mesmo cuidado do B1: PostgreSQL isolado, banco terminado em `_test`. O teste só roda contra um
servidor local (`127.0.0.1`, `localhost` ou `[::1]`). O servidor sobe com
`LINK_PREVIEW_ALLOW_PRIVATE=1`, porque o site dos jogos por link é local (o teste o abre em
`127.0.0.2:8080`; outra porta com `ATIVIDADES_SITE_PORT`, que precisa ser 80, 443, 8080 ou 8443).
Nunca ligue isso em produção.

```powershell
docker run --detach --name opendiscord-v13-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_v13_test -p 127.0.0.1:55442:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55442/opendiscord_v13_test'
$env:UPLOADS_DIR = 'data/v13-test-uploads'
$env:LINK_PREVIEW_ALLOW_PRIVATE = '1'
node --import tsx server/src/index.ts --port=3330
```

Em outro terminal:

```powershell
$env:ATIVIDADES_BASE_URL = 'http://127.0.0.1:3330'
node tests/api-atividades.mjs
```

O teste confere a lista dos jogos que vêm junto, o envio de `.html` e de `.zip` (pasta única
descartada, lixo de sistema ignorado, ícone, compressão), as recusas (sem nome, sem `index.html`,
caminho para fora da pasta, nomes repetidos, zip quebrado, quem não é membro, limite por membro), os cabeçalhos dos arquivos do jogo (isolamento, cache), quem
pode apagar, o registro de auditoria e a partida pelo socket: abrir, entrar, um jogo por canal,
mensagens para todos e para um, limite de tamanho, quem pode encerrar, troca de anfitrião, apagar o
jogo encerra a partida e sair da voz sai do jogo. Nos jogos por link: o que abre dentro e o que abre
à parte (`X-Frame-Options`, `frame-ancestors` `'none'`, `*`, com o endereço do app e só de outro site),
as recusas (link inválido, `ftp:`, `javascript:`, com usuário e senha, o próprio servidor também em
outra porta, página que não existe também por redirecionamento, porta não aceita, link repetido,
sem nome, quem não é membro, sem login), o limite por membro, o limite de 10 buscas por minuto e a
partida com o link. A moldura do jogo e o SDK no navegador não entram aqui: teste à mão com duas
contas numa chamada.
Pare o servidor e o contêiner ao terminar.

Sem banco nem servidor, o teste da busca de páginas pelo servidor (o site pelo nome, como a prévia de
links e os jogos por link fazem) e da regra de `X-Frame-Options`/`frame-ancestors`:

```powershell
node --import tsx --test tests/link-fetch.mjs
```

Ele abre um site em `localhost:8080` (outra porta com `LINK_FETCH_PORT`: 80, 443, 8080 ou 8443).

## Conector do Claude local (superadmin)

Mesmo cuidado do B1: PostgreSQL isolado, banco terminado em `_test`. O teste só roda contra um
servidor local.

```powershell
docker run --detach --name opendiscord-claude-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_claude_test -p 127.0.0.1:55443:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55443/opendiscord_claude_test'
$env:UPLOADS_DIR = 'data/claude-test-uploads'
$env:ICONIFY_API = 'http://127.0.0.1:3399'
node --import tsx server/src/index.ts --port=3312
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55443/opendiscord_claude_test'
$env:CLAUDE_BASE_URL = 'http://127.0.0.1:3312'
node tests/api-claude.mjs
```

O teste confere o token (só superadmin gera, aparece uma vez, o banco guarda o hash, revogar e perder
o superadmin cortam na hora; cada superadmin tem os seus tokens, pedidos e skill), o conector MCP em
`/api/mcp` (autenticação, versão do protocolo, notificação, lote, lista de ferramentas e prompt), os
anexos, as ferramentas de itens (tema, degradê, decoração, efeito, fonte, esconder, excluir), os níveis
(normal, Turbo bloqueado para quem não tem, superadmin escondido dos outros; o servidor recusa aplicar
item de outro nível e tira do perfil quando o Turbo sai ou o nível muda), o Turbo (dar e tirar pelo
painel e pelo conector, evento `turbo:changed`; prazo em dias, de 1 a 3650, ou sem prazo, e o Turbo
saindo sozinho quando vence, o que espera o laço de cada minuto; som de entrada na chamada: WAV de até
2 s medido pelo cabeçalho, trocar e voltar ao espirro, guardado sem Turbo, e o `voice:turbo-join` que
chega para a sala toda antes da entrada, uma vez a cada 15 s e nunca para quem não tem Turbo; aviso
`voice:viewer-joined` só para quem transmite quando alguém começa a assistir; efeitos, decorações e fontes Turbo que vêm no app; selo
e insígnia Turbo no perfil, escondível; GIF no banner só com Turbo, guardado e escondido quando o Turbo
sai e de volta quando ele volta), SVG desenhado (CSP de entrega, `xmlns` acrescentado,
recusa de script, eventos, links externos e afins, SVG grande pelo conector) e as insígnias (criar com
símbolo ou imagem, id sem repetir, catálogo, dar e tirar, esconder no perfil, desativar, excluir, ícones
do catálogo (`buscar_icone` contra um Iconify falso que o teste sobe na porta 3399: só coleções liberadas,
o ícone guardado no banco, o crédito obrigatório do game-icons, SVG desenhado como símbolo ou imagem; e o
catálogo do painel, `/admin/icons`: prévias prontas, um pedido por coleção, cache, apelidos, filtro por
coleção, só para a administração), e o
período de resgate automático: datas no horário de Brasília, quem conecta no período ganha, período
futuro não dá, tirada pela administração não volta).
Depois roda o script de
verdade (`server/claude/opendiscord-claude.mjs`) com um Claude falso (`tests/fake-claude.mjs`): fila
antes do script conectar, argumentos e skill passados ao Claude, o tema criado pelo conector, a saída
ao vivo no socket, continuação da conversa (`--resume`), skill trocada no painel, cancelar, erro do
Claude e o script parando quando o token é revogado. Demora até 1 minuto e meio, porque espera a
lista de superadmins ser relida. Não usa o Claude Code de verdade: para isso, gere um token em
Configurações > Admin > Claude, rode o script e faça um pedido.
Pare o servidor e o contêiner ao terminar.

## Painel geral do superadmin (Início › Comunidades › Admin)

Mesmo cuidado do B1: PostgreSQL isolado, banco terminado em `_test`, servidor local.

```powershell
docker run --detach --name opendiscord-adminstats-test -e POSTGRES_USER=opendiscord -e POSTGRES_PASSWORD=opendiscord -e POSTGRES_DB=opendiscord_adminstats_test -p 127.0.0.1:55450:5432 postgres:17
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55450/opendiscord_adminstats_test'
$env:UPLOADS_DIR = 'data/adminstats-test-uploads'
node --import tsx server/src/index.ts --port=3312
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://opendiscord:opendiscord@127.0.0.1:55450/opendiscord_adminstats_test'
$env:ADMIN_STATS_BASE_URL = 'http://127.0.0.1:3312'
node tests/api-painel-admin.mjs
```

O teste confere que só superadmin vê `/api/admin/stats` (e a recusa de período inválido), os números de um
período gravado à mão (tempo de uso e em chamada, pessoas ativas, jogos cortados no começo do período, pico,
mensagens, contas sem bots), a comparação com o período anterior, o gráfico por hora, o mapa de horários no fuso
pedido, o ranking de servidores (membros sem superadmin e sem o Lorito), quem mais usa e os jogos. Também confere
que o online de um servidor não conta o superadmin fora de chamada nem o Lorito e que o tempo de uso entra em
`user_usage` na hora cheia (sem bots). Demora até uns 2 minutos, porque espera a lista de superadmins ser relida
e a gravação do minuto. Pare o servidor e o contêiner ao terminar.

## Amigo iniciou um jogo (pop-up estilo Steam)

`tests/api-amigo-jogando.mjs` confere o evento `friend:game`. Use um banco isolado terminado em `_test` e um
servidor local na porta 3313:

```powershell
docker run -d --rm --name od-amigojogo-test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=opendiscord_amigojogo_test -p 127.0.0.1:55433:5432 postgres:17-alpine
$env:DATABASE_URL = 'postgres://postgres:test@127.0.0.1:55433/opendiscord_amigojogo_test'
$env:LORITO = 'off'
node --import tsx server/src/index.ts --port=3313
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://postgres:test@127.0.0.1:55433/opendiscord_amigojogo_test'
$env:FRIEND_GAME_BASE_URL = 'http://127.0.0.1:3313'
node tests/api-amigo-jogando.mjs
```

O teste confere que abrir o jogo fora da chamada (e entrar na chamada com ele já aberto) não avisa ninguém; que,
já na chamada, abrir ou trocar de jogo avisa só os amigos conectados (não quem só divide o servidor, nem quem
jogou); que a amiga do mesmo servidor recebe servidor e canal, e só o servidor quando não vê o canal; que o amigo
sem servidor em comum recebe só o jogo; que reabrir o mesmo jogo logo em seguida não repete; que jogo pendente,
não perturbe e invisível não avisam, e ausente avisa; e que fora da chamada não avisa mais. Pare o servidor e o
contêiner ao terminar.

## Modo TV

`tests/api-modo-tv.mjs` confere o pareamento da TV e o que ela pode fazer. Use um banco isolado terminado em `_test` e
um servidor local na porta 3314:

```powershell
docker run -d --rm --name od-tv-test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=opendiscord_tv_test -p 127.0.0.1:55434:5432 postgres:17-alpine
$env:DATABASE_URL = 'postgres://postgres:test@127.0.0.1:55434/opendiscord_tv_test'
$env:LORITO = 'off'
node --import tsx server/src/index.ts --port=3314
```

Em outro terminal:

```powershell
$env:DATABASE_URL = 'postgres://postgres:test@127.0.0.1:55434/opendiscord_tv_test'
$env:TV_BASE_URL = 'http://127.0.0.1:3314'
node tests/api-modo-tv.mjs
```

O teste confere o código (legível, digitado com traço e minúsculas, inexistente, sem login, confirmado duas vezes), que
o token sai uma vez só e só depois da confirmação; que o token da TV é recusado pela API do app e pela confirmação de
outra TV, e que a TV aparece nos aparelhos da conta; que a TV não entra em chamada; que a live aparece sozinha só para
quem vê o canal (não para quem está fora do servidor nem para quem não vê o canal), com servidor, canal e "amigo"; que
assistir avisa quem transmite, entra na contagem e nos estados da chamada; que a sinalização passa só entre a TV e
quem ela assiste; que o fim da live avisa os dois lados e esvazia a lista; e que **Desconectar TV** derruba a conexão,
some dos aparelhos e não mexe no app. Pare o servidor e o contêiner ao terminar.

# Links de convite e cadastro

`node --experimental-vm-modules --test tests/invite-links.mjs` valida o link combinado (cadastro + servidor), a preservação do servidor após o retorno do Google, o código colado como link completo e o descarte de convites inválidos ou antigos. O retorno do provedor é simulado; não usa uma conta Google real.

`tests/api-convites-cadastro.mjs` também cobre o cadastro com o código de acesso seguido da entrada no servidor, a recusa de reutilização e a recusa de usar somente o código do servidor para cadastrar. Execute apenas em app local e banco terminado em `_test`, seguindo as instruções no começo do arquivo.

## Mensagens de voz

`node --experimental-vm-modules --test tests/voice-messages.mjs` testa o gravador com mídia simulada: permissão recusada, cancelamento com permissão pendente, liberação do microfone, limite de duração, arquivo vazio/grande e escolha do formato MP4.

`tests/api-voice-messages.mjs` exige um servidor local isolado, `DATABASE_URL` terminado em `_test` e a conta `ci_root` preparada conforme o teste de convites. Valida envio e histórico de áudio, reprodução inline de MP4, pedidos de trechos do arquivo, ausência de acesso de quem não pertence ao servidor e modo lento. O teste usa bytes fictícios para validar o transporte, sem gravar o microfone.

Na validação manual, conferir gravação e prévia em celular Android, iPhone e desktop, com permissão negada, troca de canal, app em segundo plano e falha de conexão ao enviar. Confirmar que o rascunho de texto permanece e que não há envio antes de tocar em Enviar áudio.

## Erros de chamada

`node --experimental-vm-modules --test tests/voice-audit.mjs` testa a fila de erros do app sem rede: rajada do mesmo erro com contagem, espera sem internet, recarregar a página, aviso recusado ou velho e troca de conta.

`tests/api-erros-chamada.mjs` exige um servidor local isolado e `DATABASE_URL` terminado em `_test` (instruções no começo do arquivo). Confere quem pode mandar e ver, o reenvio sem repetir, a retirada de tokens do texto, a chamada privada sem nome, os filtros, as páginas, o limite por pessoa e a exclusão da conta. Espera até um minuto pela lista de superadmins.

## Convite direto para servidor

`tests/api-convite-direto.mjs` exige um servidor local isolado, com o cadastro aberto, e `DATABASE_URL` terminado em `_test` (instruções no começo do arquivo). Confere o convite para amigo e para @usuário, aceitar, recusar e cancelar, dois cliques ao mesmo tempo, limites, privacidade, bloqueio, banimento e quem perdeu a permissão de convidar.
