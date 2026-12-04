# Lorito 🦜

O bot que vem em todo servidor do OpenDiscord: um papagaio falante que anima e cuida do servidor.
Brincadeiras, sementes 🌻 com recompensa diária, níveis por conversa, boas-vindas e moderação. Ele
usa só a API pública de bots (`docs/specs/B2-bots.md`), então serve também de modelo para escrever
o seu.

## O Lorito de todo servidor

Não precisa fazer nada: o servidor do OpenDiscord cria o bot e liga este programa sozinho
(`server/src/lorito.ts`), com um token novo a cada partida. Todo servidor novo já vem com ele.
Os dados ficam no armazenamento do bot, no banco, e não em arquivo. Para desligar, use `LORITO=off`
no servidor. Os passos abaixo são para rodar uma cópia à parte, com um bot seu.

## Rodando à parte

1. No app, abra o menu da sua conta (embaixo da lista de canais) › **Meus bots** e crie o bot.
   Na primeira vez, peça autorização ali mesmo e espere a administração liberar.
   Copie o token: ele só aparece agora (se perder, use **Gerar novo token**).
2. Em **Link para adicionar**, marque as permissões e abra o link. Para tudo funcionar, deixe:
   Ver canais, Enviar mensagens, Gerenciar mensagens (`limpar`), Expulsar e Banir membros e
   Pôr membros de castigo. Para moderar quem tem cargo, suba o cargo do Lorito na hierarquia.
3. Copie `.env.example` para `.env` e preencha:

   | Variável | O que é |
   |---|---|
   | `LORITO_TOKEN` | o token do passo 1 (obrigatório) |
   | `OPENDISCORD_URL` | endereço da API do app (padrão `http://localhost:3001`) |
   | `LORITO_PREFIX` | prefixo padrão dos comandos (padrão `l!`) |
   | `LORITO_DATA` | arquivo onde ficam sementes, níveis e configurações (padrão `data/lorito.json`) |
   | `LORITO_STORAGE` | `servidor` guarda esses dados no próprio OpenDiscord, em vez do arquivo |
   | `OPENDISCORD_PUBLIC_URL` | endereço que as pessoas abrem, para os links do `l!avatar` (padrão: o `OPENDISCORD_URL`) |

4. Com o servidor do app rodando, na raiz do repositório:

   ```powershell
   npm run dev -w bots/lorito
   ```

   (`npm start -w bots/lorito` roda sem recarregar ao salvar.) Ao conectar aparece
   `[lorito] conectado como @… em N servidor(es)`. Se o token for renovado ou o bot apagado, o
   Lorito avisa no terminal e fecha: coloque o token novo no `.env` e rode de novo.

## Deixando uma cópia ligada no Easypanel

O Lorito de todo servidor já roda dentro do contêiner do servidor. Isto é só para uma cópia à
parte, com outro bot. O `Dockerfile` desta pasta roda o Lorito num contêiner, ao lado do servidor do
OpenDiscord. Faça os passos 1 e 2 acima no site publicado e depois, no projeto do Easypanel onde
está o servidor:

1. **Criar serviço › App**, com o nome `lorito`.
2. **Fonte:** o mesmo repositório do GitHub do servidor, branch `master`. O caminho de build é a
   **raiz** do repositório (`/`).
3. **Build:** tipo **Dockerfile**, arquivo `bots/lorito/Dockerfile`.
4. **Ambiente** (variáveis):

   ```
   LORITO_TOKEN=<o token do bot>
   OPENDISCORD_URL=https://<o endereço público do site>
   ```

   Use o endereço **público**, o mesmo do navegador: é com ele que o `l!avatar` monta o link da
   foto. `LORITO_PREFIX` é opcional; `LORITO_DATA` já vem como `/data/lorito.json`.
5. **Montagens:** adicione um **Volume** (não "bind") com o caminho `/data`. Sem ele, sementes,
   níveis e configurações somem a cada deploy.
6. **Domínios e portas:** nenhum. O Lorito não recebe conexões, só conecta no servidor.
7. **Implantar.** Nos logs do serviço deve aparecer `[lorito] conectado como @…`.

Com o deploy automático ligado, o Lorito é recompilado a cada push no `master`. Quando o servidor do
OpenDiscord é reimplantado, a conexão cai e o Lorito volta sozinho. Se o token estiver errado ou o
bot for apagado, o Lorito fecha com uma mensagem clara no log (e o Easypanel tenta subir de novo):
troque o `LORITO_TOKEN` e implante outra vez.

Fora do Easypanel, o mesmo contêiner roda assim, a partir da raiz do repositório:

```
docker build -f bots/lorito/Dockerfile -t lorito .
docker run -d --name lorito --restart unless-stopped -e LORITO_TOKEN=... -e OPENDISCORD_URL=https://... -v lorito-data:/data lorito
```

## Comandos

Use o prefixo (`l!ajuda`) ou mencione o Lorito (`@Lorito ajuda`). Mencionar sem comando mostra o
prefixo do servidor. `l!ajuda <comando>` explica um comando e `l!ajuda <categoria>` lista a
categoria. Comandos desconhecidos são ignorados.

| Categoria | Comando | Também | O que faz |
|---|---|---|---|
| 🧰 Utilidades | `ajuda [comando \| categoria]` | `help`, `comandos` | Lista os comandos |
| | `ping` | | Tempo de resposta |
| | `avatar [@pessoa]` | `foto` | Foto de perfil (o link, e a imagem aparece no chat) |
| | `usuario [@pessoa]` | `userinfo`, `quem` | Quem é, desde quando está no servidor, cargos |
| | `servidor` | `serverinfo` | Dono, data, membros, canais e cargos |
| | `sobre` | `lorito`, `info` | Sobre o Lorito |
| 🎲 Diversão | `moeda` | `caraoucoroa`, `coinflip` | Cara ou coroa |
| | `dado [NdM]` | `rolar`, `roll` | Rola dados (ex.: `2d6`) |
| | `escolher a, b, c` | `escolha`, `choose` | Escolhe uma das opções |
| | `pergunta <sim ou não?>` | `8ball`, `bola` | O papagaio vidente responde |
| | `ship @pessoa [@outra]` | `casal` | Quanto dois membros combinam (sempre igual para o mesmo par) |
| | `inverter <texto>` | `reverse` | Texto de trás para frente |
| | `palmas <texto>` | `clap` | Coloca 👏 entre as palavras |
| | `abracar @pessoa` | `abraco`, `hug` | Dá um abraço |
| 🌻 Economia | `diario` | `daily` | 700 a 1.300 sementes por dia, com bônus por dias seguidos |
| | `sementes [@pessoa]` | `saldo`, `carteira`, `bal` | Quantas sementes alguém tem |
| | `pagar @pessoa <quantia>` | `pay`, `transferir` | Passa sementes para alguém |
| | `apostar <quantia \| tudo>` | `bet`, `aposta` | 50% de chance de dobrar (até 100 mil) |
| | `ricos` | `ranksementes`, `topsementes` | Quem tem mais sementes no servidor |
| ⭐ Níveis | `nivel [@pessoa]` | `perfil`, `level`, `xp` | Nível, XP, posição e sementes |
| | `rank` | `top`, `ranking` | Quem mais conversa no servidor |
| 🛡️ Moderação | `limpar <2 a 99>` | `clear`, `purge` | Apaga as últimas mensagens do canal |
| | `expulsar @pessoa [motivo]` | `kick` | Tira do servidor |
| | `banir @pessoa [motivo]` | `ban` | Bane do servidor |
| | `desbanir <id>` | `unban` | Tira o banimento |
| | `castigo @pessoa <10m \| 2h \| 1d> [motivo]` | `timeout`, `mutar` | Castigo de até 28 dias |
| | `tirarcastigo @pessoa` | `untimeout`, `desmutar` | Tira do castigo |
| ⚙️ Configuração | `prefixo <novo>` | `prefix` | Troca o prefixo neste servidor |
| | `boasvindas #canal [mensagem] \| desligar` | `welcome`, `bemvindo` | Mensagem quando alguém entra: `{usuario}`, `{nome}`, `{servidor}`, `{membros}` |
| | `avisosnivel ligar \| desligar` | `levelup` | Aviso quando alguém sobe de nível |

Moderação e configuração são só para o dono do servidor e para quem tem a permissão certa
(Gerenciar mensagens, Expulsar, Banir, Pôr de castigo ou Gerenciar servidor); os outros recebem 🚫,
e o `ajuda` marca esses comandos com 🔒. Elas só valem sobre quem está abaixo na hierarquia. O próprio
servidor confere também as permissões do Lorito; se faltar alguma, ele explica o que falta. No
banimento, o motivo registrado inclui quem pediu, já que no registro de auditoria o autor é o bot.

**Níveis:** cada mensagem (que não seja comando) vale de 15 a 25 XP, no máximo uma vez por minuto
por pessoa. Bots não ganham XP nem sementes.

## Como é feito

```
src/
  sdk/        cliente pequeno da API de bots: REST com novas tentativas em 429, Socket.IO,
              cache dos servidores (membros, cargos, canais) e as mesmas regras de permissão do app
  commands/   um arquivo por categoria
  framework.ts  tipos dos comandos e utilitários (menções, tempo, quantias)
  store.ts    dados num arquivo JSON (troca atômica) ou no armazenamento do bot no servidor
  levels.ts   curva de XP
  index.ts    prefixo, permissões, intervalo entre usos, XP, boas-vindas
```

O SDK não depende do Lorito: copie `src/sdk` para começar outro bot. Um comando novo é um objeto
`{ name, category, description, run(ctx) }` numa das listas de `src/commands`.

O Lorito é um personagem original do OpenDiscord. Ele tem o mesmo tipo de função dos bots
brasileiros populares (economia, níveis, diversão e moderação), mas nomes, textos e personagem são
próprios.
