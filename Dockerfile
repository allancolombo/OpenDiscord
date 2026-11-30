# syntax=docker/dockerfile:1

# ---------- build: compila o front (web/dist) e o back (server/dist) ----------
FROM node:24-alpine AS build
WORKDIR /app

# Só os manifests primeiro, para aproveitar o cache do npm ci entre builds.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci

COPY . .
RUN npm run build

# ---------- runtime: só o necessário para rodar o servidor ----------
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=3001
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace=server && npm cache clean --force

COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist

# Banco SQLite e segredo JWT ficam aqui: monte um volume para não perder ao recriar o container.
RUN mkdir -p server/data && chown -R node:node server/data
VOLUME ["/app/server/data"]

USER node
WORKDIR /app/server
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
