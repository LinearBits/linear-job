package ingest

import (
	"context"
	"errors"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestGeocoderErrorsNeverCarryTheAPIKey(t *testing.T) {
	closed := httptest.NewServer(nil)
	closed.Close()
	t.Setenv("JOBS_GEOCODER", "")
	t.Setenv("JOBS_GEOCODER_URL", closed.URL+"/v1/search")
	t.Setenv("JOBS_GEOCODER_API_KEY", "geo-secret-key")
	_, err := searchOpenMeteo(t.Context(), geoTarget{City: "Berlin"})
	if err == nil {
		t.Fatal("a closed geocoder answered")
	}
	if msg := err.Error(); strings.Contains(msg, "geo-secret-key") || strings.Contains(msg, "Berlin") {
		t.Fatalf("geocoder error leaks the request: %q", msg)
	}

	canceled := RedactURLError(&url.Error{Op: "Get", URL: "https://user:pw@geo.example/v1/search?apikey=k&name=x", Err: context.Canceled})
	if !errors.Is(canceled, context.Canceled) || strings.Contains(canceled.Error(), "apikey") || strings.Contains(canceled.Error(), "pw@") {
		t.Fatalf("redacted error = %v", canceled)
	}
	plain := errors.New("open-meteo geocode HTTP 500")
	if RedactURLError(plain) != plain {
		t.Fatal("a non-URL error was rewritten")
	}
}
