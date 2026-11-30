# OpenDiscord

Chat em tempo real no estilo Discord: servidores, canais de texto, canais de voz, câmera e **transmissão de tela ao vivo**.

- **Back:** Node 24 + TypeScript, Express 5, Socket.IO, SQLite (`node:sqlite`, sem dependência nativa)
- **Front:** React 19 + Vite, Zustand
- **Voz, câmera e tela:** WebRTC P2P em malha (o servidor só faz a sinalização)

## Rodando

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

Abra http://localhost:5173.

### Produção (uma porta só)

```powershell
npm run build
```

```powershell
npm start
```

O backend entrega o front compilado (`web/dist`), a API e o WebSocket, tudo em **`3001`** (ou na variável `PORT`).

### Docker

```powershell
docker compose up -d --build
```

Sobe o app em `http://localhost:3001` (escutando só em `127.0.0.1`). O banco e o segredo JWT ficam no volume `opendiscord-data`, então sobrevivem a `docker compose down` e a rebuilds (só `docker compose down -v` apaga).

Para subir o **tunnel do Cloudflare junto**, crie o tunnel no painel Zero Trust, coloque `TUNNEL_TOKEN=...` num arquivo `.env` na raiz do projeto, aponte o hostname público para `http://opendiscord:3001` e rode:

```powershell
docker compose --profile tunnel up -d --build
```

Sem compose:

```powershell
docker build -t opendiscord .
```

```powershell
docker run -d --name opendiscord -p 127.0.0.1:3001:3001 -v opendiscord-data:/app/server/data opendiscord
```

## Publicando com Cloudflare Tunnel

Use o modo produção (ou o Docker acima) e aponte o tunnel para `http://localhost:3001`:

```powershell
cloudflared tunnel --url http://localhost:3001
```

Ou, num tunnel nomeado (`config.yml`):

```yaml
ingress:
  - hostname: chat.seudominio.com
    service: http://localhost:3001
  - service: http_status:404
```

Pontos importantes:

- **WebSocket** funciona pelo tunnel sem configuração extra (o Socket.IO usa `/socket.io`).
- **HTTPS é obrigatório** para microfone, câmera e transmissão de tela (o navegador bloqueia em `http://` fora do `localhost`). O Cloudflare já entrega HTTPS.
- **A mídia não passa pelo Cloudflare.** Áudio e vídeo vão direto entre os navegadores (P2P). O STUN padrão resolve a maioria das redes domésticas; atrás de NAT restritivo (rede corporativa, 4G/CGNAT) é preciso um servidor **TURN** (coturn, Cloudflare Realtime TURN, Twilio etc.), configurado em `ICE_SERVERS` no `server/.env`.
- Não aponte o tunnel para a `5173`: o servidor de dev do Vite recusa hostnames desconhecidos e não é feito para ficar exposto.

## Configuração (`server/.env`)

Copie `server/.env.example` para `server/.env`:

| Variável | Padrão | Uso |
|----------|--------|-----|
| `PORT` | `3001` | Porta do backend em produção |
| `JWT_SECRET` | gerado em `server/data/jwt.secret` | Segredo dos tokens de login |
| `DATA_DIR` | `server/data` | Onde fica o SQLite |
| `MAX_VOICE_PARTICIPANTS` | `8` | Limite de pessoas por canal de voz |
| `ICE_SERVERS` | STUN do Google | JSON com STUN/TURN |

## Funcionalidades

- Contas com usuário/senha (scrypt + JWT)
- Servidores com convite por código ou link (`/?convite=CODIGO`)
- Canais de texto: histórico com rolagem infinita, editar/apagar, **negrito**, `código`, blocos de código, links e prévia de imagens, "fulano está digitando…", não lidas
- Membros com presença online/offline
- Canais de voz: microfone, ensurdecer, indicador de quem está falando, câmera, **transmitir tela** (com áudio da aba/sistema quando o navegador permite), destaque e tela cheia
- Na barra lateral, quem está em cada canal de voz e quem está **AO VIVO** (clique para assistir)

## Arquitetura

```
server/src
  index.ts        Express + estáticos + Socket.IO
  realtime.ts     presença, digitação, estado de voz e repasse da sinalização WebRTC
  routes/         auth, servidores/canais, mensagens
  db.ts, repo.ts  SQLite
web/src
  voice/engine.ts WebRTC (perfect negotiation, replaceTrack, detector de fala, reinício de ICE)
  actions.ts      sessão, eventos do socket, chamadas à API
  components/     interface
```

### Limites conhecidos

- **Malha P2P:** cada pessoa envia sua mídia para cada outra. Funciona bem até ~6–8 pessoas por canal (menos se todos estiverem com câmera ou tela). Para mais gente, o caminho é um SFU (LiveKit, mediasoup) no lugar da malha.
- O estado de voz fica em memória: se o backend reiniciar, todos caem da chamada e entram de novo.
