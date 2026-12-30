# Concord

Chat em tempo real no estilo Discord: servidores, canais de texto, canais de voz, câmera, **transmissão de tela ao vivo**, cargos com permissões, fotos de perfil e sons.

- **Back:** Node 24 + TypeScript, Express 5, Socket.IO, **PostgreSQL** (driver `pg`, migrações automáticas)
- **Front:** React 19 + Vite, Zustand
- **Voz, câmera e tela:** WebRTC por um **LiveKit** (SFU) self-hosted: cada um envia uma vez, o LiveKit repassa (tela em simulcast)

## Regras do projeto

As decisões e regras que todo mundo segue (pessoas e agentes) ficam em [`docs/adr/`](docs/adr/README.md). A principal hoje: toda funcionalidade nova e toda correção de bug entram na janela de novidades (`web/src/changelog.ts`).

## Rodando

Precisa de um PostgreSQL. O jeito mais simples é subir o do Docker Compose:

```powershell
docker compose up -d postgres
```

E o LiveKit (servidor de mídia das chamadas), com a configuração de desenvolvimento:

```powershell
$env:LIVEKIT_CONFIG="livekit.dev.yaml"; docker compose up -d livekit
```

Sem ele dá para usar o app, mas não dá para entrar nas chamadas de voz.

Depois:

```powershell
npm install
```

### Desenvolvimento (duas portas)

```powershell
npm run dev
```

| Porta  | O quê |
|--------|-------|
| `5173` | Vite (front com hot reload). Repassa `/api` e `/socket.io` para a 3001 |
| `3001` | Backend: API REST + Socket.IO |
| `5432` | PostgreSQL (só em `127.0.0.1`) |
| `7880` | LiveKit (sinalização da mídia; em dev o servidor usa as chaves `devkey`/`secret`) |

Abra http://localhost:5173. As tabelas são criadas sozinhas na primeira execução.

### Produção (uma porta só)

```powershell
npm run build
```

```powershell
npm start
```

O backend entrega o front compilado (`web/dist`), a API e o WebSocket, tudo em **`3001`** (ou na variável `PORT`).

### Docker (app + Postgres)

```powershell
docker compose up -d --build
```

Sobe o Postgres e o app em `http://localhost:3001` (escutando só em `127.0.0.1`). Os dados ficam no volume `postgres-data` e os anexos das mensagens no volume `uploads-data`: sobrevivem a `docker compose down` e a rebuilds (só `docker compose down -v` apaga).

Para trocar a senha do banco, crie um `.env` na raiz com `POSTGRES_PASSWORD=...` **antes** da primeira subida.

Para subir o **tunnel do Cloudflare junto**, crie o tunnel no painel Zero Trust, coloque `TUNNEL_TOKEN=...` no `.env` da raiz, aponte o hostname público para `http://opendiscord:3001` e rode:

```powershell
docker compose --profile tunnel up -d --build
```

## App desktop (Windows, Rust + Tauri)

A pasta `desktop/` tem um app em Rust (Tauri 2 + WebView2) que abre o servidor publicado (`https://servidor-opendiscord.ul1ge4.easypanel.host`) numa janela própria. Precisa do Rust (`rustup`, toolchain MSVC) e do Node.

```powershell
cd desktop; npm install; npm run build
```

| Arquivo gerado | O quê |
|---|---|
| `desktop/src-tauri/target/release/Concord.exe` | O app, roda direto (precisa do WebView2, que já vem no Windows 10/11) |
| `desktop/src-tauri/target/release/bundle/nsis/Concord_<versão>_x64-setup.exe` | Instalador (por usuário, sem admin; instala o WebView2 se faltar) |

`npm run build:exe` gera só o `.exe`, sem o instalador.

- Microfone, câmera e notificações são liberados sem pergunta, **só para o servidor do app**.
- Links externos, anexos e prévias abrem no navegador padrão.
- **Entrar com Google/GitHub:** abre no navegador padrão e volta para o app pelo link `concord://oauth` (o app registra o `concord://` no Windows ao instalar e ao abrir).
- Fechar a janela manda o app para a bandeja (a chamada de voz continua). Para sair: ícone da bandeja > **Sair do Concord**.
- Abrir o app de novo só traz a janela aberta para frente. Tamanho e posição da janela são lembrados.
- **Sobreposição nos jogos:** com um jogo em tela cheia (ou janela sem borda) em primeiro plano, aparecem por cima dele a chamada (fora dela, o ícone do Concord), a live de quem está na chamada, a música do Groove e os avisos. Nada disso recebe o mouse nem tira o foco do jogo. Navegadores, players de vídeo, Office e afins não contam como jogo (lista em `desktop/src-tauri/src/overlay.rs`). Em **Configurações > App desktop** (a aba só aparece no app) cada parte pode ser arrastada, escondida ou mudar de tamanho; **Ctrl+Shift+O** (ou o botão da aba) faz o mesmo por cima do próprio jogo (`overlay_edit.rs`). Os lugares ficam em `overlay.json`, como fração do espaço livre do monitor (`overlay_layout.rs`). Liga/desliga também pela bandeja.
- **Convite no navegador:** quem abre o Concord no navegador do Windows vê uma barra, um link no login e o item **Baixar app para Windows** no menu do usuário. No Windows o navegador não oferece instalar a versão web (ela não tem o ícone nos jogos); no celular e nos outros sistemas continua instalável. Só aparece se o servidor tiver o instalador: copie o `Concord_<versão>_x64-setup.exe` para `server/data/downloads/` (ou `DOWNLOADS_DIR`), ou defina `DESKTOP_DOWNLOAD_URL` com um link https.
- Para apontar para outro servidor sem recompilar, defina `OPENDISCORD_URL` (ex.: `http://localhost:3001`). O padrão fica em `DEFAULT_URL`, em `desktop/src-tauri/src/main.rs`.

## Publicando com Cloudflare Tunnel

Use o modo produção (ou o Docker acima) e aponte o tunnel para `http://localhost:3001`:

```powershell
cloudflared tunnel --url http://localhost:3001
```

- **WebSocket** funciona pelo tunnel sem configuração extra.
- **HTTPS é obrigatório** para microfone, câmera e transmissão de tela. O Cloudflare já entrega HTTPS.
- **A mídia não passa pelo Cloudflare** (o tunnel não leva UDP). Ela vai pelo LiveKit, veja abaixo.

### LiveKit (voz, câmera e tela)

1. No `.env` ao lado do `docker-compose.yml`, gere chaves próprias (o segredo precisa de 32+ caracteres):
   ```
   LIVEKIT_API_KEY=concord
   LIVEKIT_API_SECRET=um-segredo-bem-longo-com-pelo-menos-32-caracteres
   LIVEKIT_URL=wss://rtc.seudominio.com
   ```
2. No painel do Cloudflare, crie um hostname público (ex.: `rtc.seudominio.com`) apontando para `http://livekit:7880` (ou `http://localhost:7880` sem o compose). A sinalização é WebSocket e passa pelo tunnel.
3. **Abra no roteador/firewall**, apontando para a máquina do servidor:
   - `7881/tcp` (mídia por TCP, para redes que bloqueiam UDP)
   - `50000-50100/udp` (mídia)
   - `3478/udp` (TURN embutido, para 4G/CGNAT/rede corporativa)
4. `docker compose up -d`. O LiveKit descobre o IP público sozinho (`use_external_ip` em `livekit/livekit.yaml`).
   Se o IP muda (internet residencial), ele refaz a descoberta ao reiniciar o container.

Banda: quem transmite envia uma cópia só; o servidor envia uma cópia para cada pessoa assistindo (ex.: live de 8 Mbps com 5 pessoas = ~40 Mbps de upload do servidor). A camada que cada um recebe se ajusta à internet dele.

Para conferir: clique no status "Voz conectada" na chamada; o topo mostra **LiveKit ligado**.
- Não aponte o tunnel para a `5173` (servidor de dev do Vite).

## Promoções de jogos (Steam, Nuuvem e Epic)

As chaves podem ser gerenciadas em **Configurações > Admin > Integrações**, por um superadmin. O painel permite validar/salvar, substituir, testar e remover a chave da IsThereAnyDeal; mudanças valem nas próximas consultas sem reiniciar. Cada operação exige a senha atual; contas sem senha precisam de um login Google/GitHub com sessão criada há no máximo cinco minutos. A chave salva nunca é devolvida ao cliente. Até cinco operações sensíveis por conta a cada 15 minutos.

### Configuração segura do cofre

- Configure `INTEGRATION_MASTER_KEY` com **32 bytes aleatórios em base64**, no ambiente protegido do backend (`server/.env` em desenvolvimento ou segredo da infraestrutura em produção). Pode gerar com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`; faça isso em um terminal privado e proteja o arquivo contra leitura por outros usuários. Não guarde a chave mestra no banco, no Git, no frontend ou junto de um backup do banco.
- O backend usa AES-256-GCM com nonce aleatório de 12 bytes e tag de 16 bytes, vinculando o envelope à integração. O banco guarda ciphertext, nonce, tag, identificador da chave mestra e revisão; eventos de auditoria guardam ator, ação e data, sem valores secretos.
- Em produção, use HTTPS entre o cliente e o proxy. Defina `PUBLIC_URL` com a origem HTTPS exata e `INTEGRATION_TRUSTED_PROXY_IPS` com os **IPs exatos** dos proxies que terminam TLS; eles devem sobrescrever `X-Forwarded-Proto`. O backend não confia em cabeçalhos de proxies desconhecidos. HTTP só é aceito para operação local, com conexão de loopback e `PUBLIC_URL` localhost. Restrinja também o acesso direto ao backend pela rede.
- Ao iniciar com o cofre habilitado, uma `ITAD_API_KEY` antiga é importada se ainda não existir registro. Após confirmar a importação e testar a conexão, remova a variável antiga e reinicie. Remover a chave pelo painel deixa um registro sem segredo: ela não reaparece pela configuração antiga após reinício.
- Sem chave mestra, o painel bloqueia gravações. Se houver envelope no banco e a chave mestra estiver ausente/incorreta, a integração falha fechada: não tenta usar a chave antiga do ambiente. Não há endpoint para exportar a chave salva.
- Guarde a chave mestra em backup privado separado. Sem ela, restaurar somente o banco não recupera as credenciais. Criptografia no banco protege contra vazamento do banco; um backend comprometido ainda pode acessar os segredos durante o uso.

### Rotação da chave mestra

No container de produção, os scripts compilados ficam em `server/dist/scripts/`: execute `node dist/scripts/rotate-integration-key.js` a partir de `server/`, pois as dependências de desenvolvimento usadas pelo comando npm abaixo não são instaladas na imagem final.

Guarde a antiga em `INTEGRATION_PREVIOUS_MASTER_KEY`, configure uma nova `INTEGRATION_MASTER_KEY` e execute `npm run secrets:rotate -w server`. O comando autentica o envelope antigo e o recriptografa numa transação, sem exibir o segredo; em seguida reinicie as instâncias usando a chave nova, valide a conexão e retire a variável anterior. Pause alterações no painel durante essa operação e coordene todas as instâncias para evitar que alguma continue gravando com a chave antiga. Para restaurar backups antigos, preserve as respectivas chaves sob acesso restrito. A rotação da chave de API propriamente dita é feita por **Validar e substituir chave** no painel.

### Configuração anterior pelo ambiente

1. Crie uma chave de API em [IsThereAnyDeal](https://isthereanydeal.com/apps/).
2. Defina `ITAD_API_KEY` em `server/.env` (desenvolvimento) ou no ambiente do backend (produção). No Docker Compose, use o `.env` da raiz. Reinicie o backend.
3. Abra **Configurações do servidor > Promoções de jogos**, escolha um canal de texto ou **Criar #promoções**, ajuste o desconto mínimo e salve.

Quem tem **Gerenciar servidor** pode configurar e pausar a integração; criar o canal também requer **Gerenciar canais**. O canal segue suas permissões normais de leitura. A chave fica apenas no backend.

O Concord faz **uma consulta por hora para todos os servidores** (a primeira em até um minuto depois de alguém ativar) e grava as ofertas na tabela `game_deals`, com a origem (`provider` e `shop_id`). São consultadas até 60 ofertas de maior desconto por loja, no Brasil; somente preços BRL com desconto real e sem expiração conhecida no passado entram. Não é um catálogo completo nem um serviço separado de jogos grátis da Epic; ofertas de preço zero entram quando a ITAD as informa.

Cada servidor com a opção ligada lê dessa tabela, com o próprio desconto mínimo. O canal escolhido mostra a lista de ofertas no lugar das mensagens: nada é publicado como mensagem, então ele não notifica nem fica como não lido, e não aceita mensagens de pessoas, bots ou webhooks. As mensagens antigas ficam guardadas e voltam a aparecer ao desligar a opção ou trocar de canal.

A lista mostra as ofertas vistas na última consulta que deu certo e ainda na validade, com loja, preços, desconto, cupom, validade e o banner do jogo (somente imagens HTTPS da CDN oficial da ITAD). Ofertas encerradas ficam 90 dias na tabela. Falhas aparecem na aba de configuração e são tentadas de novo na hora seguinte; **Consultar agora** atualiza a lista de todos, no máximo a cada cinco minutos no app inteiro.

Sem chave, o app continua funcionando e permite salvar o destino; nenhuma consulta externa é feita. As tabelas da integração são criadas pelas migrações 79, 80 e 91 na inicialização. Bancos da prévia local que registraram promoções/cofre em 75/76 são reconhecidos pelo nome e reconciliados sem remover as tabelas existentes.

## Configuração (`server/.env`)

Copie `server/.env.example` para `server/.env`:

| Variável | Padrão | Uso |
|----------|--------|-----|
| `DATABASE_URL` | `postgres://opendiscord:opendiscord@localhost:5432/opendiscord` | Conexão com o PostgreSQL (também aceita `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`) |
| `DATABASE_POOL_MAX` | `10` | Conexões simultâneas com o banco |
| `PORT` | `3001` | Porta do backend em produção |
| `JWT_SECRET` | gerado e guardado no banco | Segredo dos tokens de login |
| `MAX_VOICE_PARTICIPANTS` | `25` | Limite de pessoas por canal de voz |
| `LIVEKIT_URL` | `ws://localhost:7880` em dev | Endereço do LiveKit que o **navegador** usa (`wss://...` em produção) |
| `LIVEKIT_API_URL` | igual ao `LIVEKIT_URL` | Endereço que o **servidor** usa para falar com o LiveKit (no compose: `http://livekit:7880`) |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | `devkey` / `secret` em dev | Chaves do LiveKit (iguais às do container). Em produção, sem elas as chamadas ficam desligadas |
| `UPLOADS_DIR` | `data/uploads` | Pasta dos anexos das mensagens (relativa a `server/`) |
| `MAX_UPLOAD_MB` | `25` | Tamanho máximo de cada anexo |
| `ICE_SERVERS` | STUN do Google | JSON com STUN/TURN (só o modo TV, que ainda é P2P) |
| `PUBLIC_URL` | `http://localhost:PORT` | Endereço público do app, usado nos links dos e-mails |
| `SMTP_URL` | vazio | Servidor de e-mail, ex.: `smtp://usuario:senha@smtp.exemplo.com:587`. Vazio: os e-mails (confirmação e "esqueci a senha") só aparecem no log do servidor |
| `LINK_PREVIEWS` | ligado | `off` desliga a prévia de links (o servidor deixa de acessar as páginas citadas) |
| `PANEL_USERNAMES` | `foxobr,allan,gatomaconha` | Contas que usam o painel de administração sem ser superadmin: não ganham poder nos servidores dos outros. Os nomes ficam reservados |
| `LORITO` | ligado | `off` desliga o Lorito, o bot que vem em todo servidor (veja **Bots**) |
| `CONCORD_LETTERS` | ligado | `off` não manda as cartas do perfil oficial do Concord (mensagens privadas de aviso, em `server/src/concordLetters.ts`) |
| `CONCORD_NAGS` | ligado | `off` desliga as cobranças do Concord a quem não leu a mensagem dele (`server/src/concordNag.ts`) |
| `LORITO_PREFIX` | `l!` | Prefixo padrão dos comandos do Lorito |
| `MAIL_FROM` | `Concord <no-reply@localhost>` | Remetente dos e-mails |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | vazio | Liga o botão **Entrar com o Google** (veja abaixo) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | vazio | Liga o botão **Entrar com o GitHub** (veja abaixo) |
| `STEAM_API_KEY` | vazio | Liga a conexão com a Steam (conquistas e platinas no perfil). Chave em https://steamcommunity.com/dev/apikey. Exige "Detalhes de jogo" públicos no perfil da Steam de cada pessoa |
| `BETA_ENDS_AT` | vazio (beta aberto) | Data ISO em que o beta acaba, ex.: `2027-03-01T00:00:00-03:00`. Quem criar conta depois não ganha a insígnia **Pioneiro do Beta** |
| `BADGE_STAR_ONE_IN` | `1000000000` | Chance da insígnia **Estrela Cadente**: 1 em N por minuto conectado. Só mude para testar |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | geradas e guardadas no banco | Chaves das notificações push (veja abaixo). Trocar as chaves obriga cada aparelho a ligar as notificações de novo |
| `VAPID_SUBJECT` | `PUBLIC_URL` (se https) ou o e-mail de `MAIL_FROM` | Contato que vai junto no push (`https://...` ou `mailto:...`) |
| `PUSH_EXTRA_HOSTS` | vazio | Outros serviços de push aceitos, separados por vírgula (padrão: só Google, Mozilla, Apple e Microsoft) |

### Notificações no celular e no navegador (PWA)

Em **Configurações › Notificações**, **Ativar notificações** pede a permissão do navegador e inscreve o aparelho no
push. A partir daí chegam avisos de **mensagens** (seguindo a configuração de notificação de cada servidor, canal e
conversa) e de **amigo entrou na call** (canal de voz de um servidor em comum; no máximo um aviso a cada 10 min por
amigo), mesmo com o Concord fechado. Cada aparelho liga e desliga os dois tipos por conta própria; **Enviar teste**
confere se está chegando.

- Com o Concord na tela em algum aparelho, o push não vai: quem avisa é o próprio app (e o celular não toca à toa).
- Não perturbe, canal/servidor silenciado, bloqueio e solicitações de mensagem não geram push.
- **iPhone/iPad:** só funciona com o Concord adicionado à Tela de Início (Safari › Compartilhar › Adicionar à Tela de
  Início), no iOS 16.4 ou mais novo. A tela de notificações mostra o passo a passo.
- Precisa de HTTPS (ou `localhost`). Sair da conta ou encerrar a sessão em outro aparelho para de mandar.
- No `npm run dev` o service worker também é registrado (como `/sw.js?dev`, só com as notificações, sem cache).

### Modo TV (assistir às lives na TV)

Abra o Concord no navegador da TV: em vez da tela de login aparece um **QR code** e um **código de 8 letras**
(o endereço `/tv` abre o modo TV em qualquer navegador; numa TV reconhecida, a raiz já abre nele).

1. Aponte a câmera do celular para o QR: o Concord abre já pedindo para **conectar esta TV** (se não estiver logado,
   entra primeiro e a confirmação aparece em seguida).
2. Ou, no app, clique na sua foto (canto de baixo) › **Conectar TV** e digite o código. Também tem o botão em
   **Conta e segurança › Aparelhos conectados**.

Conectada, a TV mostra as **lives que a conta pode assistir** (amigos primeiro), sem entrar na chamada. Tudo pelo
controle remoto: setas para escolher, OK para assistir, Voltar para sair; dentro da live, esquerda/direita trocam de
live. Quem transmite vê o cartão **"fulano está te assistindo pela TV"** na própria live, recebe um aviso, e a TV entra
na contagem do olhinho de quem assiste.

- A TV recebe a tela direto de quem transmite (uma conexão a mais, só com a tela e o som da live). Por isso há um
  limite de 4 TVs por live.
- A sessão da TV só assiste: a API do app recusa o token dela (não manda mensagens, não entra em chamadas). Ela aparece
  em **Aparelhos conectados** como "TV · …"; **Encerrar** desconecta na hora. A própria TV tem **Desconectar TV**.
- O código vale 10 minutos e se renova sozinho. Só confirme um código de uma TV que está na sua frente.

### Entrar com Google e GitHub

Os botões só aparecem para os provedores configurados. Nos dois, o endereço de retorno usa o `PUBLIC_URL`, então
defina `PUBLIC_URL` com o endereço que as pessoas abrem (ex.: `https://chat.seudominio.com`; em `npm run dev`, use
`http://localhost:5173`).

**Google**

1. No [Google Cloud Console](https://console.cloud.google.com/), crie (ou escolha) um projeto e abra **Google Auth Platform** (o antigo "Tela de consentimento OAuth" em APIs e serviços). Preencha o nome do app e, em **Público-alvo**, publique o app (em "Teste", só os usuários de teste cadastrados conseguem entrar). Os escopos usados (`openid`, `email`, `profile`) não exigem verificação do Google.
2. Em **Clientes** (ou **Credenciais → Criar credenciais → ID do cliente OAuth**), crie um cliente do tipo **Aplicativo da Web**.
3. Em **URIs de redirecionamento autorizados**, adicione `PUBLIC_URL/api/auth/oauth/google/callback` (ex.: `https://chat.seudominio.com/api/auth/oauth/google/callback`).
4. Copie o ID e a chave secreta para `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

**GitHub**

1. Em **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**.
2. **Homepage URL**: o `PUBLIC_URL`. **Authorization callback URL**: `PUBLIC_URL/api/auth/oauth/github/callback`.
3. Gere um **client secret** e copie os dois para `GITHUB_CLIENT_ID` e `GITHUB_CLIENT_SECRET`.

Como funciona:

- A primeira entrada cria uma conta **sem senha**, com nome, foto e e-mail (já confirmado) do provedor. Se o e-mail já for de outra conta, o Concord pede para entrar nela e conectar o provedor em **Conta e segurança → Contas conectadas** (não junta contas sozinho).
- Quem tem conta pode conectar o Google e o GitHub em **Conta e segurança** e passar a entrar por eles. Contas sem senha podem definir uma ali.
- **App desktop:** o login abre no navegador padrão (o Google não deixa entrar de dentro de apps) e volta para o app pelo link `concord://`. Só a versão nova do app faz isso; as antigas não mostram os botões até atualizar.
- Detalhes e regras de segurança em `docs/specs/A6-entrar-com-google-e-github.md`.

### "sem resposta do Postgres em …@localhost:5432" no container

O container não recebeu a `DATABASE_URL` e caiu no padrão de desenvolvimento. **Dentro de um container, `localhost` é o próprio container**, não o banco. Defina `DATABASE_URL` com o host certo:

| Onde está o Postgres | DATABASE_URL |
|---|---|
| No `docker-compose.yml` deste projeto | já vem configurada: suba com `docker compose up -d --build` (não só `docker build`/`docker run`) |
| Serviço Postgres de uma plataforma (Coolify, EasyPanel, Dokploy, Portainer…) | a "connection URL interna" que a plataforma mostra, ex.: `postgres://usuario:senha@nome-do-servico:5432/banco` |
| Instalado no próprio servidor (fora do Docker) | `postgres://usuario:senha@host.docker.internal:5432/banco` e, no Linux, rode o container com `--add-host=host.docker.internal:host-gateway` (o Postgres precisa escutar nessa interface) |
| Em outro servidor | `postgres://usuario:senha@IP_OU_HOST:5432/banco` |

Enquanto o banco não responde, o app fica tentando de novo e mostra no log onde está tentando conectar; senha ou banco errados encerram o app com a explicação.

## Funcionalidades

- Contas com usuário/senha (scrypt + JWT) ou **entrando com o Google e o GitHub**, **foto de perfil**, nome de exibição e apelido por servidor
- **Perfil personalizado**: tema de duas cores, decoração animada na foto, efeito no cartão, fonte e degradê no nome (`docs/specs/U9-personalizar-perfil.md`)
- **Insígnias** de tempo jogando, online, em chamada e de casa, com 8 níveis (Novato → Imortal), mais Pioneiro do Beta, Honraria (dada pela administração) e a rara Estrela Cadente (`docs/specs/U8-insignias.md`)
- Servidores com **ícone** e convite por código ou link (`/?convite=CODIGO`)
- **Cargos com permissões** (estilo Discord): `@everyone`, cargos com cor, ordem e destaque na lista de membros; expulsar, banir/desbanir e desconectar da chamada
- Categorias de canal (criar, recolher, mover canais entre elas) e arrastar para reordenar canais, categorias e servidores
- Canais de texto: histórico com rolagem infinita, responder, reações, seletor de emoji, anexos (arrastar, colar ou escolher), menções (@pessoa, @cargo, #canal) com contador de menções não vistas, editar/apagar, **negrito**, `código`, blocos de código, links e prévia de imagens, "digitando…", não lidas
- Canais de voz: escolha de microfone, saída de áudio e câmera, teste de microfone, **supressão de ruído por IA** (RNNoise), volume por pessoa e silenciar para mim, ensurdecer, moderação (silenciar, ensurdecer e mover pessoas), indicador de fala, câmera e **transmissão de tela** com presets de qualidade e **folga pelo ping** (quem assiste segura a live o necessário para não travar numa internet instável; quem transmite manda uma cópia menor, no mesmo FPS, para quem está com a conexão ruim)
- **Sons** de entrar/sair, mutar, ensurdecer, transmissão e mensagem nova (com volume e liga/desliga por tipo)
- **Modo TV**: a TV se conecta pelo QR code ou por um código e assiste às lives dos amigos sem entrar na chamada
- **Bots**: crie os seus em Meus bots, adicione a servidores por link e programe com a mesma API do app; inclui o bot de exemplo **Lorito** (`docs/specs/B2-bots.md`) e o bot de música **Groove** (`docs/specs/B3-groove.md`)

### Permissões

| Permissão | O que libera |
|---|---|
| Administrador | Tudo (a hierarquia de cargos continua valendo) |
| Gerenciar servidor | Renomear, trocar ícone, gerar novo convite |
| Gerenciar cargos | Criar/editar/atribuir cargos **abaixo** do próprio cargo mais alto |
| Ver canais | Ver os canais e ler as mensagens (dá para tirar canal a canal) |
| Gerenciar canais | Criar, renomear, reordenar e excluir canais |
| Convidar pessoas | Ver o link de convite |
| Mudar o próprio apelido / Gerenciar apelidos | Usar um nome só neste servidor / mudar o de quem está abaixo |
| Expulsar / Banir membros | Moderação, só sobre quem está abaixo na hierarquia |
| Mover membros / Silenciar membros / Ensurdecer membros | Mover entre canais de voz ou desconectar / desligar o microfone / impedir de ouvir e falar, em todas as chamadas do servidor (só sobre quem está abaixo) |
| Pôr membros de castigo | Impedir por um tempo (até 28 dias) que alguém abaixo na hierarquia escreva, reaja ou entre em chamadas |
| Ver registro de auditoria | Ver quem mudou o quê no servidor (canais, cargos, permissões, moderação) |
| Enviar mensagens / Gerenciar mensagens | Escrever / apagar mensagens de outros e limpar reações |
| Mencionar @everyone, @here e todos os cargos | Avisar todo mundo do canal e mencionar cargos não mencionáveis |
| Anexar arquivos | Enviar imagens, vídeos e outros arquivos |
| Adicionar reações | Colocar um emoji novo numa mensagem (somar-se a uma reação existente é livre) |
| Conectar / Falar / Vídeo e transmissão | Entrar na voz / usar microfone / câmera e tela |

Cada canal ou categoria pode ter **exceções** para o `@everyone`, um cargo ou uma pessoa (liberar, negar ou padrão), em Editar canal > Permissões. É assim que se fazem canais privados e canais só de leitura.

O dono do servidor tem tudo e não pode ser alvo de ninguém. Ninguém concede uma permissão que não tem. **Todas as regras são validadas no servidor**; no front elas só escondem botões.

### Sobre o bloqueio do clique direito e do F12

No build de produção o app desativa o menu do clique direito (fora de campos de texto) e os atalhos do DevTools (F12, Ctrl+Shift+I/J/C, Ctrl+U). Isso só **dificulta** o acesso casual: qualquer pessoa ainda abre o DevTools pelo menu do navegador. A segurança real está nas validações do servidor. Em `npm run dev` o bloqueio fica desligado.

## Webhooks de entrada

Em **Configurações do servidor → Webhooks**, quem tem **Gerenciar servidor** pode criar
um endereço secreto para um canal de texto. Copie-o na criação ou renove para obter outro.
A renovação e a revogação invalidam o endereço anterior; as mensagens antigas são mantidas.

O sistema externo envia `POST` com `Content-Type: application/json` para esse endereço:

```json
{"content":"Build concluído", "username":"Integração CI", "avatar_url":"https://exemplo.com/avatar.png"}
```

`content` é obrigatório (até 2000 caracteres); nome e avatar são opcionais. O endereço
dispensa login e deve ser tratado como uma senha. O segredo é armazenado apenas como hash.
São permitidos 10 webhooks por canal e 8 mensagens por 5 segundos por webhook; o erro 429
informa `Retry-After` em segundos. Menções dessas mensagens não enviam notificações.
Os detalhes e os testes reproduzíveis estão em `docs/specs/B1-webhooks-de-entrada.md`
e `tests/README.md`.

## Bots

Em **Meus bots** (menu da sua conta, embaixo da lista de canais) você pede autorização para criar
bots; quando a administração aprova (em Configurações > Admin > Bots), você cria até 10 bots e
recebe um guia de como programar, ligar e adicionar cada um. Quem conecta a conta ao GitHub não
precisa esperar: a criação de bots libera na hora e a pessoa ganha a insígnia **Dev**. Cada um
tem um usuário próprio, com a etiqueta **BOT**, e um token que aparece uma vez só (dá para gerar
outro, o que derruba o antigo). Monte ali o **link para adicionar**, escolhendo as permissões, e
mande para quem gerencia um servidor: o link `/?bot=ID&permissoes=N` abre a tela **Adicionar bot**,
onde a pessoa escolhe o servidor e pode tirar permissões. O bot entra com um cargo com o nome dele.

O programa do bot usa a mesma API e o mesmo Socket.IO do app, com o cabeçalho
`Authorization: Bot <token>` (no socket, `auth: { token: 'Bot <token>' }`):

```js
import { io } from 'socket.io-client';
const socket = io('http://localhost:3001', { auth: { token: `Bot ${TOKEN}` }, transports: ['websocket'] });
socket.on('message:new', async (m) => {
  if (m.author.bot || m.content !== '!oi') return;
  await fetch(`http://localhost:3001/api/channels/${m.channelId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bot ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'Oi! 👋', replyTo: m.id }),
  });
});
```

O bot é um membro como outro qualquer: permissões, hierarquia, castigos e limites valem para ele.
Não tem senha, amigos nem mensagens diretas, e só entra em chamada de servidor com o LiveKit ligado.
A lista do que é liberado e os detalhes estão em `docs/specs/B2-bots.md`.

### Lorito, o bot que vem em todo servidor

`bots/lorito` é um bot completo, escrito sobre essa API: comandos com prefixo (`l!ajuda`),
brincadeiras, sementes 🌻 com recompensa diária, níveis por conversa, boas-vindas e moderação.

Ele vem em todo servidor, sem configurar nada. O próprio servidor do app cria o bot e liga o
programa dele junto (também no `npm run dev` e no `Dockerfile`). Todo servidor novo já nasce com o
Lorito, e na primeira vez ele entra também nos servidores que já existiam. Sementes, níveis e
configurações ficam no banco. Quem gerencia o servidor pode expulsá-lo; para trazer de volta, use
**Adicionar o Lorito** no menu do servidor. `LORITO=off` desliga.

O mesmo código também serve de modelo para escrever o seu bot e roda à parte, com um bot seu
criado em **Meus bots**: veja `bots/lorito/README.md`. Os detalhes estão em `docs/specs/B2-bots.md`.

### Groove, o bot de música

`bots/groove` entra na chamada de quem pede e toca música do YouTube (e músicas do Spotify, que ele
procura no YouTube): `!play`, fila, votação para pular, repetição, cargo DJ e **autoplay**, que
continua com músicas no mesmo estilo quando a fila acaba.

A música toca **no app de cada um**, no player do YouTube, sincronizada pelo Groove (como o
**Assistir juntos**): quem pede já ouve, e os outros recebem o convite **Ouvir junto**. Quem ouve tem
o player no canto da tela com o próprio volume, ganha um fone na foto da chamada e, no app de Windows,
a música com a capa no overlay do jogo. `GROOVE_AUDIO=servidor` volta para o áudio mandado pela
chamada (que o YouTube costuma bloquear em servidores na nuvem).

Como o Lorito, ele vem em todo servidor, com foto própria: o servidor do app cria o bot e liga o
programa junto (o `Dockerfile` já traz o ffmpeg e o yt-dlp, e o Groove atualiza o yt-dlp ao ligar).
Precisa do LiveKit ligado. Se for expulso, **Adicionar o Groove** no menu do servidor traz de volta;
`GROOVE=off` desliga.

Na chamada, clicar no quadro do Groove abre o **painel**: a música com a capa, a barra (clique para ir
a um ponto), pausar, pular, voltar, repetir, embaralhar, volume, autoplay, ouvir junto, a fila (tocar, subir,
descer, tirar) e a caixa para pôr música ou buscar. Cada botão roda o comando do chat, com as mesmas
regras.

Também roda à parte, num contêiner próprio (`bots/groove/Dockerfile`), com um bot seu. Instalação,
comandos e o aviso sobre os termos do YouTube estão em `bots/groove/README.md`; os detalhes, em
`docs/specs/B3-groove.md`.

## Atividades (jogos na chamada)

Numa chamada, o botão de controle abre **Atividades**: escolha um jogo e ele aparece no palco da
chamada, como uma transmissão; quem está na chamada entra com **Entrar no jogo** e cada um joga na
própria tela. Vem junto o **Choque de Aura** (um jogador, compilado para WebAssembly). Qualquer
membro do servidor envia jogos web (`.html` ou `.zip` com `index.html`, até 40 MB) ou adiciona o
**link** de um jogo que já está na web (ex.: `https://lolidle.com/jogar`); 25 jogos por servidor, 5
por membro, contando os dois. Quem adicionou ou quem gerencia o servidor apaga.

O jogo por link abre dentro da chamada se o site deixar ser aberto dentro de outro. Se não deixar (o
site manda `X-Frame-Options` ou `frame-ancestors`, como o LoLdle e o Poki), o app de Windows abre o
site mesmo assim, numa página do próprio app por cima do quadro do jogo; no navegador, cada um joga
numa janela à parte e a chamada mostra quem está jogando. O servidor confere isso ao adicionar o link.

O jogo roda isolado (sem acesso ao app, à conta nem à API) e fala com o app pelo SDK:

```html
<script src="/api/activities/sdk.js"></script>
<script type="module">
  const od = window.OpenDiscordActivity;
  const { me, players, hostId } = await od.ready();
  od.on('message', (data, fromId) => { /* jogada de outro jogador */ });
  od.on('players', (players) => { /* entrou ou saiu alguém */ });
  od.send({ tipo: 'jogada', x: 3 });           // para todos; od.send(dados, id) para um só
  await od.storage.set('save', texto);         // guardado no app de quem joga
</script>
```

Mensagens de até 16 KB (até 60 por segundo por jogador); o storage guarda até 512 mil caracteres por
chave e 1 milhão por jogo, por pessoa. Aberto fora do OpenDiscord, o SDK funciona com um jogador só
e o `localStorage`. Detalhes em `docs/specs/V13-atividades.md`.

## Arquitetura

```
server/src
  index.ts          Express + estáticos + Socket.IO (roda as migrações ao iniciar)
  db.ts             pool do Postgres, transações, migrações
  migrations.ts     schema versionado
  permissions.ts    cálculo de permissões e hierarquia
  realtime.ts       presença, digitação, estado de voz, sinalização do modo TV, atividades
  livekit.ts        tokens e permissões das salas do LiveKit (mídia das chamadas)
  bots.ts           tokens de bot e rotas liberadas para bots
  activities.ts     atividades: catálogo de jogos, envio (zip.ts) e limites
  routes/           auth, perfil, servidores/canais, cargos/moderação, mensagens, mídia, aplicações
server/activities   SDK das atividades e os jogos que vêm junto (games/)
bots/lorito         bot de exemplo (SDK pequeno em src/sdk, comandos em src/commands)
bots/groove         bot de música que vem em todo servidor: chamada pelo LiveKit, yt-dlp + ffmpeg, fila, autoplay e painel
web/src
  voice/engine.ts   chamada: microfone (RNNoise, portão, modificador), câmera, tela, presets
  voice/lk.ts       transporte pelo LiveKit (publicar, assinar lives, simulcast)
  voice/activity.ts atividades: estado, ações e a ponte com o jogo
  permissions.ts    espelho das permissões (só para a interface)
  sounds.ts         sons sintetizados com Web Audio
  actions.ts        sessão, eventos do socket, chamadas à API
  components/       interface
```

### Limites conhecidos

- **Portas:** o LiveKit precisa de portas abertas e IP público (veja **LiveKit**). Sem isso, ninguém de fora ouve ninguém.
- O **modo TV** ainda é P2P (uma conexão por TV assistindo).
- O estado de voz fica em memória: se o backend reiniciar, todos caem da chamada e entram de novo.
