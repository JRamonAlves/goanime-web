<p align="center">
  <img src="docs/assets/banner.jpg" alt="GoAnime Web: busque e baixe animes, filmes e séries pelo navegador, direto na sua pasta de mídia" width="100%">
</p>

<p align="center">
  <a href="#-começo-rápido"><strong>Começo rápido</strong></a> &middot;
  <a href="#-funcionalidades"><strong>Funcionalidades</strong></a> &middot;
  <a href="#-configuração"><strong>Configuração</strong></a> &middot;
  <a href="#-desenvolvimento"><strong>Desenvolvimento</strong></a> &middot;
  <a href="https://hub.docker.com/r/jramonalves/goanime-web"><strong>Docker Hub</strong></a> &middot;
  <a href="https://github.com/alvarorichard/Goanime"><strong>GoAnime</strong></a>
</p>

<p align="center">
  <a href="https://github.com/JRamonAlves/goanime-web/actions/workflows/docker.yml"><img src="https://github.com/JRamonAlves/goanime-web/actions/workflows/docker.yml/badge.svg" alt="CI"></a>
  <a href="https://hub.docker.com/r/jramonalves/goanime-web"><img src="https://img.shields.io/docker/pulls/jramonalves/goanime-web?logo=docker&logoColor=white&label=pulls" alt="Docker pulls"></a>
  <a href="https://hub.docker.com/r/jramonalves/goanime-web/tags"><img src="https://img.shields.io/docker/image-size/jramonalves/goanime-web/latest?logo=docker&logoColor=white&label=imagem" alt="Tamanho da imagem"></a>
  <a href="https://github.com/alvarorichard/Goanime"><img src="https://img.shields.io/badge/GoAnime-v2.0.5-eea444" alt="GoAnime v2.0.5"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licença-Apache%202.0-blue" alt="Licença Apache 2.0"></a>
</p>

<br/>

**GoAnime Web** é a interface web do [GoAnime](https://github.com/alvarorichard/Goanime). Você busca um título em todas as fontes do GoAnime, escolhe áudio e temporada e manda baixar. Os arquivos vão para a pasta que você escolher, já organizados por nome e temporada.

<p align="center">
  <img src="docs/demo.gif" alt="Buscando Frieren, abrindo o título, marcando episódios e acompanhando o download" width="860">
</p>

|        | Passo                | Como é                                                                                           |
| ------ | -------------------- | ------------------------------------------------------------------------------------------------ |
| **01** | **Busque**           | Um nome, todas as fontes de uma vez: anime em PT-BR e inglês, filmes e séries.                    |
| **02** | **Escolha**          | Dublado ou Legendado, temporada, episódios avulsos, um intervalo (`1-12, 15, 20-`) ou tudo.       |
| **03** | **Assista**          | O arquivo chega em `anime/`, `series/` ou `movie/`, com nome e temporada no padrão dos players.   |

<br/>

## ✨ Funcionalidades

<table>
<tr>
<td align="center" width="33%">
<h3>🔎 Busca em todas as fontes</h3>
Procura em todas as fontes do GoAnime de uma vez, ou só nas PT-BR, ou só em filmes e séries. Filtra por texto, tipo, idioma, ano e fonte, e ordena por nota ou ano.
</td>
<td align="center" width="33%">
<h3>⭐ Nota, ano e sinopse</h3>
Os animes ganham nota, ano, gêneros e sinopse do <a href="https://anilist.co">AniList</a>. Na biblioteca, filmes e séries ganham capa e sinopse do seu Jellyfin ou, sem ele, da Wikipédia. Dublado ou Legendado se escolhe no painel do título.
</td>
<td align="center" width="33%">
<h3>📦 Temporadas inteiras</h3>
Baixe episódios marcados, um intervalo como <code>1-12, 15, 20-</code> (ou clique e Shift+clique), a temporada inteira ou o filme.
</td>
</tr>
<tr>
<td align="center">
<h3>🗂️ Pastas organizadas</h3>
Grava <code>Nome/Season 01/Nome S01E01.mp4</code> e <code>Filme (Ano)/Filme (Ano).mp4</code>, o padrão que servidores de mídia reconhecem sem configurar nada.
</td>
<td align="center">
<h3>⏯️ Fila que aguenta reinício</h3>
Um download por vez, agrupado por título, com velocidade e tempo restante. Pausar, retomar, cancelar e tentar de novo. Se o container parar, o episódio em curso volta para a fila.
</td>
<td align="center">
<h3>🛡️ Nada pela metade</h3>
Baixa numa pasta temporária e só move para a biblioteca depois de passar no <code>ffprobe</code>. Recusa começar sem espaço livre.
</td>
</tr>
<tr>
<td align="center">
<h3>✅ Sabe o que já tem</h3>
Títulos que você já tem aparecem com <em>Na biblioteca</em> na busca, e os episódios no disco já vêm marcados. A aba Biblioteca mostra as capas, temporadas e tamanho, e apaga do disco um título inteiro ou só os episódios que você marcar.
</td>
<td align="center">
<h3>📱 Celular, tema claro e escuro</h3>
Abas embaixo no celular, tema claro ou escuro (ou o do sistema) e tudo usável pelo teclado. Dá para mandar baixar do sofá, pela LAN ou pelo Tailscale.
</td>
<td align="center">
<h3>🐳 Uma imagem só</h3>
Front, API, bridge do GoAnime e FFmpeg numa imagem Docker. Um <code>docker compose up</code> e pronto.
</td>
</tr>
</table>

<br/>

## 📸 Telas

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/search.jpg" alt="Aba Buscar com capas, nota, ano e filtros por tipo, idioma, ano e fonte"><p align="center"><sub><b>Buscar</b>: capas com nota e ano, filtros ao lado</sub></p></td>
<td width="50%" valign="top"><img src="docs/screenshots/title.jpg" alt="Painel do título com sinopse, destino, áudio e uma faixa de episódios marcada"><p align="center"><sub><b>Título</b>: sinopse, destino, áudio e faixa de episódios</sub></p></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/downloads.png" alt="Aba Downloads agrupada por título, com velocidade, tempo restante e botão de pausar"><p align="center"><sub><b>Downloads</b>: por título, com velocidade, tempo restante e pausa</sub></p></td>
<td width="50%" valign="top"><img src="docs/screenshots/library.png" alt="Aba Biblioteca com capas e o detalhe de um título aberto ao lado"><p align="center"><sub><b>Biblioteca</b>: capas, busca e episódios de cada título</sub></p></td>
</tr>
</table>

<p align="center">
  <img src="docs/screenshots/mobile-search.jpg" alt="Busca no celular" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-downloads.png" alt="Downloads no celular" width="260">
</p>

<br/>

## 🚀 Começo rápido

Precisa só de Docker. Crie uma pasta com este `docker-compose.yml` (é o mesmo do repo):

```yaml
services:
  goanime-web:
    image: jramonalves/goanime-web:latest
    platform: linux/amd64
    init: true
    ports: ["8282:8282"]
    volumes:
      - ./data:/data
      - ./media:/media
```

```bash
docker compose up -d                          # abra http://localhost:8282
docker compose pull && docker compose up -d   # atualizar
```

Os downloads vão para `./media` e a fila fica em `./data`. Para baixar direto na sua biblioteca de mídia, troque `./media` pelo caminho dela.

<details>
<summary><b>Sem compose</b> · <b>compilando a imagem</b> · <b>Mac com Apple Silicon</b></summary>

<br/>

```bash
docker run -d --init --platform linux/amd64 -p 8282:8282 \
  -v "$PWD/data:/data" -v "$PWD/media:/media" jramonalves/goanime-web:latest
```

Para usar uma imagem compilada do código local, rode `docker build -t goanime-web .` e use `goanime-web` no lugar de `jramonalves/goanime-web:latest`, sem o `--platform`.

A imagem publicada é só `linux/amd64`. Em Mac com Apple Silicon ela roda emulada, por isso o `platform: linux/amd64`. Em servidor amd64 essa linha não muda nada.

</details>

> [!TIP]
> O GoAnime Web é de usuário único e não tem login. Exponha a porta só na LAN ou numa VPN como o [Tailscale](https://tailscale.com), nunca direto na internet.

<br/>

## 🗂️ Onde os arquivos vão parar

| Tipo  | Caminho                                                                                        |
| ----- | ---------------------------------------------------------------------------------------------- |
| Anime | `/media/anime/<Nome>/Season <NN>/<Nome> S<NN>E<EE>.mp4`                                         |
| Série | `/media/series/<Nome>/Season <NN>/<Nome> S<NN>E<EE>.mp4`                                        |
| Filme | `/media/movie/<Nome> (<Ano>)/<Nome> (<Ano>).mp4` (sem ano: `/media/movie/<Nome>/<Nome>.mp4`)    |

O download vai primeiro para `/media/.goanime-tmp/` e só entra na biblioteca quando termina e passa no `ffprobe`, então nenhum programa que lê a pasta vê arquivo pela metade. É um áudio por pasta: para ter Dublado e Legendado da mesma obra, use nomes diferentes (ex.: `Frieren` e `Frieren (Legendado)`).

<br/>

## 🔧 Configuração

Por variáveis de ambiente. No compose, adicione um bloco `environment:`; em dev, use o `.env` (veja [Desenvolvimento](#-desenvolvimento)).

A aba **Configurações** muda, sem reiniciar o container, a integração com o Jellyfin, as pastas das bibliotecas, `MIN_FREE_GB`, `BRIDGE_TIMEOUT_S` e `DOWNLOAD_IDLE_S`. O que você salva ali fica em `DATA_DIR/settings.json` e vale por cima das variáveis, que continuam sendo o padrão de tudo o que nunca foi salvo. Para voltar ao que está no ambiente, apague o arquivo e reinicie.

No Jellyfin, a tela pede a URL e uma API key (Painel → Chaves de API), tem um botão **Testar conexão** (`GET /System/Info`) e deixa escolher o refresh depois do download: todas as bibliotecas (`POST /Library/Refresh`) ou só a do tipo baixado (`POST /Items/{id}/Refresh`), com uma biblioteca do Jellyfin para anime, uma para série e uma para filme. A API key salva nunca volta inteira para o navegador, e trocar a URL exige digitar a chave de novo.

Com a integração ligada, a aba **Biblioteca** também mostra capa, ano, nota, gêneros e sinopse do que o Jellyfin já catalogou (`GET /Items`), inclusive títulos que não foram baixados pelo goanime-web. A pasta no disco é comparada com a pasta do item no Jellyfin (ou com o nome e o ano). As capas passam pelo servidor, então o navegador não precisa alcançar o Jellyfin. Anime que o Jellyfin não tem cai no AniList; filme e série, no Wikidata e na Wikipédia (veja abaixo). A lista do Jellyfin é guardada por 10 minutos.

Sem o Jellyfin (ou para o que ele não catalogou), filmes e séries da biblioteca são procurados sem chave de API no [Wikidata](https://www.wikidata.org) pelo nome da pasta, e o ano entre parênteses precisa bater. Só vale item com id de filme ou de série no TMDB. Aparecem o ano, o resumo da Wikipédia em português (ou em inglês, se não houver artigo em português) e o pôster. Série sem pôster na Wikipédia usa o do [TVmaze](https://www.tvmaze.com). Não há nota. Título com nome que só existe na pasta (ex.: uma tradução própria) pode não ser achado. `METADATA=off` também desliga essas consultas.

> [!WARNING]
> A interface não tem login: quem abre o GoAnime Web pode mudar as configurações, inclusive para onde os downloads vão, e apagar o que está na biblioteca. Pedidos que mudam algo vindos de outro site aberto no mesmo navegador são recusados (`Sec-Fetch-Site`/`Origin`), mas isso não substitui o login. Deixe a porta só na rede local (ou na Tailscale), ou ponha na frente um proxy reverso com autenticação.

| Variável | Padrão | Para que serve |
|---|---|---|
| `PORT` | `8282` | porta HTTP |
| `DATA_DIR` | `/data` | `jobs.json` e `settings.json` (no container, `HOME=/data` guarda também o estado do GoAnime) |
| `LIB_ANIME` · `LIB_SERIES` · `LIB_MOVIE` | `/media/anime` · `/media/series` · `/media/movie` | destinos e aba Biblioteca |
| `TMP_DIR` | `/media/.goanime-tmp` | parciais; precisa estar no mesmo disco das bibliotecas |
| `MIN_FREE_GB` | `20` | espaço livre mínimo para começar um episódio |
| `JELLYFIN_URL` | `http://jellyfin:8096` | opcional: servidor Jellyfin que recebe um refresh quando um download termina com algo novo |
| `JELLYFIN_API_KEY` | vazio | sem ela o refresh é pulado e a integração começa desligada |
| `BRIDGE_TIMEOUT_S` | `90` | limite de `search`/`seasons`/`episodes` |
| `DOWNLOAD_IDLE_S` | `600` | download sem nenhum evento por esse tempo é morto e conta como falha |
| `METADATA` | `on` | `off` desliga a busca de nota, ano e sinopse no AniList (`graphql.anilist.co`) e, na biblioteca, no Wikidata, na Wikipédia e no TVmaze; sem ela, os cartões mostram só o que a fonte (ou o Jellyfin) dá |
| `GOANIME_BRIDGE` | `/usr/local/bin/goanime-bridge` | caminho do bridge |
| `PUBLIC_DIR` | `/app/public` | front compilado |

<br/>

## 🏗️ Arquitetura

```mermaid
flowchart LR
    B["🌐 Navegador"] -->|HTTP :8282| S

    subgraph C["Container goanime-web"]
        S["Node 24 · Hono<br/>API + front"]
        Q[("Fila<br/>/data/jobs.json")]
        G["goanime-bridge<br/>(Go · pkg/goanime)"]
        F["FFmpeg / ffprobe"]
        S <--> Q
        S -->|subprocesso<br/>JSON · NDJSON| G
        G --> F
    end

    G -->|HTTP| SRC["Fontes do GoAnime"]
    S -->|GraphQL| AL["AniList<br/>(nota, ano, sinopse)"]
    F -->|.mp4| M[("/media")]
```

| Pasta | O que tem |
|---|---|
| [`web/`](web) | Front em Vite + React 19 + Tailwind v4 + TanStack Query, com as abas Buscar, Downloads, Biblioteca e Configurações |
| [`server/`](server) | Backend em TypeScript (Hono): `goanime` (adaptador do bridge), `jobs` (fila), `library` (nomes, pastas, espaço livre), `jellyfin` (teste de conexão e refresh opcional), `settings` (configurações da interface sobre o ambiente), `meta` (nota, ano e sinopse do AniList, com cache e limite de pedidos) e `routes` (API). O build gera um arquivo só com esbuild |
| [`bridge/`](bridge) | CLI Go sem estado em cima de `pkg/goanime`. Responde em JSON e manda o progresso em NDJSON; o backend só fala com o GoAnime por ele |
| [`shared/`](shared) | Tipos da API usados pelo back e pelo front |
| [`Dockerfile`](Dockerfile) | Imagem de 3 estágios: bridge Go → build Node → runtime com FFmpeg |

<details>
<summary><b>API HTTP</b></summary>

<br/>

| Rota | O que faz |
|---|---|
| `GET /healthz` | `ok` se o bridge responde `--version`, senão 503 |
| `GET /api/search?q=…&scope=all\|ptbr\|movietv` | resultados com `id` (válido por 1 h) |
| `GET /api/titles/{id}/seasons` | `[{number, audios}]`; vazia = filme |
| `GET /api/titles/{id}/episodes?season=N&audio=Dublado` | `[{number, title, durationSec}]` |
| `POST /api/jobs` | `{titleId, mediaType, showName, season, sourceSeason?, audio, episodes: [...] \| "all", year?}` → `201 {jobId}` |
| `GET /api/jobs` | jobs com status e progresso |
| `POST /api/jobs/{id}/pause` · `POST /api/jobs/{id}/resume` | pausar (o episódio em curso volta para a fila) e retomar |
| `POST /api/jobs/{id}/cancel` · `POST /api/jobs/{id}/retry` · `DELETE /api/jobs/{id}` | cancelar, tentar de novo os que falharam, remover do histórico |
| `POST /api/meta` | `{ids: [...]}` → `{id: {year, rating, synopsis, genres, episodes, status, format} \| null}`; ids ainda sem resposta ficam de fora |
| `GET /api/library?type=anime\|series\|movie` | conteúdo das bibliotecas |
| `POST /api/library/meta` | `{keys: ["movie/<pasta>", ...]}` → `{key: {source, lang, year, rating, synopsis, genres, imageUrl} \| null}` (Jellyfin; AniList para anime; Wikipédia para filme e série); chaves ainda sem resposta ficam de fora |
| `GET /api/library/image/:id?tag=` | capa de um item do Jellyfin, repassada pelo servidor |
| `POST /api/library/delete` | `{type, name, episodes?: [{season, episode}]}` → `{deletedFiles, freedBytes, removedTitle, warning?}`; sem `episodes` apaga a pasta do título; `409` com download na fila para a mesma pasta |
| `GET /api/disk` | `{freeBytes, totalBytes, minFreeBytes}` |

Os erros vêm sempre em JSON: `{"error": "mensagem"}`.

</details>

<details>
<summary><b>Contrato do bridge</b></summary>

<br/>

```
goanime-bridge search    --query Q [--scope all|ptbr|movietv] [--source NOME]
goanime-bridge seasons   --ref REF
goanime-bridge episodes  --ref REF [--season N] [--audio Dublado|Legendado]
goanime-bridge download  --ref REF --episode N [--season N] [--audio A] --out ARQUIVO.part
goanime-bridge --version
```

O stdout só tem JSON (`download` emite NDJSON: `resolving`, `progress`, `done` ou `error`), e os logs vão para o stderr. Códigos de saída: `0` ok, `1` outro erro, `2` uso inválido, `3` não encontrado, `4` erro da fonte, `5` cancelado (`SIGTERM`, apaga o parcial).

</details>

<br/>

## 🧑‍💻 Desenvolvimento

Requisitos: Node 24. Para o bridge real: Go 1.27 e FFmpeg/ffprobe no `PATH`.

```bash
npm ci
npm run dev              # bridge falso: sem rede e sem Go, dados fixos e download de um MP4 de exemplo
npm run dev:real         # compila bridge/ em .bin/ e usa o GoAnime de verdade
npm run dev -- --reset   # apaga .dev/ (fila e bibliotecas locais) antes de subir
```

Abra http://localhost:5173: front com hot reload e proxy de `/api` para o backend em `:8282`, que reinicia sozinho a cada mudança em `server/`. Ctrl+C encerra os dois.

O script ([`scripts/dev.mjs`](scripts/dev.mjs)) grava tudo em `.dev/` e usa `MIN_FREE_GB=0`. Para mudar isso, copie o exemplo e descomente o que quiser:

```bash
cp .env.example .env
```

O `.env` fica fora do git e aceita as variáveis de [Configuração](#-configuração), mais `DEV_BRIDGE=fake|real`. Caminhos relativos são relativos à raiz do repo, e a prioridade é shell > `.env` > padrões de dev: `LIB_ANIME=~/Videos/anime npm run dev:real`.

### Testes

```bash
npm test          # vitest do servidor e do front
npm run lint      # ESLint + tsc --noEmit
npm run build     # front (Vite) + servidor (esbuild)
(cd bridge && go vet ./... && go test ./...)   # bridge, com servidor HTTP local e sem fonte real
```

Build de produção sem Docker: `npm run build` e depois `PUBLIC_DIR=web/dist node --env-file-if-exists=.env server/dist/index.js`, da raiz do repo.

### CI e imagem

O workflow [`docker.yml`](.github/workflows/docker.yml) roda lint, testes (Node e Go) e o build da imagem em todo pull request. A cada push na `main`, publica [`jramonalves/goanime-web`](https://hub.docker.com/r/jramonalves/goanime-web) no Docker Hub com as tags `latest` e `sha-<commit>`. Os secrets necessários estão no cabeçalho do workflow.

<details>
<summary><b>Atualizar o GoAnime</b></summary>

<br/>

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
   Confira pelo menos AnimeFire, AnimesFHD Dublado (`--season 1 --audio Dublado`), um filme do StartFlix e uma série do TopCine (que toca pelo painel da StartFlix).
4. Se a API pública mudou, ajuste `bridge/` sem mudar o contrato do bridge. Assim o backend não muda.

</details>

<br/>

## 🧩 Limitações conhecidas

- As versões dublada e legendada do **AnimesFHD** são lidas da API do próprio site ([`bridge/animesfhd.go`](bridge/animesfhd.go)), porque a listagem de versões do GoAnime é interna.
- **TopCine** e **Pobreflix** não têm episódios nem stream na API pública do GoAnime. O bridge faz o mesmo que o GoAnime: lê o id TMDB na página do título e toca pelo painel da StartFlix (filmes pelo id IMDb, achado no Wikidata). Título que o painel não tem não baixa ([`bridge/panel.go`](bridge/panel.go)).
- **PlutoTV** e **Pomfy** não aparecem na busca: a API pública não lista episódios nem resolve stream delas, e o player delas não é o painel da StartFlix.
- O **AnimesDigital** não aparece na busca: a biblioteca pública devolve a página do player do Blogger, e não o vídeo.
- O **Goyabu** fica desligado no GoAnime (responde HTTP 403). Só aparece se você ligar com `GOANIME_ENABLED_SOURCES`.
- Nota, ano e sinopse só existem para **anime**, e a sinopse vem em inglês. Título com nome só em português (ex.: *Frieren e a Jornada para o Além*) pode não ser achado no AniList. Filmes e séries do catálogo ficam sem esses dados na busca; na biblioteca, vêm do Jellyfin ou da Wikipédia.
- O AniList aceita uns 30 pedidos por minuto. Numa busca grande, as notas chegam aos poucos, começando pelos resultados filtrados.
- A imagem publicada é só `linux/amd64`.

<br/>

## 🙏 Créditos

<table>
<tr>
<td align="center" width="100%">
<a href="https://github.com/alvarorichard/Goanime"><b>GoAnime</b></a><br/>
<sub>Toda a busca e o download vêm do <code>pkg/goanime</code>. Este projeto é só uma interface web em cima dele.</sub>
</td>
</tr>
</table>

## ⚠️ Aviso

O GoAnime Web não hospeda nem distribui nenhum conteúdo. Ele só automatiza o que o GoAnime já faz a partir de fontes de terceiros. Você é responsável por usá-lo de acordo com as leis do seu país.

## 📄 Licença

Distribuído sob a [Apache License 2.0](LICENSE). O [GoAnime](https://github.com/alvarorichard/Goanime), usado pelo bridge, é distribuído sob a licença MIT.
