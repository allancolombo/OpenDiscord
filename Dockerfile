# syntax=docker/dockerfile:1

# ---------- build: compila o front (web/dist), o back (server/dist) e o Lorito (bots/lorito/dist) ----------
FROM node:24-alpine AS build
WORKDIR /app

# Só os manifests primeiro, para aproveitar o cache do npm ci entre builds.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
COPY bots/lorito/package.json bots/lorito/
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
COPY bots/lorito/package.json bots/lorito/
RUN npm ci --omit=dev --workspace=server --workspace=bots/lorito && npm cache clean --force

COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
# Lorito, o bot que vem em todo servidor: o servidor liga este programa sozinho (server/src/lorito.ts).
COPY --from=build /app/bots/lorito/dist bots/lorito/dist
# Atividades: o SDK dos jogos e os jogos de fábrica (Choque de Aura).
COPY server/activities server/activities
# Conector do Claude: o script que o superadmin baixa no painel e roda na própria máquina.
COPY server/claude server/claude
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
