# syntax=docker/dockerfile:1
# Muse em contêiner (Easypanel, Docker...). O contexto do build é a RAIZ do repositório:
#   docker build -f bots/muse/Dockerfile -t muse .
#   docker run -d --name muse -e MUSE_TOKEN=... -e OPENDISCORD_URL=https://... \
#     -e MUSE_MODEL_API_URL=https://... -e MUSE_MODEL_API_KEY=... -e MUSE_MODEL=... muse
# Token e chave vêm só das variáveis de ambiente: nunca grave os dois na imagem nem no repo.

# ---------- build: compila o TypeScript para bots/muse/dist ----------
FROM node:24-alpine AS build
WORKDIR /app

# Só os manifests primeiro, para aproveitar o cache do npm ci entre builds.
COPY package.json package-lock.json ./
COPY bots/muse/package.json bots/muse/
RUN npm ci --workspace=bots/muse

COPY bots/muse bots/muse
RUN npm run build -w bots/muse

# ---------- runtime: só o socket.io-client e o JavaScript compilado ----------
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY bots/muse/package.json bots/muse/
RUN npm ci --omit=dev --workspace=bots/muse && npm cache clean --force

COPY --from=build /app/bots/muse/dist bots/muse/dist

USER node
WORKDIR /app/bots/muse

# O Muse não abre porta nenhuma: só conecta no servidor do OpenDiscord e no provedor do modelo.
# Recebe SIGTERM direto (sem npm no meio).
CMD ["node", "dist/index.js"]
