package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

// fakeJPEG is an image-looking prefix with no TS sync pattern in it.
func fakeJPEG() []byte {
	b := []byte{0xFF, 0xD8, 0xFF, 0xE0}
	b = append(b, bytes.Repeat([]byte{0x11, 0x47, 0x22}, 3000)...)
	return append(b, 0xFF, 0xD9)
}

func TestTSStart(t *testing.T) {
	seg, err := os.ReadFile("testdata/hls/seg0.ts")
	if err != nil {
		t.Fatal(err)
	}
	if got := tsStart(seg); got != 0 {
		t.Fatalf("plain TS: tsStart = %d, want 0", got)
	}
	img := fakeJPEG()
	if got := tsStart(append(img, seg...)); got != len(img) {
		t.Fatalf("prefixed TS: tsStart = %d, want %d", got, len(img))
	}
	if hasImagePrefix(seg) || !hasImagePrefix(append(img, seg...)) || hasImagePrefix(img) {
		t.Fatal("hasImagePrefix gave the wrong answer")
	}
}

// Master playlist → variant → segments that are a JPEG followed by MPEG-TS
// (StartFlix host seen on 2026-12-15). ffmpeg alone sees only mjpeg.
func TestStreamHLSImagePrefixedSegments(t *testing.T) {
	needFFmpeg(t)
	img := fakeJPEG()
	var noReferer atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Referer") != "https://example.test/" {
			noReferer.Add(1)
		}
		switch {
		case r.URL.Path == "/master.m3u8":
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			_, _ = w.Write([]byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv/index.m3u8\n"))
		case r.URL.Path == "/v/index.m3u8":
			pl, _ := os.ReadFile("testdata/hls/index.m3u8")
			s := strings.NewReplacer("seg0.ts", "seg0.jpg?token=a", "seg1.ts", "/v/seg1.jpg?token=b").Replace(string(pl))
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			_, _ = w.Write([]byte(s))
		case strings.HasPrefix(r.URL.Path, "/v/seg"):
			name := strings.TrimSuffix(filepath.Base(r.URL.Path), ".jpg") + ".ts"
			seg, err := os.ReadFile(filepath.Join("testdata/hls", name))
			if err != nil {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "image/jpeg")
			_, _ = w.Write(append(append([]byte{}, img...), seg...))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	if !segmentsNeedStrip(context.Background(), srv.URL+"/master.m3u8", browserHeaders()) {
		t.Fatal("segmentsNeedStrip = false for image-prefixed segments")
	}
	buf := captureEvents(t)
	outPath := filepath.Join(t.TempDir(), "movie.mp4.part")
	if err := streamToFile(context.Background(), srv.URL+"/master.m3u8", browserHeaders(), outPath, 0); err != nil {
		t.Fatal(err)
	}
	assertComplete(t, parseEvents(t, buf), outPath)
	if n := noReferer.Load(); n > 0 {
		t.Fatalf("%d upstream request(s) without the Referer header", n)
	}
}

func TestSegmentsNeedStripPlainTS(t *testing.T) {
	fileSrv := httptest.NewServer(http.FileServer(http.Dir("testdata/hls")))
	defer fileSrv.Close()
	if segmentsNeedStrip(context.Background(), fileSrv.URL+"/index.m3u8", browserHeaders()) {
		t.Fatal("plain TS segments must not go through the relay")
	}
}
