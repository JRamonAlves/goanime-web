package main

import (
	"encoding/base64"
	"net/url"

	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

// Some anime sources (AnimesDigital, AnimesROLL) pair the subtitled and the
// dubbed page of a title in one search result, using GoAnime's own URL
// fragment "#goanime-dub=<base64url(dubbed URL)>". The public library always
// lists the subtitled page for such a result (the CLI asks the user instead),
// so the bridge picks the variant itself, using the same fragment convention.

const (
	audioDub = "Dublado"
	audioSub = "Legendado"
)

func pairedDubURL(a *types.Anime) (clean, dubbed string, ok bool) {
	u, err := url.Parse(a.URL)
	if err != nil || u.Fragment == "" {
		return "", "", false
	}
	vals, err := url.ParseQuery(u.Fragment)
	if err != nil {
		return "", "", false
	}
	enc := vals.Get("goanime-dub")
	if enc == "" {
		return "", "", false
	}
	b, err := base64.RawURLEncoding.DecodeString(enc)
	if err != nil || len(b) == 0 {
		return "", "", false
	}
	u.Fragment = ""
	return u.String(), string(b), true
}

// animeAudios lists the audios an anime search result offers, when known.
func animeAudios(a *types.Anime) []string {
	if _, _, ok := pairedDubURL(a); ok {
		return []string{audioDub, audioSub}
	}
	return []string{}
}

// withAnimeAudio returns a copy of a that points at the page for audio.
func withAnimeAudio(a *types.Anime, audio string) *types.Anime {
	clean, dubbed, ok := pairedDubURL(a)
	if !ok || audio == "" {
		return a
	}
	cp := *a
	switch audio {
	case audioDub:
		cp.URL = dubbed + "#goanime-dublado-only=1"
	case audioSub:
		cp.URL = clean
	}
	return &cp
}
