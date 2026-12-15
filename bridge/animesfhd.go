package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

// AnimesFHD registers each season × audio as its own series. The public
// library only returns the series the search hit (often the subtitled one) and
// keeps the version list internal, so the bridge reads it from the site's API
// (decision A1, MIN-3) and swaps the ref's URL for the chosen version.

const fhdBase = "https://animesfhd.net"

type fhdVersion struct {
	ID     int64  `json:"series_id"`
	Season int    `json:"season"`
	Part   int    `json:"part"`
	Audio  string `json:"audio"`
}

func isFHD(a *types.Anime) bool {
	s, err := types.ParseSource(a.Source)
	return err == nil && s == types.SourceAnimesFHD
}

func fhdSeriesID(raw string) (int64, error) {
	u, err := url.Parse(raw)
	if err != nil || !strings.HasPrefix(u.Path, "/serie/") {
		return 0, fail(exitUsage, "invalid AnimesFHD url %q", raw)
	}
	id, err := strconv.ParseInt(strings.Trim(strings.TrimPrefix(u.Path, "/serie/"), "/"), 10, 64)
	if err != nil || id <= 0 {
		return 0, fail(exitUsage, "invalid AnimesFHD url %q", raw)
	}
	return id, nil
}

func fhdAudio(s string) string {
	switch strings.ToLower(s) {
	case "dublado":
		return audioDub
	case "legendado":
		return audioSub
	}
	return ""
}

// fhdVersions lists the versions of a title, sorted by season and part.
func fhdVersions(a *types.Anime) ([]fhdVersion, error) {
	id, err := fhdSeriesID(a.URL)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/api/series/%d?page=1&per_page=1", fhdBase, id), nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
	req.Header.Set("Referer", fhdBase+"/")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fail(exitSource, "AnimesFHD versions: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, fail(exitNotFound, "AnimesFHD series %d not found", id)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fail(exitSource, "AnimesFHD versions: HTTP %d", resp.StatusCode)
	}
	var body struct {
		Versions []fhdVersion `json:"versions"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, fail(exitSource, "AnimesFHD versions: %v", err)
	}
	vs := make([]fhdVersion, 0, len(body.Versions))
	for _, v := range body.Versions {
		if v.ID > 0 && fhdAudio(v.Audio) != "" {
			if v.Season <= 0 {
				v.Season = 1
			}
			vs = append(vs, v)
		}
	}
	sort.SliceStable(vs, func(i, j int) bool {
		if vs[i].Season != vs[j].Season {
			return vs[i].Season < vs[j].Season
		}
		return vs[i].Part < vs[j].Part
	})
	return vs, nil
}

// fhdSeasons groups the versions into seasons with their audios.
func fhdSeasons(vs []fhdVersion) []seasonOut {
	res := []seasonOut{}
	for _, v := range vs {
		au := fhdAudio(v.Audio)
		if n := len(res); n == 0 || res[n-1].Number != v.Season {
			res = append(res, seasonOut{Number: v.Season, Audios: []string{}})
		}
		s := &res[len(res)-1]
		if !contains(s.Audios, au) {
			s.Audios = append(s.Audios, au)
		}
	}
	for i := range res {
		sort.Strings(res[i].Audios) // Dublado before Legendado
	}
	return res
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// fhdPick returns one copy of a per part of the chosen season and audio.
// Without versions (old titles) the ref is used as is.
func fhdPick(a *types.Anime, season int, audio string) ([]*types.Anime, error) {
	vs, err := fhdVersions(a)
	if err != nil {
		return nil, err
	}
	if len(vs) == 0 {
		return []*types.Anime{a}, nil
	}
	if season <= 0 {
		season = 1
	}
	if audio == "" {
		if out, err := fhdPick(a, season, audioDub); err == nil {
			return out, nil
		}
		audio = audioSub
	}
	var out []*types.Anime
	for _, v := range vs {
		if v.Season == season && fhdAudio(v.Audio) == audio {
			cp := *a
			cp.URL = fmt.Sprintf("%s/serie/%d", fhdBase, v.ID)
			out = append(out, &cp)
		}
	}
	if len(out) == 0 {
		return nil, fail(exitNotFound, "AnimesFHD: season %d with audio %q not found", season, audio)
	}
	return out, nil
}
