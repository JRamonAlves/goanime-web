package main

import (
	"context"
	"errors"
	"flag"
	"io"
	"regexp"
	"strconv"
	"strings"

	"github.com/PuerkitoBio/goquery"
	"github.com/alvarorichard/Goanime/v2/pkg/goanime"
	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

type searchResult struct {
	Ref      string `json:"ref"`
	Name     string `json:"name"`
	Source   string `json:"source"`
	ImageURL string `json:"imageUrl"`
	Kind     string `json:"kind"`     // anime | catalog
	Language string `json:"language"` // ptbr | en | unknown
}

type seasonOut struct {
	Number int      `json:"number"`
	Audios []string `json:"audios"`
}

type episodeOut struct {
	Number      string `json:"number"`
	Num         int    `json:"num"`
	Title       string `json:"title"`
	DurationSec int    `json:"durationSec"`
}

func newFlags(name string) *flag.FlagSet {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	return fs
}

func parse(fs *flag.FlagSet, args []string) error {
	if err := fs.Parse(args); err != nil {
		return fail(exitUsage, "%v", err)
	}
	if fs.NArg() > 0 {
		return fail(exitUsage, "unexpected argument %q", fs.Arg(0))
	}
	return nil
}

// sourceInfo is how the bridge offers one GoAnime source.
type sourceInfo struct {
	kind     string // anime | catalog (movies and series, with seasons and audios)
	language string // ptbr | en | unknown
	// readTitlePage is set for a catalogue the public library can search but
	// not list or stream: it reads the TMDB id from the title page, and the
	// bridge plays the title through the StartFlix panel, as GoAnime itself
	// does (panel.go).
	readTitlePage func(doc *goquery.Document, pageURL string) (panelTitle, bool)
	// excluded says why the source is left out of search ("" = offered).
	excluded string
}

var sourceInfos = map[types.Source]sourceInfo{
	types.SourceAnimeFire: {kind: "anime", language: "ptbr"},
	// Goyabu is off in GoAnime unless GOANIME_ENABLED_SOURCES names it, and
	// answers HTTP 403 (GoAnime v2.0.6 release notes): it only shows up when
	// enabled.
	types.SourceGoyabu:     {kind: "anime", language: "ptbr"},
	types.SourceHiAnime:    {kind: "anime", language: "en"},
	types.SourceStartFlix:  {kind: "catalog", language: "ptbr"},
	types.SourceTopCine:    {kind: "catalog", language: "ptbr", readTitlePage: topCineTitle},
	types.SourceAnimeDrive: {kind: "anime", language: "ptbr"},
	types.SourcePobreflix:  {kind: "catalog", language: "ptbr", readTitlePage: pobreflixTitle},
	types.SourceAnroll:     {kind: "anime", language: "ptbr"},
	types.SourceAnimesFHD:  {kind: "anime", language: "ptbr"},
	types.SourceMiruro:     {kind: "anime", language: "en"},
	types.SourceAnimesDigital: {kind: "anime", language: "ptbr",
		// Checked 2026-12-18 on v2.0.5: series still resolve to a Blogger
		// player page, and movies to an HLS host that did not answer.
		excluded: "only Blogger player pages, which the public library cannot resolve to a video (MIN-3)"},
	types.SourcePomfy: {kind: "catalog", language: "ptbr",
		excluded: "the public library has no episodes or streams for it, and its player is not the StartFlix panel"},
	types.SourcePlutoTV: {kind: "catalog", language: "unknown",
		excluded: "the public library has no episodes or streams for it; playback needs GoAnime's own ad-free playlist rebuild"},
}

// offered returns how the bridge offers src, or false when it leaves it out.
func offered(src types.Source) (sourceInfo, bool) {
	info, ok := sourceInfos[src]
	if !ok || info.excluded != "" || (info.readTitlePage == nil && !src.SupportsEpisodes()) {
		return sourceInfo{}, false
	}
	return info, true
}

func inScope(info sourceInfo, scope string) bool {
	switch scope {
	case "ptbr":
		return info.language == "ptbr"
	case "movietv":
		return info.kind == "catalog"
	default:
		return true
	}
}

// searchResults keeps the hits of the sources the bridge can download from,
// within scope.
func searchResults(res []*types.Anime, scope string) []searchResult {
	out := make([]searchResult, 0, len(res))
	for _, a := range res {
		if a == nil || a.URL == "" {
			continue
		}
		s, err := types.ParseSource(a.Source)
		if err != nil {
			continue
		}
		info, ok := offered(s)
		if !ok || !inScope(info, scope) {
			continue
		}
		out = append(out, searchResult{
			Ref: encodeRef(a), Name: a.Name, Source: s.String(),
			ImageURL: a.ImageURL, Kind: info.kind, Language: info.language,
		})
	}
	return out
}

func cmdSearch(args []string) error {
	fs := newFlags("search")
	query := fs.String("query", "", "search term")
	scope := fs.String("scope", "all", "all|ptbr|movietv")
	sourceName := fs.String("source", "", "single source")
	if err := parse(fs, args); err != nil {
		return err
	}
	if strings.TrimSpace(*query) == "" {
		return fail(exitUsage, "--query is required")
	}
	switch *scope {
	case "all", "ptbr", "movietv":
	default:
		return fail(exitUsage, "invalid --scope %q", *scope)
	}
	var src *types.Source
	if *sourceName != "" {
		s, err := types.ParseSource(*sourceName)
		if err != nil {
			return fail(exitUsage, "%v", err)
		}
		src = &s
	}

	res, err := goanime.NewClient().SearchAnime(*query, src)
	if err != nil && len(res) == 0 {
		if isNotFound(err) {
			writeJSON([]searchResult{})
			return nil
		}
		return fail(exitSource, "search failed: %v", err)
	}
	writeJSON(searchResults(res, *scope))
	return nil
}

func isNotFound(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, goanime.ErrSeasonNotFound) {
		return true
	}
	m := strings.ToLower(err.Error())
	return strings.Contains(m, "no anime found") || strings.Contains(m, "not found") || strings.Contains(m, "no results")
}

func classify(err error, what string) error {
	switch {
	case errors.Is(err, goanime.ErrSeasonNotFound), errors.Is(err, goanime.ErrAudioUnavailable):
		return fail(exitNotFound, "%s: %v", what, err)
	case errors.Is(err, goanime.ErrSeasonRequired), errors.Is(err, goanime.ErrNotCatalog), errors.Is(err, goanime.ErrEpisodesUnsupported):
		return fail(exitUsage, "%s: %v", what, err)
	default:
		return fail(exitSource, "%s: %v", what, err)
	}
}

func cmdSeasons(args []string) error {
	fs := newFlags("seasons")
	ref := fs.String("ref", "", "title ref")
	if err := parse(fs, args); err != nil {
		return err
	}
	a, err := decodeRef(*ref)
	if err != nil {
		return err
	}
	a, done, err := playable(context.Background(), a)
	if err != nil {
		return err
	}
	defer done()
	src, err := types.ParseSource(a.Source)
	if err != nil {
		return fail(exitUsage, "%v", err)
	}
	if src == types.SourceAnimesFHD {
		vs, err := fhdVersions(a)
		if err != nil {
			return err
		}
		if len(vs) > 0 {
			writeJSON(fhdSeasons(vs))
			return nil
		}
	}
	if !src.IsCatalog() {
		writeJSON([]seasonOut{{Number: 1, Audios: animeAudios(a)}})
		return nil
	}
	seasons, err := goanime.NewClient().GetSeasons(a)
	if err != nil {
		return classify(err, "seasons")
	}
	res := make([]seasonOut, 0, len(seasons))
	for _, s := range seasons {
		au := s.Audios
		if au == nil {
			au = []string{}
		}
		res = append(res, seasonOut{Number: s.Number, Audios: au})
	}
	writeJSON(res)
	return nil
}

// listEpisodes returns the episodes for an anime, a catalogue season or a movie.
// a must be playable (see playable).
func listEpisodes(a *types.Anime, season int, audio string) ([]*types.Episode, error) {
	src, err := types.ParseSource(a.Source)
	if err != nil {
		return nil, fail(exitUsage, "%v", err)
	}
	c := goanime.NewClient()
	if src == types.SourceAnimesFHD {
		parts, err := fhdPick(a, season, audio)
		if err != nil {
			return nil, err
		}
		var eps []*types.Episode
		for _, p := range parts {
			pe, err := c.GetAnimeEpisodes(p.URL, src)
			if err != nil {
				return nil, classify(err, "episodes")
			}
			eps = append(eps, pe...)
		}
		return eps, nil
	}
	if !src.IsCatalog() {
		a = withAnimeAudio(a, audio)
	}
	var eps []*types.Episode
	if src.IsCatalog() && season > 0 {
		eps, err = c.GetSeasonEpisodes(a, season, audio)
	} else {
		eps, err = c.GetAnimeEpisodes(a.URL, src)
	}
	if err != nil {
		return nil, classify(err, "episodes")
	}
	return eps, nil
}

var numRe = regexp.MustCompile(`\d+(?:[.,]\d+)?`)

// episodeNumber normalizes labels such as "Episódio 01" to "1".
func episodeNumber(e *types.Episode) string {
	n := strings.TrimSpace(e.Number)
	if m := numRe.FindString(n); m != "" {
		if f, err := strconv.ParseFloat(strings.ReplaceAll(m, ",", "."), 64); err == nil {
			return strconv.FormatFloat(f, 'f', -1, 64)
		}
	}
	if e.Num > 0 {
		return strconv.Itoa(e.Num)
	}
	return n
}

func episodeTitle(e *types.Episode) string {
	if e.Title == nil {
		return ""
	}
	for _, t := range []string{e.Title.English, e.Title.Romaji, e.Title.Japanese} {
		if t != "" {
			return t
		}
	}
	return ""
}

func cmdEpisodes(args []string) error {
	fs := newFlags("episodes")
	ref := fs.String("ref", "", "title ref")
	season := fs.Int("season", 0, "season (catalogue series)")
	audio := fs.String("audio", "", "Dublado|Legendado")
	if err := parse(fs, args); err != nil {
		return err
	}
	a, err := decodeRef(*ref)
	if err != nil {
		return err
	}
	a, done, err := playable(context.Background(), a)
	if err != nil {
		return err
	}
	defer done()
	eps, err := listEpisodes(a, *season, *audio)
	if err != nil {
		return err
	}
	res := make([]episodeOut, 0, len(eps))
	for _, e := range eps {
		if e == nil {
			continue
		}
		number := episodeNumber(e)
		num := e.Num
		if num == 0 {
			if f, perr := strconv.ParseFloat(number, 64); perr == nil {
				num = int(f)
			}
		}
		res = append(res, episodeOut{Number: number, Num: num, Title: episodeTitle(e), DurationSec: e.Duration})
	}
	writeJSON(res)
	return nil
}
