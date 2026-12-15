# syntax=docker/dockerfile:1
# Groove em contêiner (Easypanel, Docker...). O contexto do build é a RAIZ do repositório:
#   docker build -f bots/groove/Dockerfile -t groove .
#   docker run -d --name groove -e GROOVE_TOKEN=... -e GROOVE_URL=https://... groove
#
# Debian (e não Alpine): o @livekit/rtc-node só traz o binário nativo para glibc.

# ---------- build: compila o TypeScript para dist ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY bots/groove/package.json bots/groove/package-lock.json ./
RUN npm ci
COPY bots/groove/tsconfig.json ./
COPY bots/groove/src src
RUN npm run build

# ---------- runtime: node + ffmpeg + yt-dlp ----------
FROM node:24-bookworm-slim
# ffmpeg converte o áudio; o yt-dlp fica num venv do Python que o usuário node pode atualizar
# (o YouTube muda sempre, e yt-dlp velho para de tocar). O yt-dlp usa o próprio node como
# interpretador de JavaScript para as assinaturas do YouTube.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/yt-dlp \
 && /opt/yt-dlp/bin/pip install --no-cache-dir --disable-pip-version-check -U "yt-dlp[default]" \
 && chown -R node:node /opt/yt-dlp
ENV NODE_ENV=production \
    YTDLP_PATH=/opt/yt-dlp/bin/yt-dlp \
    FFMPEG_PATH=ffmpeg
WORKDIR /app
COPY bots/groove/package.json bots/groove/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist dist
COPY bots/groove/start.sh ./
USER node

# O Groove não abre porta nenhuma: conecta no servidor do Concord e no LiveKit.
CMD ["sh", "start.sh"]
