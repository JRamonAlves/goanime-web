# goanime-web

Interface web do [GoAnime](https://github.com/alvarorichard/Goanime) para o home server. Serve para buscar e baixar filmes, episódios e temporadas inteiras direto nas bibliotecas do Jellyfin, com escolha de áudio (Dublado/Legendado). É de usuário único e não tem login: o acesso é pela LAN ou pelo Tailscale.

## O que faz

- **Buscar:** procura em todas as fontes do GoAnime ou só nas PT-BR / filmes e séries. Os resultados podem ser filtrados por texto, fonte, idioma e tipo.
- **Painel do título:** escolhe o tipo de destino (Anime, Série ou Filme), o nome no Jellyfin, a temporada na fonte e no Jellyfin e o áudio. Baixa episódios selecionados, um intervalo (`1-12, 15, 20-`), a temporada inteira ou o filme. Episódios já baixados aparecem marcados.
- **Downloads:** fila com progresso, cancelar, tentar de novo e remover do histórico.
- **Biblioteca:** o que já está nas pastas do Jellyfin (temporadas, episódios, tamanho, data).
- Mostra o espaço livre em disco e recusa começar um episódio com menos de `MIN_FREE_GB` livres.

Os arquivos são gravados assim (o Jellyfin reconhece sem configuração extra):

| Tipo | Caminho |
|---|---|
| Anime | `/media/anime/<Nome>/Season <NN>/<Nome> S<NN>E<EE>.mp4` |
| Série | `/media/series/<Nome>/Season <NN>/<Nome> S<NN>E<EE>.mp4` |
| Filme | `/media/movie/<Nome> (<Ano>)/<Nome> (<Ano>).mp4` (sem ano: `/media/movie/<Nome>/<Nome>.mp4`) |

O download vai primeiro para `/media/.goanime-tmp/` e só é movido para a biblioteca quando termina e passa no `ffprobe`. Assim o Jellyfin nunca vê arquivo pela metade. Um áudio por pasta: para ter Dublado e Legendado da mesma obra, use nomes diferentes (ex.: `Frieren` e `Frieren (Legendado)`).

## Arquitetura

```
navegador ──► Node 24 (Hono, TypeScript) :8282
                ├─ /            front compilado (Vite + React 19 + Tailwind v4 + TanStack Query)
                ├─ /api/...     API JSON
                ├─ fila de downloads (/data/jobs.json, 1 worker, 3 tentativas por episódio)
                └─ subprocesso ──► goanime-bridge (Go, pkg/goanime) ──► ffmpeg / ffprobe
```

- **`bridge/`:** CLI Go sem estado (`goanime-bridge`) em cima de `pkg/goanime`. Responde em JSON e manda o progresso em NDJSON. O backend só fala com o GoAnime por ele.
- **`server/`:** backend TypeScript. Fica em `src/goanime` (adaptador do bridge), `src/jobs` (fila), `src/library` (nomes, pastas, espaço livre), `src/jellyfin` (refresh) e `src/routes` (API). O build gera um arquivo só (`server/dist/index.js`, esbuild).
- **`web/`:** frontend com as abas Buscar, Downloads e Biblioteca.
- **`shared/`:** tipos da API usados pelo back e pelo front.
- **`Dockerfile`:** imagem única de 3 estágios (bridge Go → build Node → runtime com ffmpeg).

### Contrato do bridge

```
goanime-bridge search    --query Q [--scope all|ptbr|movietv] [--source NOME]
goanime-bridge seasons   --ref REF
goanime-bridge episodes  --ref REF [--season N] [--audio Dublado|Legendado]
goanime-bridge download  --ref REF --episode N [--season N] [--audio A] --out ARQUIVO.part
goanime-bridge --version
```

O stdout só tem JSON (`download` emite NDJSON: `resolving`, `progress`, `done` ou `error`), e os logs vão para o stderr. Códigos de saída: `0` ok, `1` outro erro, `2` uso inválido, `3` não encontrado, `4` erro da fonte, `5` cancelado (`SIGTERM`, apaga o parcial).

Limitações conhecidas da v1:
- As versões dublada e legendada do **AnimesFHD** são lidas da API do próprio site (`bridge/animesfhd.go`), porque a listagem de versões do GoAnime é interna.
- O **AnimesDigital** não aparece na busca: a biblioteca pública devolve a página do player do Blogger, e não o vídeo.

## API

| Rota | O que faz |
|---|---|
| `GET /healthz` | `ok` se o bridge responde `--version`, senão 503 |
| `GET /api/search?q=…&scope=all\|ptbr\|movietv` | resultados com `id` (válido por 1 h) |
| `GET /api/titles/{id}/seasons` | `[{number, audios}]`; vazia = filme |
| `GET /api/titles/{id}/episodes?season=N&audio=Dublado` | `[{number, title, durationSec}]` |
| `POST /api/jobs` | `{titleId, mediaType, showName, season, sourceSeason?, audio, episodes: [...] \| "all", year?}` → `201 {jobId}` |
| `GET /api/jobs` | jobs com status e progresso |
| `POST /api/jobs/{id}/cancel` · `POST /api/jobs/{id}/retry` · `DELETE /api/jobs/{id}` | cancelar, tentar de novo os que falharam, remover do histórico |
| `GET /api/library?type=anime\|series\|movie` | conteúdo das bibliotecas |
| `GET /api/disk` | `{freeBytes, totalBytes, minFreeBytes}` |

Os erros vêm sempre em JSON: `{"error": "mensagem"}`.

## Variáveis de ambiente

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` | `8282` | porta HTTP |
| `DATA_DIR` | `/data` | `jobs.json` (no container, `HOME=/data` guarda também o estado do GoAnime) |
| `LIB_ANIME` / `LIB_SERIES` / `LIB_MOVIE` | `/media/anime`, `/media/series`, `/media/movie` | destinos e aba Biblioteca |
| `TMP_DIR` | `/media/.goanime-tmp` | parciais; precisa estar no mesmo disco das bibliotecas |
| `MIN_FREE_GB` | `20` | espaço mínimo livre para começar um episódio |
| `GOANIME_BRIDGE` | `/usr/local/bin/goanime-bridge` | caminho do bridge |
| `BRIDGE_TIMEOUT_S` | `90` | limite de `search`/`seasons`/`episodes` |
| `DOWNLOAD_IDLE_S` | `600` | download sem nenhum evento por esse tempo é morto e conta como falha |
| `JELLYFIN_URL` | `http://jellyfin:8096` | refresh da biblioteca |
| `JELLYFIN_API_KEY` | vazio | sem ela o refresh é pulado (o Jellyfin acha os arquivos no scan dele) |
| `PUBLIC_DIR` | `/app/public` | front compilado |

## Rodar localmente

Requisitos: Node 24. Para o bridge real: Go 1.27 e ffmpeg/ffprobe no `PATH`.

```bash
npm ci
npm run dev              # bridge falso: sem rede e sem Go, dados fixos e download de um MP4 de exemplo
npm run dev:real         # compila bridge/ em .bin/ e usa o GoAnime de verdade
npm run dev -- --reset   # apaga .dev/ (fila e bibliotecas locais) antes de subir
```

Abra http://localhost:5173 (front com hot reload, proxy de `/api` para o backend em `:8282`, que reinicia sozinho a cada mudança em `server/`). Ctrl+C encerra os dois.

O script (`scripts/dev.mjs`) grava tudo em `.dev/` (`data/`, `anime/`, `series/`, `movie/`, `tmp/`) e usa `MIN_FREE_GB=0`.

Para mudar isso, copie o exemplo e descomente o que quiser:

```bash
cp .env.example .env
```

O `.env` fica fora do git e aceita as variáveis da tabela acima, mais `DEV_BRIDGE=fake|real` (padrão do `npm run dev`; `--real` força o real). Caminhos relativos são relativos à raiz do repo. A ordem de prioridade é shell > `.env` > padrões de dev, então dá para sobrescrever uma vez só: `LIB_ANIME=~/Videos/anime npm run dev:real`.

Build de produção sem Docker: `npm run build` e depois `PUBLIC_DIR=web/dist node --env-file-if-exists=.env server/dist/index.js`, rodando da raiz do repo. Aqui não há padrões de dev: as pastas que não estiverem no `.env` caem nos padrões de container (`/data`, `/media/...`).

## Verificar

```bash
npm test          # vitest do servidor e do front
npm run lint      # ESLint + tsc --noEmit
npm run build
(cd bridge && go vet ./... && go test ./...)   # testes do bridge com servidor HTTP local, sem fonte real
```

Com o app rodando:

```bash
curl -s http://localhost:8282/healthz                 # → ok
curl -s 'http://localhost:8282/api/search?q=naruto' | head -c 300
```

Teste de ponta a ponta: aba **Buscar** → `naruto` → abrir o título → marcar o episódio 1 → **Baixar selecionados** → a aba **Downloads** mostra o progresso até `concluído` → o arquivo aparece na aba **Biblioteca** e no Jellyfin.

## Docker

```bash
docker build -t goanime-web:local .
docker run --rm --init -p 8282:8282 -u 1000:1000 \
  -v "$PWD/data:/data" -v /caminho/media:/media goanime-web:local
```

O `docker-compose.example.yml` é uma cópia de referência da compose usada no home server (`JRamonAlves/home-server-application`, diretório `goanime-web/`). Ele roda como `1000:1000`, monta `/home/ramon/media` em `/media`, liga a porta em `${WIRED_IP}:8282` e entra na rede `media-services` do Jellyfin. Use `init: true` (ou `--init`) para o `SIGTERM` chegar ao Node, que devolve o download em curso para a fila antes de sair.

O servidor tem pouca RAM livre. Se o build for morto por falta de memória, construa em outra máquina e envie a imagem:

```bash
docker build -t goanime-web:local .
docker save goanime-web:local | ssh ramon@192.168.0.5 docker load
# no servidor: docker compose -f goanime-web/docker-compose.yml up -d --no-build
```

### Imagem no Docker Hub (CI)

O workflow `.github/workflows/docker.yml` roda no GitHub Actions:

- **Pull request para a `main`:** lint, testes (Node e Go), build do app e build da imagem, **sem publicar**.
- **Push na `main` (merge):** os mesmos testes, depois build e publicação no Docker Hub com as tags `latest` e `sha-<commit>` (só `linux/amd64`).

Configuração única no GitHub (*Settings → Secrets and variables → Actions*):

| Nome | Tipo | Valor |
|---|---|---|
| `DOCKERHUB_USERNAME` | secret | usuário do Docker Hub |
| `DOCKERHUB_TOKEN` | secret | access token do Docker Hub com permissão *Read & Write* |
| `DOCKERHUB_IMAGE` | variable (opcional) | nome completo da imagem; padrão `<usuário>/goanime-web` |

Crie o repositório `goanime-web` no Docker Hub como **privado** antes do primeiro push, porque o código deste repo é privado. Para usar a imagem publicada no servidor, troque `build:`/`pull_policy: build` da compose por `image: <usuário>/goanime-web:latest`, faça `docker login` no servidor e atualize com `docker compose pull && docker compose up -d`.

## Atualizar o GoAnime

1. Em `bridge/go.mod`, troque a versão de `github.com/alvarorichard/Goanime/v2` e rode `cd bridge && go mod tidy`.
2. Rode `go vet ./... && go test ./...`.
3. Refaça o spike com a fonte real, cada comando num processo novo e com `</dev/null`:
   ```bash
   B=./.bin/goanime-bridge
   $B search --query frieren --source animefire </dev/null     # JSON só no stdout
   $B seasons --ref <REF> </dev/null
   $B episodes --ref <REF> </dev/null
   $B download --ref <REF> --episode 1 --out /tmp/x.mp4.part </dev/null
   ffprobe -v error -show_entries format=duration:stream=codec_type /tmp/x.mp4.part
   ```
   Confira pelo menos AnimeFire, AnimesFHD Dublado (`--season 1 --audio Dublado`) e um filme do StartFlix.
4. Se a API pública mudou, ajuste `bridge/` sem mudar o contrato acima. Assim o backend não muda.
