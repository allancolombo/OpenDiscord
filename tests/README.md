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
Pare o servidor e o contêiner ao terminar.
