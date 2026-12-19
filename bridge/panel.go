package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/PuerkitoBio/goquery"
	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

// TopCine and Pobreflix are catalogues the public library can search but not
// list or stream (ErrEpisodesUnsupported). GoAnime itself plays them through
// the StartFlix video panel, which is keyed by TMDB id (series) or IMDb id
// (movies), and every title page of both sites names the TMDB id. The bridge
// does the same: it reads the id from the page, and hands the public library
// a StartFlix title whose page embeds that panel, so seasons, audios, episodes
// and streams all come from the library's StartFlix path.

// panelTitle is what a title page says about where the panel keeps it.
type panelTitle struct {
	series bool
	tmdb   int
}

var (
	// Player paths of TopCine and of Pobreflix's RedeFlix player:
	// /filme/<tmdb>, /serie/<tmdb>/<season>/<episode>, on any host.
	moviePlayerRe  = regexp.MustCompile(`^/filme/(\d+)/?$`)
	seriesPlayerRe = regexp.MustCompile(`^/serie/(\d+)/\d+/\d+/?$`)
	// Pobreflix's current pages end their slug in the TMDB id; the old theme
	// ended the same paths in its own record id, so the slug is read last.
	pobreflixPathRe = regexp.MustCompile(`/(filmes|series|episodios)/online/[^/]*-(\d+)/?$`)
)

// panelTitleOf reads the TMDB id and the kind of a title from its page, with
// the reader its source registers in sourceInfos.
func panelTitleOf(src types.Source, pageURL string, page []byte) (panelTitle, error) {
	read := sourceInfos[src].readTitlePage
	if read == nil {
		return panelTitle{}, fail(exitUsage, "%s does not play through the panel", src)
	}
	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(page))
	if err != nil {
		return panelTitle{}, fail(exitSource, "%s: unreadable title page: %v", src, err)
	}
	t, ok := read(doc, pageURL)
	if !ok {
		return panelTitle{}, fail(exitNotFound, "%s: the title page names no TMDB id to play it by", src)
	}
	return t, nil
}

func playerPath(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return ""
	}
	return u.Path
}

func atoiPositive(s string) (int, bool) {
	n, err := strconv.Atoi(strings.TrimSpace(s))
	return n, err == nil && n > 0
}

// playerTitle reads the first player URL in attr of the elements sel matches.
func playerTitle(doc *goquery.Document, sel, attr string) (panelTitle, bool) {
	var (
		t     panelTitle
		found bool
	)
	doc.Find(sel).EachWithBreak(func(_ int, s *goquery.Selection) bool {
		path := playerPath(s.AttrOr(attr, ""))
		for _, p := range []struct {
			re     *regexp.Regexp
			series bool
		}{{seriesPlayerRe, true}, {moviePlayerRe, false}} {
			if m := p.re.FindStringSubmatch(path); m != nil {
				if id, ok := atoiPositive(m[1]); ok {
					t, found = panelTitle{series: p.series, tmdb: id}, true
				}
				break
			}
		}
		return !found
	})
	return t, found
}

// topCineTitle: a series lists one player per episode in its selects, a movie
// iframes a single player.
func topCineTitle(doc *goquery.Document, _ string) (panelTitle, bool) {
	if t, ok := playerTitle(doc, "option[data-player]", "data-player"); ok {
		return t, true
	}
	return playerTitle(doc, "iframe[src]", "src")
}

// pobreflixTitle follows the site's layouts: the record embedded as JSON, the
// player box of the current pages, the old theme's #view mount, and last the
// current slug, which ends in the TMDB id (a series page has no player).
func pobreflixTitle(doc *goquery.Document, pageURL string) (panelTitle, bool) {
	for _, block := range []struct {
		scriptID string
		series   bool
	}{{"initialMovieData", false}, {"initialSeriesData", true}, {"initialEpisodeData", true}} {
		raw := strings.TrimSpace(doc.Find("script#" + block.scriptID).First().Text())
		if raw == "" {
			continue
		}
		type record struct {
			ID     int `json:"id"`
			TMDBID int `json:"tmdb_id"`
		}
		var data struct {
			Item   record `json:"item"`
			Series record `json:"series"` // episode pages
		}
		if json.Unmarshal([]byte(raw), &data) != nil {
			continue
		}
		rec := data.Item
		if block.scriptID == "initialEpisodeData" {
			rec = data.Series
		}
		id := rec.TMDBID
		if id <= 0 {
			id = rec.ID
		}
		if id > 0 {
			return panelTitle{series: block.series, tmdb: id}, true
		}
	}
	if t, ok := playerTitle(doc, "div.player[data-src]", "data-src"); ok {
		return t, true
	}
	path := ""
	if u, err := url.Parse(pageURL); err == nil {
		path = u.Path
	}
	mount := doc.Find("div#view[data-tmdb-id], .vbEpisodes[data-tmdb-id]").First()
	if id, ok := atoiPositive(mount.AttrOr("data-tmdb-id", "")); ok {
		series := false
		for _, p := range []string{"/serie/", "/series/", "/assistir/", "/episodios/"} {
			series = series || strings.Contains(path, p)
		}
		return panelTitle{series: series, tmdb: id}, true
	}
	if m := pobreflixPathRe.FindStringSubmatch(path); m != nil {
		if id, ok := atoiPositive(m[2]); ok {
			return panelTitle{series: m[1] != "filmes", tmdb: id}, true
		}
	}
	return panelTitle{}, false
}

// defaultPanelBase is the StartFlix video panel; GOANIME_STARTFLIX_PANEL_URL
// repoints it, for the library and the bridge alike.
const defaultPanelBase = "https://www.painel-aso.sbs"

func panelBase() string {
	if b := strings.TrimRight(strings.TrimSpace(os.Getenv("GOANIME_STARTFLIX_PANEL_URL")), "/"); b != "" {
		return b
	}
	return defaultPanelBase
}

// wikidataURL answers SPARQL without an API key. Wikidata links a movie's
// TMDB id (P4947) to its IMDb id (P345), which the panel keys movies by.
var wikidataURL = "https://query.wikidata.org/sparql"

// wikidataUA names the client, as Wikimedia's User-Agent policy asks of scripts.
var wikidataUA = "goanime-web-bridge/" + Version + " (https://github.com/JRamonAlves/goanime-web)"

var imdbIDRe = regexp.MustCompile(`^tt\d{7,10}$`)

const maxPageBytes = 5 << 20

func fetch(ctx context.Context, rawURL, accept, userAgent string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, fail(exitUsage, "invalid url %q: %v", rawURL, err)
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", accept)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fail(exitSource, "GET %s: %v", rawURL, err)
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return nil, fail(exitNotFound, "GET %s: HTTP %d", rawURL, resp.StatusCode)
	case resp.StatusCode/100 != 2:
		return nil, fail(exitSource, "GET %s: HTTP %d", rawURL, resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxPageBytes))
	if err != nil {
		return nil, fail(exitSource, "GET %s: %v", rawURL, err)
	}
	return b, nil
}

// imdbForMovie finds the IMDb id of a movie known by its TMDB id.
func imdbForMovie(ctx context.Context, tmdb int) (string, error) {
	// DISTINCT and the filter come before LIMIT, so two rows are enough to
	// tell one IMDb id from several.
	q := fmt.Sprintf(`SELECT DISTINCT ?imdb WHERE { ?item wdt:P4947 "%d" ; wdt:P345 ?imdb . FILTER(REGEX(STR(?imdb), "^tt[0-9]{7,10}$")) } LIMIT 2`, tmdb)
	b, err := fetch(ctx, wikidataURL+"?format=json&query="+url.QueryEscape(q), "application/sparql-results+json", wikidataUA)
	if err != nil {
		return "", err
	}
	var r struct {
		Results struct {
			Bindings []struct {
				IMDb struct {
					Value string `json:"value"`
				} `json:"imdb"`
			} `json:"bindings"`
		} `json:"results"`
	}
	if err := json.Unmarshal(b, &r); err != nil {
		return "", fail(exitSource, "wikidata: %v", err)
	}
	// Rows come in no set order, and two items can carry the same TMDB id:
	// only a single distinct IMDb id names the movie for sure.
	var found []string
	for _, row := range r.Results.Bindings {
		if id := strings.TrimSpace(row.IMDb.Value); imdbIDRe.MatchString(id) && !slices.Contains(found, id) {
			found = append(found, id)
		}
	}
	switch len(found) {
	case 1:
		return found[0], nil
	case 0:
		return "", fail(exitNotFound, "movie (TMDB %d) has no IMDb id on Wikidata, which the video panel needs", tmdb)
	default:
		return "", fail(exitNotFound, "movie (TMDB %d) has more than one IMDb id on Wikidata (%s), so the video panel cannot pick one", tmdb, strings.Join(found, ", "))
	}
}

// playable returns a title the public library can list and stream. A TopCine
// or Pobreflix title becomes a StartFlix one whose title page, served from
// loopback for as long as the command runs, embeds the panel; done stops it.
// Any other title is returned as is. ctx bounds the lookups, not the page.
func playable(ctx context.Context, a *types.Anime) (_ *types.Anime, done func(), _ error) {
	src, err := types.ParseSource(a.Source)
	if err != nil {
		return nil, nil, fail(exitUsage, "%v", err)
	}
	if sourceInfos[src].readTitlePage == nil {
		return a, func() {}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	page, err := fetch(ctx, a.URL, "text/html", browserUA)
	if err != nil {
		return nil, nil, err
	}
	t, err := panelTitleOf(src, a.URL, page)
	if err != nil {
		return nil, nil, err
	}
	panel := panelBase() + "/embed/" + strconv.Itoa(t.tmdb)
	if !t.series {
		imdb, err := imdbForMovie(ctx, t.tmdb)
		if err != nil {
			return nil, nil, err
		}
		panel = panelBase() + "/filme/" + imdb
	}
	pageURL, done, err := servePanelPage(panel)
	if err != nil {
		return nil, nil, err
	}
	cp := *a
	cp.Source = types.SourceStartFlix.String()
	cp.URL = pageURL
	return &cp, done, nil
}

// servePanelPage serves, on loopback, a title page that embeds panelURL the
// way StartFlix's own pages do.
func servePanelPage(panelURL string) (string, func(), error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", nil, fail(exitOther, "panel page: %v", err)
	}
	body := `<!doctype html><title>panel</title><iframe src="` + html.EscapeString(panelURL) + `"></iframe>`
	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = io.WriteString(w, body)
		}),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() { _ = srv.Serve(ln) }()
	return "http://" + ln.Addr().String() + "/title", func() { _ = srv.Close() }, nil
}
