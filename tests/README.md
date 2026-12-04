# Testes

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
chamada, o progresso (só para a própria pessoa), insígnias ocultas, a validação do estilo do perfil, dar e tirar
Honraria como superadmin (e a recusa para quem não é), o evento `badge:unlocked`, a contagem de quem tem, a
Estrela Cadente e a gravação do tempo em `user_stats`. Também confere a tela inicial: um jogo só conta no servidor
da chamada em que a pessoa está. Demora até uns 2 minutos, porque espera o sorteio e a gravação do minuto.
Pare o servidor e o contêiner ao terminar.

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
