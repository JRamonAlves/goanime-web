package main

import (
	"reflect"
	"testing"

	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

func hit(name, source string) *types.Anime {
	return &types.Anime{Name: name, URL: "https://example.test/" + name, Source: source}
}

// searchHits is one result per source the library can return.
func searchHits() []*types.Anime {
	return []*types.Anime{
		hit("fire", "Animefire.io"),
		hit("hianime", "HiAnime"),
		hit("startflix", "StartFlix"),
		hit("topcine", "TopCine"),
		hit("pobreflix", "Pobreflix"),
		hit("pluto", "PlutoTV"),
		hit("pomfy", "Pomfy"),
		hit("digital", "AnimesDigital"),
		hit("roll", "AnimesROLL"),
		nil,
		{Name: "no url", Source: "StartFlix"},
		hit("unknown", "NotASource"),
	}
}

type row struct{ name, source, kind, language string }

func rows(rs []searchResult) []row {
	out := []row{}
	for _, r := range rs {
		out = append(out, row{r.Name, r.Source, r.Kind, r.Language})
	}
	return out
}

func TestSearchResults(t *testing.T) {
	cases := []struct {
		scope string
		want  []row
	}{
		{"all", []row{
			{"fire", "Animefire.io", "anime", "ptbr"},
			{"hianime", "HiAnime", "anime", "en"},
			{"startflix", "StartFlix", "catalog", "ptbr"},
			{"topcine", "TopCine", "catalog", "ptbr"},
			{"pobreflix", "Pobreflix", "catalog", "ptbr"},
			{"roll", "AnimesROLL", "anime", "ptbr"},
		}},
		{"ptbr", []row{
			{"fire", "Animefire.io", "anime", "ptbr"},
			{"startflix", "StartFlix", "catalog", "ptbr"},
			{"topcine", "TopCine", "catalog", "ptbr"},
			{"pobreflix", "Pobreflix", "catalog", "ptbr"},
			{"roll", "AnimesROLL", "anime", "ptbr"},
		}},
		{"movietv", []row{
			{"startflix", "StartFlix", "catalog", "ptbr"},
			{"topcine", "TopCine", "catalog", "ptbr"},
			{"pobreflix", "Pobreflix", "catalog", "ptbr"},
		}},
	}
	for _, c := range cases {
		t.Run(c.scope, func(t *testing.T) {
			got := searchResults(searchHits(), c.scope)
			if !reflect.DeepEqual(rows(got), c.want) {
				t.Fatalf("got  %v\nwant %v", rows(got), c.want)
			}
			for _, r := range got {
				a, err := decodeRef(r.Ref)
				if err != nil || a.Source != r.Source {
					t.Fatalf("ref of %q does not round-trip: %v", r.Name, err)
				}
			}
		})
	}
}
