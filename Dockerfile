# syntax=docker/dockerfile:1
# Imagem única do GoAnime Web (plano MIN-2, seção 7).

# 1) bridge (Go)
FROM golang:1.27-bookworm AS bridge
WORKDIR /src/bridge
COPY bridge/go.mod bridge/go.sum ./
RUN go mod download
COPY bridge/ ./
# O spike compilou e rodou com CGO_ENABLED=0 (o sqlite não é usado nos caminhos do bridge).
RUN CGO_ENABLED=0 go build -p 2 -trimpath -ldflags='-s -w' -o /out/goanime-bridge . \
 && /out/goanime-bridge --version

# 2) front + back (Node)
FROM node:24-bookworm-slim AS app
WORKDIR /src
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# 3) runtime
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/*
COPY --from=bridge /out/goanime-bridge /usr/local/bin/goanime-bridge
COPY --from=app /src/server/dist /app/server
COPY --from=app /src/web/dist /app/public
ENV HOME=/data NODE_ENV=production PORT=8282 PUBLIC_DIR=/app/public NODE_OPTIONS=--max-old-space-size=192
EXPOSE 8282
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:8282/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "/app/server/index.js"]
