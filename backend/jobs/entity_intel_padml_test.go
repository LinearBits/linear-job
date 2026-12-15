package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/padml"
)

func TestPadRolesCallsTheRolesModule(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/predict/roles" {
			t.Errorf("path = %s", r.URL.Path)
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		_ = json.NewEncoder(w).Encode(map[string]any{"role": "backend", "confidence": 0.8, "degraded": false})
	}))
	defer srv.Close()

	p := PadRoles{Client: padml.New(padml.Config{BaseURL: srv.URL, APIKey: "test-key", Timeout: time.Second})}
	if !p.Available() {
		t.Fatal("configured client reported unavailable")
	}
	role, conf, err := p.PredictRoles(context.Background(), "Backend Engineer", "Platform", "Go services")
	if err != nil {
		t.Fatal(err)
	}
	if role != "backend" || conf != 0.8 {
		t.Fatalf("role=%q conf=%v", role, conf)
	}
	if body["title"] != "Backend Engineer" || body["department"] != "Platform" {
		t.Fatalf("request body = %#v", body)
	}
	if (PadRoles{}).Available() {
		t.Fatal("a missing client reported available")
	}
}
