package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

func TestPanelTitleOf(t *testing.T) {
	cases := []struct {
		name string
		src  types.Source
		url  string
		page string
		want panelTitle
	}{
		{"TopCine series: episode players name the TMDB id", types.SourceTopCine,
			"https://topcine.example/serie/game-of-thrones",
			`<select><option data-player="https://azullog.top/serie/1399/1/1" data-titulo="Episódio 1">1</option>
			 <option data-player="https://azullog.top/serie/1399/1/2">2</option></select>`,
			panelTitle{series: true, tmdb: 1399}},
		{"TopCine movie: the player iframe names the TMDB id", types.SourceTopCine,
			"https://topcine.example/filme/matrix",
			`<iframe src="https://www.youtube.com/embed/x"></iframe><iframe src="https://azullog.top/filme/603"></iframe>`,
			panelTitle{series: false, tmdb: 603}},
		{"TopCine: a rejected series player does not make the movie a series", types.SourceTopCine,
			"https://topcine.example/filme/matrix",
			`<iframe src="https://azullog.top/serie/0/1/1"></iframe><iframe src="https://azullog.top/filme/603"></iframe>`,
			panelTitle{series: false, tmdb: 603}},
		{"Pobreflix embedded movie JSON wins over the #view shell", types.SourcePobreflix,
			"https://pobreflix.example/filme/verity-dublado.html",
			`<div id="view" data-video-id="1" data-tmdb-id="999"></div>
			 <script id="initialMovieData" type="application/json">{"type":"movie","item":{"id":1146972,"tmdb_id":1146972,"name":"Verity"}}</script>`,
			panelTitle{series: false, tmdb: 1146972}},
		{"Pobreflix embedded series JSON (id only)", types.SourcePobreflix,
			"https://pobreflix.example/serie/dexter.html",
			`<script id="initialSeriesData">{"type":"series","item":{"id":1405}}</script>`,
			panelTitle{series: true, tmdb: 1405}},
		{"Pobreflix current layout: the slug ends in the TMDB id", types.SourcePobreflix,
			"https://pobreflix.example/series/online/dexter-dublado-1405",
			`<section class="seasons"></section>`,
			panelTitle{series: true, tmdb: 1405}},
		{"Pobreflix current layout movie", types.SourcePobreflix,
			"https://pobreflix.example/filmes/online/verity-legendado-1146972/",
			`<div class="player" data-src="https://redeflixapi.click/filme/1146972"></div>`,
			panelTitle{series: false, tmdb: 1146972}},
		{"Pobreflix current layout episode: the player names the series", types.SourcePobreflix,
			"https://pobreflix.example/episodios/online/dexter-1x2-dublado-1405",
			`<div class="player" data-src="https://redeflixapi.click/serie/1405/1/2"></div>`,
			panelTitle{series: true, tmdb: 1405}},
		{"Pobreflix old theme: the slug ends in the site's own id, the mount has the TMDB id", types.SourcePobreflix,
			"https://pobreflix.example/filmes/online/o-apanhador-84752/",
			`<div id="view" data-video-id="84752" data-tmdb-id="793002"></div>`,
			panelTitle{series: false, tmdb: 793002}},
		{"Pobreflix old theme: the episodes block carries the id", types.SourcePobreflix,
			"https://pobreflix.example/serie/dexter-dublado.html",
			`<div class="vbEpisodes" data-video-id="84752" data-tmdb-id="1405"></div>`,
			panelTitle{series: true, tmdb: 1405}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := panelTitleOf(c.src, c.url, []byte(c.page))
			if err != nil {
				t.Fatal(err)
			}
			if got != c.want {
				t.Fatalf("got %+v, want %+v", got, c.want)
			}
		})
	}
}

func TestPanelTitleOfWithoutID(t *testing.T) {
	for _, src := range []types.Source{types.SourceTopCine, types.SourcePobreflix} {
		_, err := panelTitleOf(src, "https://example.test/filme/x.html", []byte(`<html><iframe src="/filme/603"></iframe></html>`))
		if exitCode(err) != exitNotFound {
			t.Fatalf("%s: want a not-found error, got %v", src, err)
		}
	}
}

func exitCode(err error) int {
	if ee, ok := err.(*exitError); ok {
		return ee.code
	}
	return -1
}

// panelSeries is a StartFlix series panel in the shape the library parses:
// season tabs, then one card per audio listing (season, episode) rows.
const panelSeries = `<html><body>
<ul class="header-navigation">
  <li data-season-id="s1" data-season-number="1">Temporada 1</li>
  <li data-season-id="s2" data-season-number="2">Temporada 2</li>
</ul>
<div class="cards">
  <div class="card"><h5 class="card-title">Dublado</h5><ul>
    <li data-season-id="s1" data-episode-id="d11"><a>1 - O Inverno Está Chegando</a></li>
  </ul></div>
  <div class="card"><h5 class="card-title">Legendado</h5><ul>
    <li data-season-id="s1" data-episode-id="l11"><a>1 - O Inverno Está Chegando</a></li>
    <li data-season-id="s2" data-episode-id="l21"><a>1 - O Norte Não Esquece</a></li>
    <li data-season-id="s2" data-episode-id="l22"><a>2 - A Terra da Noite</a></li>
  </ul></div>
</div></body></html>`

// fakeSites serves title pages, the panel and Wikidata, and points the bridge
// and the library at them.
func fakeSites(t *testing.T, pages map[string]string, imdbByTMDB map[string]string) string {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if body, ok := pages[r.URL.Path]; ok {
			_, _ = io.WriteString(w, body)
			return
		}
		http.NotFound(w, r)
	})
	mux.HandleFunc("/sparql", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("query")
		var bindings []string
		for tmdb, imdbs := range imdbByTMDB {
			if !strings.Contains(q, `wdt:P4947 "`+tmdb+`"`) {
				continue
			}
			for _, imdb := range strings.Split(imdbs, ",") { // one row per linked item
				row := `{"imdb":{"type":"literal","value":"` + imdb + `"}}`
				if strings.Contains(q, "SELECT DISTINCT") && slices.Contains(bindings, row) {
					continue
				}
				bindings = append(bindings, row)
			}
		}
		if m := regexp.MustCompile(`LIMIT (\d+)`).FindStringSubmatch(q); m != nil {
			if n, _ := strconv.Atoi(m[1]); n < len(bindings) {
				bindings = bindings[:n]
			}
		}
		w.Header().Set("Content-Type", "application/sparql-results+json")
		_, _ = io.WriteString(w, `{"results":{"bindings":[`+strings.Join(bindings, ",")+`]}}`)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	t.Setenv("GOANIME_STARTFLIX_PANEL_URL", srv.URL)
	prev := wikidataURL
	wikidataURL = srv.URL + "/sparql"
	t.Cleanup(func() { wikidataURL = prev })
	return srv.URL
}

func runJSON(t *testing.T, cmd func([]string) error, args ...string) string {
	t.Helper()
	buf := captureEvents(t)
	if err := cmd(args); err != nil {
		t.Fatalf("%v: %v", args, err)
	}
	return strings.TrimSpace(buf.String())
}

func TestTopCineSeriesPlaysThroughThePanel(t *testing.T) {
	site := fakeSites(t, map[string]string{
		"/serie/game-of-thrones": `<select>
			<option data-player="https://azullog.top/serie/1399/1/1">Episódio 1</option></select>`,
		"/embed/1399": panelSeries,
	}, nil)
	ref := encodeRef(&types.Anime{Name: "Game of Thrones", URL: site + "/serie/game-of-thrones", Source: "TopCine"})

	if got, want := runJSON(t, cmdSeasons, "--ref", ref),
		`[{"number":1,"audios":["Dublado","Legendado"]},{"number":2,"audios":["Legendado"]}]`; got != want {
		t.Fatalf("seasons:\n got %s\nwant %s", got, want)
	}
	if got, want := runJSON(t, cmdEpisodes, "--ref", ref, "--season", "2", "--audio", "Legendado"),
		`[{"number":"1","num":1,"title":"O Norte Não Esquece","durationSec":0},`+
			`{"number":"2","num":2,"title":"A Terra da Noite","durationSec":0}]`; got != want {
		t.Fatalf("episodes:\n got %s\nwant %s", got, want)
	}
}

func TestPobreflixMoviePlaysThroughThePanelByIMDbID(t *testing.T) {
	site := fakeSites(t, map[string]string{
		"/filmes/online/verity-dublado-1146972": `<div class="player" data-src="https://redeflixapi.click/filme/1146972"></div>`,
	}, map[string]string{"1146972": "tt27714581,tt27714581"}) // two items, one IMDb id
	ref := encodeRef(&types.Anime{Name: "Verity", URL: site + "/filmes/online/verity-dublado-1146972", Source: "Pobreflix"})

	if got := runJSON(t, cmdSeasons, "--ref", ref); got != `[]` {
		t.Fatalf("a movie has no seasons, got %s", got)
	}
	if got, want := runJSON(t, cmdEpisodes, "--ref", ref), `[{"number":"1","num":1,"title":"","durationSec":0}]`; got != want {
		t.Fatalf("episodes:\n got %s\nwant %s", got, want)
	}
	a, err := decodeRef(ref)
	if err != nil {
		t.Fatal(err)
	}
	p, done, err := playable(context.Background(), a)
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	eps, err := listEpisodes(p, 0, "")
	if err != nil || len(eps) != 1 || !strings.HasSuffix(eps[0].URL, "/filme/tt27714581") {
		t.Fatalf("the movie should be the IMDb panel, got %+v, %v", eps, err)
	}
}

func TestPanelMovieWithoutIMDbID(t *testing.T) {
	site := fakeSites(t, map[string]string{
		"/filme/obscuro": `<iframe src="https://azullog.top/filme/424242"></iframe>`,
	}, nil)
	ref := encodeRef(&types.Anime{Name: "Obscuro", URL: site + "/filme/obscuro", Source: "TopCine"})
	captureEvents(t)
	if err := cmdSeasons([]string{"--ref", ref}); exitCode(err) != exitNotFound {
		t.Fatalf("want not found, got %v", err)
	}
}

func TestPanelMovieWithDistinctIMDbIDs(t *testing.T) {
	site := fakeSites(t, map[string]string{
		"/filme/ambiguo": `<iframe src="https://azullog.top/filme/4153"></iframe>`,
	}, map[string]string{"4153": "tt0055548,tt0055548,tt0055548,tt0055548,tt0055548,tt0055549"})
	ref := encodeRef(&types.Anime{Name: "Ambíguo", URL: site + "/filme/ambiguo", Source: "TopCine"})
	captureEvents(t)
	if err := cmdSeasons([]string{"--ref", ref}); exitCode(err) != exitNotFound {
		t.Fatalf("two IMDb ids should not pick one, got %v", err)
	}
}

func TestDownloadCanceledWhileResolvingThePanel(t *testing.T) {
	site := fakeSites(t, map[string]string{
		"/filme/matrix": `<iframe src="https://azullog.top/filme/603"></iframe>`,
	}, map[string]string{"603": "tt0133093"})
	captureEvents(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	a := &types.Anime{Name: "Matrix", URL: site + "/filme/matrix", Source: "TopCine"}
	err := download(ctx, a, "1", 0, "", t.TempDir()+"/out.mp4")
	if code, ev := reportDownloadError(ctx, err); code != exitCanceled || ev.Message != "canceled" {
		t.Fatalf("got exit %d event %+v (%v)", code, ev, err)
	}
}
