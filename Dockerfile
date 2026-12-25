# syntax=docker/dockerfile:1

# Debian (e não Alpine): o Groove usa o @livekit/rtc-node, que só traz o binário nativo para glibc.

# ---------- build: compila o front (web/dist), o back (server/dist) e os bots padrão (bots/*/dist) ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app

# Só os manifests primeiro, para aproveitar o cache do npm ci entre builds.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
COPY bots/lorito/package.json bots/lorito/
COPY bots/groove/package.json bots/groove/
COPY bots/muse/package.json bots/muse/
RUN npm ci

COPY . .
RUN npm run build

# ---------- runtime: só o necessário para rodar o servidor ----------
FROM node:24-bookworm-slim
# Groove, o bot de música: ffmpeg converte o áudio e o yt-dlp (num venv que o usuário node pode
# atualizar; o Groove atualiza ao ligar) busca as músicas.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/yt-dlp \
 && /opt/yt-dlp/bin/pip install --no-cache-dir --disable-pip-version-check -U "yt-dlp[default]" \
 && chown -R node:node /opt/yt-dlp
ENV NODE_ENV=production \
    PORT=3001 \
    YTDLP_PATH=/opt/yt-dlp/bin/yt-dlp
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
COPY bots/lorito/package.json bots/lorito/
COPY bots/groove/package.json bots/groove/
RUN npm ci --omit=dev --workspace=server --workspace=bots/lorito --workspace=bots/groove && npm cache clean --force

COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
# Lorito, o bot que vem em todo servidor: o servidor liga este programa sozinho (server/src/lorito.ts).
COPY --from=build /app/bots/lorito/dist bots/lorito/dist
# Groove, o bot de música que também vem em todo servidor (server/src/groove.ts).
COPY --from=build /app/bots/groove/dist bots/groove/dist
# Atividades: o SDK dos jogos e os jogos de fábrica (Choque de Aura).
COPY server/activities server/activities
# Conector do Claude: o script que o superadmin baixa no painel e roda na própria máquina.
COPY server/claude server/claude
# Arquivos das cartas do perfil oficial do Concord (server/src/concordLetters.ts).
COPY server/cartas server/cartas
# Instalador do app desktop (npm run release:desktop): download no site e atualização automática.
COPY releases releases

# Dados, fotos e o segredo JWT ficam no Postgres (DATABASE_URL). Os anexos das
# mensagens ficam em /app/server/data/uploads (monte um volume aí).
RUN mkdir -p /app/server/data/uploads && chown -R node:node /app/server/data
USER node
WORKDIR /app/server
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
