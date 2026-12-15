package ingest

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"testing"
)

func TestPollFailureLevelSeparatesUpstreamFromOurs(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want slog.Level
	}{
		{"board refused", fmt.Errorf("HTTP 403 from https://api.rippling.com/platform/api/ats/v1/board/x/jobs"), slog.LevelInfo},
		{"provider-prefixed refusal", fmt.Errorf("workday HTTP 429 from https://x.myworkdayjobs.com/wday"), slog.LevelInfo},
		{"dns failure", &net.DNSError{Err: "no such host", Name: "boards.example"}, slog.LevelInfo},
		{"shutdown", fmt.Errorf("fetch: %w", context.Canceled), slog.LevelInfo},
		{"database failure", errors.New("upsert jobs: ERROR: deadlock detected (SQLSTATE 40P01)"), slog.LevelWarn},
		{"parse failure", errors.New("decode board: unexpected end of JSON input"), slog.LevelWarn},
	}
	for _, tc := range cases {
		if got := pollFailureLevel(tc.err); got != tc.want {
			t.Errorf("%s: level = %v, want %v", tc.name, got, tc.want)
		}
	}
}
