package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// captureEvents points the JSON writer at a buffer for the duration of a test.
func captureEvents(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	prev := out
	out = &buf
	t.Cleanup(func() { out = prev })
	return &buf
}

func parseEvents(t *testing.T, buf *bytes.Buffer) []event {
	t.Helper()
	var evs []event
	for _, line := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		if line == "" {
			continue
		}
		var e event
		if err := json.Unmarshal([]byte(line), &e); err != nil {
			t.Fatalf("stdout line is not JSON: %q", line)
		}
		evs = append(evs, e)
	}
	return evs
}

func needFFmpeg(t *testing.T) {
	t.Helper()
	for _, b := range []string{binPath("FFMPEG", "ffmpeg"), binPath("FFPROBE", "ffprobe")} {
		if _, err := exec.LookPath(b); err != nil {
			t.Skipf("%s not found", b)
		}
	}
}

func browserHeaders() http.Header {
	h := http.Header{}
	h.Set("User-Agent", browserUA)
	h.Set("Referer", "https://example.test/")
	return h
}

// assertComplete checks the stream ended with progress 100 % and a done event.
func assertComplete(t *testing.T, evs []event, outPath string) {
	t.Helper()
	if len(evs) < 2 {
		t.Fatalf("expected progress + done events, got %+v", evs)
	}
	last, prog := evs[len(evs)-1], evs[len(evs)-2]
	if last.Type != "done" || last.DurationSec < 3 || last.Bytes <= 0 {
		t.Fatalf("bad done event: %+v", last)
	}
	if prog.Type != "progress" || prog.Pct != 100 {
		t.Fatalf("progress did not reach 100%%: %+v", prog)
	}
	st, err := os.Stat(outPath)
	if err != nil || st.Size() != last.Bytes {
		t.Fatalf("output file: %v (size mismatch with %d)", err, last.Bytes)
	}
}

func TestStreamMP4(t *testing.T) {
	needFFmpeg(t)
	var gotReferer string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotReferer = r.Header.Get("Referer")
		w.Header().Set("Content-Type", "video/mp4")
		http.ServeFile(w, r, "testdata/sample.mp4")
	}))
	defer srv.Close()
	buf := captureEvents(t)
	outPath := filepath.Join(t.TempDir(), "ep.mp4.part")

	if err := streamToFile(context.Background(), srv.URL+"/video", browserHeaders(), outPath, 0); err != nil {
		t.Fatal(err)
	}
	assertComplete(t, parseEvents(t, buf), outPath)
	if gotReferer != "https://example.test/" {
		t.Fatalf("referer not sent: %q", gotReferer)
	}
}

func TestStreamHLS(t *testing.T) {
	needFFmpeg(t)
	fileSrv := http.FileServer(http.Dir("testdata/hls"))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/playlist" { // no .m3u8 suffix: detected by Content-Type
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			http.ServeFile(w, r, "testdata/hls/index.m3u8")
			return
		}
		fileSrv.ServeHTTP(w, r)
	}))
	defer srv.Close()

	for _, path := range []string{"/index.m3u8", "/playlist"} {
		t.Run(path, func(t *testing.T) {
			buf := captureEvents(t)
			outPath := filepath.Join(t.TempDir(), "ep.mp4.part")
			if err := streamToFile(context.Background(), srv.URL+path, browserHeaders(), outPath, 0); err != nil {
				t.Fatal(err)
			}
			assertComplete(t, parseEvents(t, buf), outPath)
		})
	}
}

func TestStreamRejectsHTML(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<html>player</html>"))
	}))
	defer srv.Close()
	captureEvents(t)
	outPath := filepath.Join(t.TempDir(), "ep.mp4.part")

	err := streamToFile(context.Background(), srv.URL, browserHeaders(), outPath, 0)
	var de *dlError
	if !errors.As(err, &de) || !strings.Contains(de.msg, "text/html") {
		t.Fatalf("expected text/html error, got %v", err)
	}
	if _, err := os.Stat(outPath); !os.IsNotExist(err) {
		t.Fatal("no file should be written for HTML")
	}
}

func TestStreamRejectsInvalidVideo(t *testing.T) {
	needFFmpeg(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp4")
		_, _ = w.Write(bytes.Repeat([]byte("not a video "), 1000))
	}))
	defer srv.Close()
	captureEvents(t)
	outPath := filepath.Join(t.TempDir(), "ep.mp4.part")

	err := streamToFile(context.Background(), srv.URL, browserHeaders(), outPath, 0)
	var de *dlError
	if !errors.As(err, &de) || !strings.Contains(de.msg, "ffprobe") {
		t.Fatalf("expected ffprobe error, got %v", err)
	}
	if _, err := os.Stat(outPath); !os.IsNotExist(err) {
		t.Fatal("invalid file must be removed")
	}
}

func TestStreamHTTPErrorIsRetryable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer srv.Close()
	captureEvents(t)
	err := streamToFile(context.Background(), srv.URL, browserHeaders(), filepath.Join(t.TempDir(), "x"), 0)
	var de *dlError
	if !errors.As(err, &de) || !de.retryable {
		t.Fatalf("expected retryable error, got %v", err)
	}
}

func TestSIGTERMRemovesPartial(t *testing.T) {
	started := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Length", "100000000")
		_, _ = w.Write(make([]byte, 512*1024))
		w.(http.Flusher).Flush()
		close(started)
		<-r.Context().Done() // stall until the client goes away
	}))
	defer srv.Close()
	captureEvents(t)
	outPath := filepath.Join(t.TempDir(), "ep.mp4.part")

	// Same wiring as cmdDownload: SIGTERM cancels the context.
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM)
	defer stop()
	go func() {
		<-started
		for i := 0; i < 50; i++ { // wait until the partial is on disk
			if st, err := os.Stat(outPath); err == nil && st.Size() > 0 {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		_ = syscall.Kill(os.Getpid(), syscall.SIGTERM)
	}()

	err := streamToFile(ctx, srv.URL, browserHeaders(), outPath, 0)
	var de *dlError
	if !errors.As(err, &de) || !de.canceled {
		t.Fatalf("expected canceled, got %v", err)
	}
	if _, err := os.Stat(outPath); !os.IsNotExist(err) {
		t.Fatal("partial must be removed after SIGTERM")
	}
	code, evs := reportDownloadError(ctx, err)
	if code != exitCanceled || evs.Message != "canceled" {
		t.Fatalf("got exit %d event %+v", code, evs)
	}
}

func TestProgressLimiter(t *testing.T) {
	buf := captureEvents(t)
	lim := &progressLimiter{}
	for i := 0; i < 100; i++ {
		lim.emit(float64(i), int64(i), 100)
	}
	lim.final(100, 100)
	evs := parseEvents(t, buf)
	if len(evs) != 2 || evs[0].Pct != 0 || evs[1].Pct != 100 {
		t.Fatalf("expected first + final event only, got %+v", evs)
	}
}

func TestReportDownloadErrorCodes(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		err       error
		code      int
		retryable bool
	}{
		{&dlError{msg: "GET: HTTP 502", retryable: true}, exitSource, true},
		{&dlError{msg: "stream returned text/html instead of video"}, exitSource, false},
		{fail(exitNotFound, "episode 99 not found"), exitNotFound, false},
		{errors.New("boom"), exitSource, true},
	}
	for _, c := range cases {
		code, ev := reportDownloadError(ctx, c.err)
		if code != c.code || ev.Type != "error" || ev.Retryable != c.retryable {
			t.Errorf("%v: got code %d event %+v", c.err, code, ev)
		}
	}
}

func TestDecodeRefErrors(t *testing.T) {
	for _, ref := range []string{"", "%%%", "e30"} { // "e30" = base64url("{}")
		_, err := decodeRef(ref)
		var ee *exitError
		if !errors.As(err, &ee) || ee.code != exitUsage {
			t.Errorf("ref %q: expected usage error, got %v", ref, err)
		}
	}
}
