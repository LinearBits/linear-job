package ingest

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A Wikidata entity past the 1 MiB cap fails the read instead of handing a
// cut-off body to the parser (and to the stored source record).
func TestHTTPGetBytesRejectsABodyPastTheCap(t *testing.T) {
	entity := `{"entities":{"Q1":{"descriptions":{"en":{"value":"` + strings.Repeat("x", 1<<20) + `"}}}}}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(entity))
	}))
	t.Cleanup(srv.Close)
	if _, err := httpGetBytes(context.Background(), srv.URL); !errors.Is(err, errResponseTooLarge) {
		t.Fatalf("oversized entity err = %v, want errResponseTooLarge", err)
	}

	exact := strings.Repeat("y", 1<<20)
	small := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(exact))
	}))
	t.Cleanup(small.Close)
	if body, err := httpGetBytes(context.Background(), small.URL); err != nil || len(body) != 1<<20 {
		t.Fatalf("body at the cap = %d bytes, err %v", len(body), err)
	}
}

func TestDecodeJSONLimitNamesATruncatedBody(t *testing.T) {
	var out map[string]string
	big := `{"value":"` + strings.Repeat("z", 64) + `"}`
	if err := decodeJSONLimit(strings.NewReader(big), 32, &out); !errors.Is(err, errResponseTooLarge) {
		t.Fatalf("cut-off value err = %v, want errResponseTooLarge", err)
	}
	if err := decodeJSONLimit(strings.NewReader(`{"value":"ok"}`), 32, &out); err != nil || out["value"] != "ok" {
		t.Fatalf("value within the cap = %v, %v", out, err)
	}
	if err := decodeJSONLimit(strings.NewReader(`{"value":`), 32, &out); err == nil || errors.Is(err, errResponseTooLarge) {
		t.Fatalf("malformed body under the cap err = %v, want a plain decode error", err)
	}
}
