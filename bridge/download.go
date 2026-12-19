package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/alvarorichard/Goanime/v2/pkg/goanime"
	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

const browserUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

// defaultReferer is used when the library gives no "referer" metadata.
var defaultReferer = map[types.Source]string{
	types.SourceAnimeFire: "https://animefire.io/",
}

type event struct {
	Type        string  `json:"type"`
	Pct         float64 `json:"pct,omitempty"`
	Bytes       int64   `json:"bytes,omitempty"`
	TotalBytes  int64   `json:"totalBytes,omitempty"`
	DurationSec float64 `json:"durationSec,omitempty"`
	Message     string  `json:"message,omitempty"`
	Retryable   bool    `json:"retryable,omitempty"`
}

func emit(e event) { writeJSON(e) }

// progressLimiter lets at most one progress event through per second.
type progressLimiter struct {
	last     time.Time
	interval time.Duration // 0 = one second
}

func (p *progressLimiter) emit(pct float64, bytes, total int64) {
	iv := p.interval
	if iv == 0 {
		iv = time.Second
	}
	if time.Since(p.last) < iv {
		return
	}
	p.send(pct, bytes, total)
}

// final always emits the 100 % event once the file is complete and valid.
func (p *progressLimiter) final(bytes, total int64) { p.send(100, bytes, total) }

func (p *progressLimiter) send(pct float64, bytes, total int64) {
	p.last = time.Now()
	if pct > 100 {
		pct = 100
	}
	emit(event{Type: "progress", Pct: float64(int(pct*10)) / 10, Bytes: bytes, TotalBytes: total})
}

func binPath(env, def string) string {
	if v := os.Getenv(env); v != "" {
		return v
	}
	return def
}

type dlError struct {
	msg       string
	retryable bool
	canceled  bool
}

func (e *dlError) Error() string { return e.msg }

func cmdDownload(args []string) error {
	fs := newFlags("download")
	ref := fs.String("ref", "", "title ref")
	epNum := fs.String("episode", "", "episode number")
	season := fs.Int("season", 0, "season (catalogue series)")
	audio := fs.String("audio", "", "Dublado|Legendado")
	outPath := fs.String("out", "", "output file")
	if err := parse(fs, args); err != nil {
		return err
	}
	if *epNum == "" || *outPath == "" {
		return fail(exitUsage, "--episode and --out are required")
	}
	a, err := decodeRef(*ref)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	derr := download(ctx, a, *epNum, *season, *audio, *outPath)
	if derr == nil {
		return nil
	}
	_ = os.Remove(*outPath)
	code, ev := reportDownloadError(ctx, derr)
	emit(ev)
	if code == exitCanceled {
		return fail(exitCanceled, "canceled")
	}
	return fail(code, "%s", ev.Message)
}

// reportDownloadError maps a download failure to the exit code and the final
// NDJSON error event of the contract (section 2.3).
func reportDownloadError(ctx context.Context, derr error) (int, event) {
	var de *dlError
	if errors.As(derr, &de) {
		if de.canceled || ctx.Err() != nil {
			return exitCanceled, event{Type: "error", Message: "canceled"}
		}
		return exitSource, event{Type: "error", Message: de.msg, Retryable: de.retryable}
	}
	var ee *exitError
	if errors.As(derr, &ee) {
		return ee.code, event{Type: "error", Message: ee.Error(), Retryable: ee.code == exitSource}
	}
	return exitSource, event{Type: "error", Message: derr.Error(), Retryable: true}
}

func download(ctx context.Context, a *types.Anime, epNum string, season int, audio, outPath string) error {
	emit(event{Type: "resolving"})
	a, done, err := playable(ctx, a)
	if err != nil {
		if ctx.Err() != nil {
			return &dlError{canceled: true}
		}
		return err
	}
	defer done()
	eps, err := listEpisodes(a, season, audio)
	if err != nil {
		return err
	}
	var ep *types.Episode
	for _, e := range eps {
		if e != nil && sameEpisode(episodeNumber(e), epNum) {
			ep = e
			break
		}
	}
	if ep == nil {
		return fail(exitNotFound, "episode %s not found (%d episodes listed)", epNum, len(eps))
	}
	if ctx.Err() != nil {
		return &dlError{canceled: true}
	}

	if src, _ := types.ParseSource(a.Source); !src.IsCatalog() {
		a = withAnimeAudio(a, audio)
	}
	streamURL, meta, err := goanime.NewClient().GetEpisodeStreamURL(a, ep, &goanime.StreamOptions{Audio: audio})
	if err != nil {
		if errors.Is(err, goanime.ErrAudioUnavailable) {
			return fail(exitNotFound, "stream: %v", err)
		}
		return &dlError{msg: "stream: " + err.Error(), retryable: true}
	}
	if streamURL == "" {
		return &dlError{msg: "stream: empty URL", retryable: true}
	}
	fmt.Fprintf(os.Stderr, "stream url: %s meta: %v\n", streamURL, meta)

	src, _ := types.ParseSource(a.Source)
	referer := meta["referer"]
	if referer == "" {
		referer = defaultReferer[src]
	}
	h := http.Header{}
	h.Set("User-Agent", browserUA)
	if referer != "" {
		h.Set("Referer", referer)
	}
	if o := meta["origin"]; o != "" {
		h.Set("Origin", o)
	}

	return streamToFile(ctx, streamURL, h, outPath, float64(ep.Duration))
}

// streamToFile downloads streamURL (HLS via ffmpeg, otherwise plain HTTP) to
// outPath, validates it with ffprobe and emits progress/done events. On any
// failure or cancellation the partial file is removed.
func streamToFile(ctx context.Context, streamURL string, h http.Header, outPath string, durHint float64) (err error) {
	defer func() {
		if err != nil {
			_ = os.Remove(outPath)
		}
	}()
	lim := &progressLimiter{}
	if isHLSURL(streamURL) {
		err = downloadHLS(ctx, streamURL, h, outPath, durHint, lim)
	} else {
		err = downloadHTTP(ctx, streamURL, h, outPath, durHint, lim)
	}
	if err != nil {
		return err
	}
	dur, err := validate(ctx, outPath)
	if err != nil {
		if ctx.Err() != nil {
			return &dlError{canceled: true}
		}
		return err
	}
	var size int64
	if st, serr := os.Stat(outPath); serr == nil {
		size = st.Size()
	}
	lim.final(size, size)
	emit(event{Type: "done", DurationSec: dur, Bytes: size})
	return nil
}

func sameEpisode(a, b string) bool {
	if a == b {
		return true
	}
	fa, ea := strconv.ParseFloat(strings.TrimSpace(a), 64)
	fb, eb := strconv.ParseFloat(strings.TrimSpace(b), 64)
	return ea == nil && eb == nil && fa == fb
}

func isHLSURL(u string) bool {
	p := strings.ToLower(u)
	if i := strings.IndexAny(p, "?#"); i >= 0 {
		p = p[:i]
	}
	return strings.HasSuffix(p, ".m3u8")
}

func isHLSType(ct string) bool {
	mt, _, _ := mime.ParseMediaType(ct)
	return mt == "application/vnd.apple.mpegurl" || mt == "application/x-mpegurl" || mt == "audio/mpegurl"
}

func downloadHTTP(ctx context.Context, u string, h http.Header, outPath string, durHint float64, lim *progressLimiter) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return &dlError{msg: "bad stream URL: " + err.Error()}
	}
	req.Header = h.Clone()
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return &dlError{canceled: true}
		}
		return &dlError{msg: "GET: " + err.Error(), retryable: true}
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return &dlError{msg: fmt.Sprintf("GET: HTTP %d", resp.StatusCode), retryable: resp.StatusCode >= 500 || resp.StatusCode == 403 || resp.StatusCode == 429}
	}
	ct := resp.Header.Get("Content-Type")
	if isHLSType(ct) {
		resp.Body.Close()
		return downloadHLS(ctx, u, h, outPath, durHint, lim)
	}
	mt, _, _ := mime.ParseMediaType(ct)
	if mt == "text/html" || mt == "application/json" || strings.HasPrefix(mt, "text/") {
		return &dlError{msg: "stream returned " + mt + " instead of video", retryable: true}
	}

	f, err := os.Create(outPath)
	if err != nil {
		return &dlError{msg: "create output: " + err.Error()}
	}
	defer f.Close()
	total := resp.ContentLength
	var done int64
	buf := make([]byte, 256*1024)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := f.Write(buf[:n]); werr != nil {
				return &dlError{msg: "write: " + werr.Error()}
			}
			done += int64(n)
			pct := 0.0
			if total > 0 {
				pct = float64(done) * 100 / float64(total)
			}
			lim.emit(pct, done, max(total, 0))
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			if ctx.Err() != nil {
				return &dlError{canceled: true}
			}
			return &dlError{msg: "read: " + rerr.Error(), retryable: true}
		}
	}
	if total > 0 && done < total {
		return &dlError{msg: fmt.Sprintf("short read: %d of %d bytes", done, total), retryable: true}
	}
	return f.Close()
}

func downloadHLS(ctx context.Context, u string, h http.Header, outPath string, durHint float64, lim *progressLimiter) error {
	if segmentsNeedStrip(ctx, u, h) {
		relay, err := startStripRelay(h)
		if err != nil {
			return &dlError{msg: "strip relay: " + err.Error(), retryable: true}
		}
		defer relay.Close()
		fmt.Fprintln(os.Stderr, "hls: segments carry an image prefix; reading through the strip relay")
		u = relay.playlistURL(u)
	}
	if durHint <= 0 {
		durHint = probeDuration(ctx, u, h)
	}
	var hdr strings.Builder
	for _, k := range []string{"Referer", "Origin", "User-Agent"} {
		if v := h.Get(k); v != "" {
			fmt.Fprintf(&hdr, "%s: %s\r\n", k, v)
		}
	}
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-y"}
	if hdr.Len() > 0 {
		args = append(args, "-headers", hdr.String())
	}
	args = append(args, hlsInputOpts()...)
	// No -map: ffmpeg picks the best video and audio. Mapping 0:v/0:a would
	// copy every variant of an HLS master playlist (seen on AnimeFire).
	args = append(args, "-i", u, "-c", "copy",
		"-bsf:a", "aac_adtstoasc", "-f", "mp4", "-progress", "pipe:1", "-nostats", outPath)
	cmd := exec.Command(binPath("FFMPEG", "ffmpeg"), args...)
	cmd.Stderr = os.Stderr
	cmd.Stdin = nil
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return &dlError{msg: "ffmpeg pipe: " + err.Error()}
	}
	if err := cmd.Start(); err != nil {
		return &dlError{msg: "ffmpeg start: " + err.Error()}
	}
	stopKill := context.AfterFunc(ctx, func() { _ = cmd.Process.Kill() })
	defer stopKill()

	var outUs, size int64
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		k, v, ok := strings.Cut(sc.Text(), "=")
		if !ok {
			continue
		}
		switch k {
		case "out_time_us", "out_time_ms": // both are microseconds in ffmpeg
			if n, err := strconv.ParseInt(v, 10, 64); err == nil {
				outUs = n
			}
		case "total_size":
			if n, err := strconv.ParseInt(v, 10, 64); err == nil {
				size = n
			}
		case "progress":
			pct := 0.0
			if durHint > 0 {
				pct = float64(outUs) / 1e6 * 100 / durHint
			}
			lim.emit(pct, size, 0)
		}
	}
	werr := cmd.Wait()
	if ctx.Err() != nil {
		return &dlError{canceled: true}
	}
	if werr != nil {
		return &dlError{msg: "ffmpeg: " + werr.Error(), retryable: true}
	}
	return nil
}

// hlsInputOpts relaxes ffmpeg's HLS segment-extension check: some sources
// disguise TS segments as .jpg/.png. Only options this ffmpeg knows are used.
func hlsInputOpts() []string {
	b, _ := exec.Command(binPath("FFMPEG", "ffmpeg"), "-hide_banner", "-h", "demuxer=hls").CombinedOutput()
	help := string(b)
	var opts []string
	for _, o := range []struct{ name, val string }{
		{"allowed_extensions", "ALL"},
		{"allowed_segment_extensions", "ALL"},
		{"extension_picky", "0"},
	} {
		if strings.Contains(help, "-"+o.name+" ") {
			opts = append(opts, "-"+o.name, o.val)
		}
	}
	return opts
}

func probeDuration(ctx context.Context, u string, h http.Header) float64 {
	var hdr strings.Builder
	for _, k := range []string{"Referer", "Origin", "User-Agent"} {
		if v := h.Get(k); v != "" {
			fmt.Fprintf(&hdr, "%s: %s\r\n", k, v)
		}
	}
	pctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	args := []string{"-v", "error", "-show_entries", "format=duration", "-of", "json"}
	args = append(args, hlsInputOpts()...)
	if hdr.Len() > 0 {
		args = append(args, "-headers", hdr.String())
	}
	args = append(args, u)
	b, err := exec.CommandContext(pctx, binPath("FFPROBE", "ffprobe"), args...).Output()
	if err != nil {
		return 0
	}
	var r struct {
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
	}
	if json.Unmarshal(b, &r) != nil {
		return 0
	}
	d, _ := strconv.ParseFloat(r.Format.Duration, 64)
	return d
}

// validate checks the file has a video stream and a positive duration.
func validate(ctx context.Context, path string) (float64, error) {
	b, err := exec.CommandContext(ctx, binPath("FFPROBE", "ffprobe"), "-v", "error",
		"-show_entries", "format=duration:stream=codec_type", "-of", "json", path).Output()
	if err != nil {
		return 0, &dlError{msg: "ffprobe: file is not a valid video", retryable: true}
	}
	var r struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
		} `json:"streams"`
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
	}
	if err := json.Unmarshal(b, &r); err != nil {
		return 0, &dlError{msg: "ffprobe: " + err.Error(), retryable: true}
	}
	hasVideo := false
	for _, s := range r.Streams {
		if s.CodecType == "video" {
			hasVideo = true
		}
	}
	d, _ := strconv.ParseFloat(r.Format.Duration, 64)
	if !hasVideo || d <= 0 {
		return 0, &dlError{msg: "ffprobe: no video stream or zero duration", retryable: true}
	}
	return d, nil
}
