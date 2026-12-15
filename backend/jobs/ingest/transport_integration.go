//go:build integration

package ingest

import (
	"net/http"
	"testing"
)

func UseIntegrationTransport(t testing.TB, transport http.RoundTripper) {
	t.Helper()
	previous := httpClient
	client := *previous
	client.Transport = transport
	httpClient = &client
	t.Cleanup(func() { httpClient = previous })
}
