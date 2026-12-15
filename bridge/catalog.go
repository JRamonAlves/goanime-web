package main

import (
	"errors"
	"flag"
	"io"
	"regexp"
	"strconv"
	"strings"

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

func languageOf(src types.Source) string {
	switch src {
	case types.SourceHiAnime, types.SourceMiruro:
		return "en"
	case types.SourcePlutoTV:
		return "unknown"
	default:
		return "ptbr"
	}
}

func inScope(src types.Source, scope string) bool {
	switch scope {
	case "ptbr":
		return languageOf(src) == "ptbr"
	case "movietv":
		return src.IsCatalog()
	default:
		return true
	}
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
	outList := make([]searchResult, 0, len(res))
	for _, a := range res {
		if a == nil || a.URL == "" {
			continue
		}
		s, perr := types.ParseSource(a.Source)
		// AnimesDigital only yields Blogger player pages, which the public
		// library cannot resolve to a video (V1, MIN-3): no download in v1.
		if perr != nil || !s.SupportsEpisodes() || !inScope(s, *scope) || s == types.SourceAnimesDigital {
			continue
		}
		kind := "anime"
		if s.IsCatalog() {
			kind = "catalog"
		}
		outList = append(outList, searchResult{
			Ref: encodeRef(a), Name: a.Name, Source: s.String(),
			ImageURL: a.ImageURL, Kind: kind, Language: languageOf(s),
		})
	}
	writeJSON(outList)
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
