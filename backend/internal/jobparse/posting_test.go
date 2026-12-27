package jobparse

import "testing"

func TestInferRemote(t *testing.T) {
	for location, want := range map[string]bool{
		"Remote - US":            true,
		"Anywhere":               true,
		"Berlin (not remote)":    false,
		"Austin, TX, no remote":  false,
		"Non-remote, London, UK": false,
		"Austin, TX":             false,
	} {
		if got := InferRemote(location); got != want {
			t.Errorf("InferRemote(%q) = %v, want %v", location, got, want)
		}
	}
}
