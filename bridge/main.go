// Command goanime-bridge is a stateless, non-interactive CLI over the public
// GoAnime library (pkg/goanime). Every command writes JSON to stdout; all logs
// go to stderr. See the v1 plan (MIN-2, section 2.3) for the contract.
package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"syscall"

	"github.com/alvarorichard/Goanime/v2/pkg/goanime/types"
)

// Version of the bridge; bump together with the GoAnime version in go.mod.
const Version = "0.1.0+goanime-v2.0.5"

// Exit codes (contract).
const (
	exitOK       = 0
	exitOther    = 1
	exitUsage    = 2
	exitNotFound = 3
	exitSource   = 4
	exitCanceled = 5
)

// out is the real stdout. os.Stdout (and fd 1) are pointed at stderr so the
// library can never corrupt the JSON stream.
var out io.Writer = os.Stdout

type exitError struct {
	code int
	err  error
}

func (e *exitError) Error() string { return e.err.Error() }

func fail(code int, format string, a ...any) error {
	return &exitError{code: code, err: fmt.Errorf(format, a...)}
}

func redirectStdout() {
	fd, err := syscall.Dup(1)
	if err != nil {
		return
	}
	out = os.NewFile(uintptr(fd), "stdout")
	_ = syscall.Dup3(2, 1, 0)
	os.Stdout = os.Stderr
}

func writeJSON(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		b = []byte(`{"error":"json encode failed"}`)
	}
	b = append(b, '\n')
	_, _ = out.Write(b)
}

func encodeRef(a *types.Anime) string {
	// Episodes and Details are not needed to rebuild the title and only bloat it.
	slim := *a
	slim.Episodes = nil
	slim.Details = nil
	b, _ := json.Marshal(&slim)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeRef(ref string) (*types.Anime, error) {
	if ref == "" {
		return nil, fail(exitUsage, "--ref is required")
	}
	b, err := base64.RawURLEncoding.DecodeString(ref)
	if err != nil {
		return nil, fail(exitUsage, "invalid ref: %v", err)
	}
	var a types.Anime
	if err := json.Unmarshal(b, &a); err != nil {
		return nil, fail(exitUsage, "invalid ref: %v", err)
	}
	if a.URL == "" || a.Source == "" {
		return nil, fail(exitUsage, "invalid ref: missing url or source")
	}
	return &a, nil
}

func usage() {
	fmt.Fprintln(os.Stderr, `usage: goanime-bridge <command> [flags]
commands:
  search    --query Q [--scope all|ptbr|movietv] [--source NAME]
  seasons   --ref REF
  episodes  --ref REF [--season N] [--audio A]
  download  --ref REF --episode N [--season N] [--audio A] --out FILE
  --version`)
}

func main() {
	redirectStdout()
	if len(os.Args) < 2 {
		usage()
		writeJSON(map[string]string{"error": "missing command"})
		os.Exit(exitUsage)
	}
	var err error
	args := os.Args[2:]
	switch os.Args[1] {
	case "--version", "version":
		writeJSON(map[string]string{"version": Version})
	case "search":
		err = cmdSearch(args)
	case "seasons":
		err = cmdSeasons(args)
	case "episodes":
		err = cmdEpisodes(args)
	case "download":
		err = cmdDownload(args)
	case "-h", "--help", "help":
		usage()
	default:
		usage()
		err = fail(exitUsage, "unknown command %q", os.Args[1])
	}
	if err != nil {
		code := exitOther
		var ee *exitError
		if errors.As(err, &ee) {
			code = ee.code
		}
		writeJSON(map[string]string{"error": err.Error()})
		os.Exit(code)
	}
	os.Exit(exitOK)
}
