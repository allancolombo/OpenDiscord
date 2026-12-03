# Testes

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
