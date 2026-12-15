package main

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// Some HLS hosts hide each MPEG-TS segment behind an image: the segment is a
// complete JPEG (or PNG) followed by the real transport stream (StartFlix
// host forestmushroomdiary.space, 2026-12-15: a 139 KB JPEG, then TS packets).
// FFmpeg probes the segment, sees mjpeg and gives up ("Output file does not
// contain any stream"). When the first segment looks like that, ffmpeg reads
// the stream through a loopback relay that rewrites the playlists and serves
// each segment from its first TS packet.

const (
	tsPacket = 188
	// tsSyncPackets consecutive sync bytes make a TS start unambiguous.
	tsSyncPackets = 5
	// maxSegmentPrefix bounds how far into a segment the TS start is sought.
	maxSegmentPrefix = 4 << 20
	// sniffBytes is how much of the first segment is read to decide.
	sniffBytes       = 1 << 20
	maxPlaylistBytes = 8 << 20
)

// tsStart returns the offset of the first run of TS packets in b, or -1.
func tsStart(b []byte) int {
	for off := 0; off+tsPacket*(tsSyncPackets-1) < len(b); off++ {
		if b[off] != 0x47 {
			continue
		}
		ok := true
		for k := 1; k < tsSyncPackets; k++ {
			if b[off+k*tsPacket] != 0x47 {
				ok = false
				break
			}
		}
		if ok {
			return off
		}
	}
	return -1
}

// hasImagePrefix reports whether b starts with an image and carries a TS
// stream after it.
func hasImagePrefix(b []byte) bool {
	isImage := bytes.HasPrefix(b, []byte{0xFF, 0xD8, 0xFF}) || bytes.HasPrefix(b, []byte("\x89PNG")) ||
		bytes.HasPrefix(b, []byte("GIF8"))
	return isImage && tsStart(b) > 0
}

type hlsFetcher struct {
	h      http.Header
	client *http.Client
}

func (f *hlsFetcher) get(ctx context.Context, u string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header = f.h.Clone()
	resp, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		resp.Body.Close()
		return nil, fmt.Errorf("GET %s: HTTP %d", redactURL(u), resp.StatusCode)
	}
	return resp, nil
}

func (f *hlsFetcher) playlist(ctx context.Context, u string) (string, error) {
	resp, err := f.get(ctx, u)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxPlaylistBytes))
	return string(b), err
}

// firstURI returns the first non-tag line of a playlist, resolved against base.
func firstURI(base, pl string) string {
	sc := bufio.NewScanner(strings.NewReader(pl))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line != "" && !strings.HasPrefix(line, "#") {
			return resolveURI(base, line)
		}
	}
	return ""
}

func resolveURI(base, ref string) string {
	b, err := url.Parse(base)
	if err != nil {
		return ref
	}
	r, err := url.Parse(ref)
	if err != nil {
		return ref
	}
	return b.ResolveReference(r).String()
}

func redactURL(u string) string {
	if i := strings.IndexByte(u, '?'); i >= 0 {
		return u[:i] + "?…"
	}
	return u
}

// segmentsNeedStrip fetches the playlist (and its first variant, for a master)
// and sniffs the first segment. Any error means "no": ffmpeg then reads the
// stream directly, as before.
func segmentsNeedStrip(ctx context.Context, u string, h http.Header) bool {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	f := &hlsFetcher{h: h, client: http.DefaultClient}
	pl, err := f.playlist(ctx, u)
	if err != nil {
		return false
	}
	if strings.Contains(pl, "#EXT-X-STREAM-INF") {
		u = firstURI(u, pl)
		if pl, err = f.playlist(ctx, u); err != nil {
			return false
		}
	}
	seg := firstURI(u, pl)
	if seg == "" {
		return false
	}
	resp, err := f.get(ctx, seg)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, sniffBytes))
	return hasImagePrefix(b)
}

// stripRelay serves /p?u=<playlist> and /s?u=<segment> on loopback.
type stripRelay struct {
	f    *hlsFetcher
	base string
	srv  *http.Server
}

func startStripRelay(h http.Header) (*stripRelay, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	r := &stripRelay{f: &hlsFetcher{h: h, client: http.DefaultClient}, base: "http://" + ln.Addr().String()}
	mux := http.NewServeMux()
	mux.HandleFunc("/p", r.servePlaylist)
	mux.HandleFunc("/s", r.serveSegment)
	r.srv = &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = r.srv.Serve(ln) }()
	return r, nil
}

func (r *stripRelay) Close() { _ = r.srv.Close() }

func (r *stripRelay) playlistURL(u string) string { return r.base + "/p?u=" + url.QueryEscape(u) }
func (r *stripRelay) segmentURL(u string) string  { return r.base + "/s?u=" + url.QueryEscape(u) }

func (r *stripRelay) servePlaylist(w http.ResponseWriter, req *http.Request) {
	u := req.URL.Query().Get("u")
	pl, err := r.f.playlist(req.Context(), u)
	if err != nil {
		fmt.Fprintf(os.Stderr, "strip relay: %v\n", err)
		http.Error(w, "upstream error", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	_, _ = io.WriteString(w, r.rewrite(u, pl))
}

// rewrite makes every URI absolute and routes playlists and segments through
// the relay. Keys and init sections (URI="…" outside EXT-X-MEDIA) go to the
// host directly.
func (r *stripRelay) rewrite(base, pl string) string {
	master := strings.Contains(pl, "#EXT-X-STREAM-INF")
	var out strings.Builder
	sc := bufio.NewScanner(strings.NewReader(pl))
	sc.Buffer(make([]byte, 64*1024), maxPlaylistBytes)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		switch {
		case line == "":
		case strings.HasPrefix(line, "#"):
			line = relayURIAttrs(line, func(v string) string {
				abs := resolveURI(base, v)
				if strings.HasPrefix(line, "#EXT-X-MEDIA:") {
					return r.playlistURL(abs)
				}
				return abs
			})
		case master:
			line = r.playlistURL(resolveURI(base, line))
		default:
			line = r.segmentURL(resolveURI(base, line))
		}
		out.WriteString(line)
		out.WriteByte('\n')
	}
	return out.String()
}

func relayURIAttrs(line string, fn func(string) string) string {
	const key = `URI="`
	i := strings.Index(line, key)
	if i < 0 {
		return line
	}
	start := i + len(key)
	end := strings.IndexByte(line[start:], '"')
	if end < 0 {
		return line
	}
	return line[:start] + fn(line[start:start+end]) + line[start+end:]
}

func (r *stripRelay) serveSegment(w http.ResponseWriter, req *http.Request) {
	u := req.URL.Query().Get("u")
	resp, err := r.f.get(req.Context(), u)
	if err != nil {
		fmt.Fprintf(os.Stderr, "strip relay: %v\n", err)
		http.Error(w, "upstream error", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	head, _ := io.ReadAll(io.LimitReader(resp.Body, maxSegmentPrefix))
	off := 0
	if len(head) > 0 && head[0] != 0x47 {
		if s := tsStart(head); s > 0 {
			off = s
		}
	}
	w.Header().Set("Content-Type", "video/mp2t")
	if _, err := w.Write(head[off:]); err != nil {
		return
	}
	_, _ = io.Copy(w, resp.Body)
}
