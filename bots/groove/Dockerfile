# syntax=docker/dockerfile:1
# Groove em contêiner (Easypanel, Docker...). O contexto do build é a RAIZ do repositório:
#   docker build -f bots/groove/Dockerfile -t groove .
#   docker run -d --name groove -e GROOVE_TOKEN=... -e GROOVE_URL=https://... groove
#
# Debian (e não Alpine): o @livekit/rtc-node só traz o binário nativo para glibc.

# ---------- build: compila o TypeScript para bots/groove/dist ----------
FROM node:24-bookworm-slim AS build
WORKDIR /app
# Só os manifests primeiro, para aproveitar o cache do npm ci entre builds.
COPY package.json package-lock.json ./
COPY bots/groove/package.json bots/groove/
RUN npm ci --workspace=bots/groove
COPY bots/groove bots/groove
RUN npm run build -w bots/groove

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
COPY package.json package-lock.json ./
COPY bots/groove/package.json bots/groove/
RUN npm ci --omit=dev --workspace=bots/groove && npm cache clean --force
COPY --from=build /app/bots/groove/dist bots/groove/dist
COPY bots/groove/start.sh bots/groove/
USER node
WORKDIR /app/bots/groove

# O Groove não abre porta nenhuma: conecta no servidor do Concord e no LiveKit.
CMD ["sh", "start.sh"]
