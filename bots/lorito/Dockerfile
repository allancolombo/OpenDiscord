# syntax=docker/dockerfile:1
# Lorito em contêiner (Easypanel, Docker...). O contexto do build é a RAIZ do repositório:
#   docker build -f bots/lorito/Dockerfile -t lorito .
#   docker run -d --name lorito -e LORITO_TOKEN=... -e OPENDISCORD_URL=https://... -v lorito-data:/data lorito

# ---------- build: compila o TypeScript para bots/lorito/dist ----------
FROM node:24-alpine AS build
WORKDIR /app

# Só os manifests primeiro, para aproveitar o cache do npm ci entre builds.
COPY package.json package-lock.json ./
COPY bots/lorito/package.json bots/lorito/
RUN npm ci --workspace=bots/lorito

COPY bots/lorito bots/lorito
RUN npm run build -w bots/lorito

# ---------- runtime: só o socket.io-client e o JavaScript compilado ----------
FROM node:24-alpine
ENV NODE_ENV=production \
    LORITO_DATA=/data/lorito.json
WORKDIR /app

COPY package.json package-lock.json ./
COPY bots/lorito/package.json bots/lorito/
RUN npm ci --omit=dev --workspace=bots/lorito && npm cache clean --force

COPY --from=build /app/bots/lorito/dist bots/lorito/dist

# Sementes, níveis e configurações ficam em /data/lorito.json: monte um volume em /data.
RUN mkdir -p /data && chown -R node:node /data
USER node
WORKDIR /app/bots/lorito

# O Lorito não abre porta nenhuma: só conecta no servidor do OpenDiscord.
# Recebe SIGTERM direto (sem npm no meio) e grava os dados antes de sair.
CMD ["node", "dist/index.js"]
