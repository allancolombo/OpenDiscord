# Muse

Bot de conversa do OpenDiscord: ele fica quieto no canal e **só responde quando alguém o
menciona** (ex.: `@Muse qual é a boa?`). A resposta cita a mensagem de quem chamou e usa as
mensagens recentes do canal como contexto. Ele usa só a API pública de bots
(`docs/specs/B2-bots.md`), igual ao Lorito e ao Groove.

## O que ele faz e o que não faz

- Responde no idioma de quem chamou, de forma breve, mostrando "digitando" enquanto pensa.
- Tem cooldown por pessoa e canal, fila por canal e limite de tamanho da resposta, para não
  atropelar a conversa nem estourar o limite de mensagens do app.
- **Não modera**: não expulsa, não bane, não apaga mensagens, não muda cargos nem canais.
  Por isso ele só precisa das permissões mínimas abaixo.
- **Não conversa em DM**: a API do OpenDiscord bloqueia conversa direta com bot, então ele só
  funciona nos canais dos servidores onde foi adicionado.
- Menção a `@everyone` ou a um cargo, sozinha, não chama o Muse: tem que mencionar o bot.
- Mensagens de outros bots são ignoradas.

## O cérebro: você escolhe o provedor do modelo

O bot chama um endpoint **chat completions compatível com OpenAI** (`{model, messages}` com
`Authorization: Bearer <chave>`). Qual provedor, qual modelo e quanto custa é decisão de quem
roda o bot: preencha `MUSE_MODEL_API_URL`, `MUSE_MODEL_API_KEY` e `MUSE_MODEL` com os dados do
provedor escolhido. A chave fica **só no ambiente** (arquivo `.env` local ou variáveis do
serviço no Easypanel) — nunca no repositório, nunca no chat, nunca na imagem Docker.

## Ligando o bot

1. No app, abra o menu da sua conta (embaixo da lista de canais) › **Meus bots** e crie o bot
   (nome sugerido: `Muse`). Na primeira vez, peça autorização ali mesmo e espere a
   administração liberar. Copie o token: ele só aparece agora (se perder, use
   **Gerar novo token**).
2. Em **Link para adicionar**, marque só as permissões mínimas e abra o link, escolhendo o
   servidor:
   - **Ver canais**
   - **Enviar mensagens**
   - **Reagir** (opcional, para o bot poder reagir; sem ela ele só conversa)
3. Configure as variáveis de ambiente (tabela abaixo) e rode o bot: local ou no Easypanel.
   Ao conectar aparece `[muse] conectado como @… em N servidor(es)`.
4. Teste no canal: mencione o bot com uma pergunta. Se mencionar sem perguntar nada, ele
   responde pedindo a pergunta.

## Variáveis de ambiente

| Variável | O que é |
| --- | --- |
| `MUSE_TOKEN` | token do bot do passo 1 (obrigatório) |
| `OPENDISCORD_URL` | endereço da API do app (padrão `http://localhost:3001`; em produção, o mesmo que você abre no navegador) |
| `MUSE_MODEL_API_URL` | endpoint chat completions do provedor do modelo (obrigatório) |
| `MUSE_MODEL_API_KEY` | chave do provedor do modelo (obrigatório; só no ambiente) |
| `MUSE_MODEL` | nome do modelo no provedor (obrigatório) |
| `MUSE_CONTEXT_MESSAGES` | mensagens recentes do canal usadas como contexto, de 0 a 50 (padrão `20`) |
| `MUSE_COOLDOWN_SECONDS` | espera mínima entre respostas para a mesma pessoa no mesmo canal (padrão `10`) |
| `MUSE_MAX_REPLY_CHARS` | tamanho máximo de cada mensagem da resposta, até 2000 (padrão `1800`); respostas longas são partidas em até 4 mensagens |
| `MUSE_MODEL_TIMEOUT_SECONDS` | tempo limite da chamada ao modelo (padrão `60`) |
| `MUSE_MODEL_MAX_TOKENS` | teto de tokens da resposta do modelo (padrão `1000`) |
| `MUSE_MODEL_TEMPERATURE` | temperatura do modelo, se quiser fixar (sem padrão: usa a do provedor) |
| `MUSE_SYSTEM_PROMPT` | instruções extras somadas ao prompt padrão (tom, assuntos do servidor etc.) |
| `MUSE_ALLOWED_CHANNELS` | ids de canais separados por vírgula; se preenchido, o bot só responde neles |

Se faltar alguma variável obrigatória, o bot fecha na partida dizendo quais faltam.

## Rodando local

Com o servidor do app rodando, copie `.env.example` para `.env` nesta pasta, preencha e, na
raiz do repositório:

```powershell
npm run dev -w bots/muse
```

(`npm start -w bots/muse` roda sem recarregar ao salvar; `npm test -w bots/muse` roda os
testes das regras do bot.) Se o token for renovado ou o bot apagado, o Muse avisa no terminal
e fecha: coloque o token novo no `.env` e rode de novo.

## Deixando ligado no Easypanel

O `Dockerfile` desta pasta roda o Muse num contêiner, ao lado do servidor do OpenDiscord,
igual ao Lorito. Faça os passos 1 e 2 acima no site publicado e depois, no projeto do
Easypanel onde está o servidor:

1. **Criar serviço › App**, com o nome `muse`.
2. **Fonte:** o mesmo repositório do GitHub do servidor, branch `master`. O caminho de build é
   a **raiz** do repositório (`/`).
3. **Build:** tipo **Dockerfile**, arquivo `bots/muse/Dockerfile`.
4. **Ambiente** (variáveis):

   ```
   MUSE_TOKEN=<token do passo 1>
   OPENDISCORD_URL=https://<o endereço público do site>
   MUSE_MODEL_API_URL=<endpoint do provedor do modelo>
   MUSE_MODEL_API_KEY=<chave do provedor do modelo>
   MUSE_MODEL=<nome do modelo>
   ```

5. **Montagens:** nenhuma. O Muse não guarda dados em disco.
6. **Domínios e portas:** nenhum. O Muse não recebe conexões, só conecta no servidor e no
   provedor do modelo.
7. **Implantar.** Nos logs do serviço deve aparecer `[muse] conectado como @…`.

Com o deploy automático ligado, o Muse é recompilado a cada push no `master`. Quando o
servidor do OpenDiscord é reimplantado, a conexão cai e o Muse volta sozinho. Se o token ou a
chave estiverem errados, ele fecha ou responde pedindo para tentar de novo, com o motivo
resumido no log (sem segredos): corrija a variável e implante outra vez.

Fora do Easypanel, o mesmo contêiner roda assim, a partir da raiz do repositório:

```
docker build -f bots/muse/Dockerfile -t muse .
docker run -d --name muse --restart unless-stopped \
  -e MUSE_TOKEN=... -e OPENDISCORD_URL=https://... \
  -e MUSE_MODEL_API_URL=https://... -e MUSE_MODEL_API_KEY=... -e MUSE_MODEL=... muse
```

## Limites que vale saber

- Cada resposta custa o que o provedor do modelo cobrar; o cooldown e o teto de tokens ajudam
  a segurar o gasto, mas quem paga é a conta da chave configurada.
- O contexto é só as últimas mensagens do canal: o bot não tem memória entre conversas nem
  acesso a outros canais, arquivos ou à internet.
- O que as pessoas escrevem no canal vai para o provedor do modelo como parte do pedido.
  Não mencione o bot com segredos no canal.
