package resume

import (
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/ttlcache"
)

func TestNewShareSlug(t *testing.T) {
	seen := map[string]bool{}
	for i := range 50 {
		name := ""
		if i%2 == 0 {
			name = "Maya Okonkwo"
		}
		slug, err := newShareSlug(name)
		if err != nil || !validShareSlug(slug) || seen[slug] || strings.HasPrefix(slug, "maya-okonkwo-") != (name != "") {
			t.Fatalf("slug %q err %v", slug, err)
		}
		seen[slug] = true
	}
	for _, bad := range []string{"short", "maya-okonkwo", "-abcdefghjk23", "Maya-abcdefghjk23", strings.Repeat("a-", 9) + "abcdefghjk23", strings.Repeat("a", 60) + "-abcdefghjk23abcdefghjk23"} {
		if validShareSlug(bad) {
			t.Errorf("%q accepted", bad)
		}
	}
}

func TestShareSlugNameReadsLikeTheName(t *testing.T) {
	for name, want := range map[string]string{
		"Zoë O'Brien": "zoe-obrien", "  Anne-Marie   St. John ": "anne-marie-st-john", "李小龙": "", "Иван Petrov": "",
		"Wolfeschlegelsteinhausen Bergerdorffwelche": "wolfeschlegelsteinhausen", "— ·": "",
	} {
		if got := shareSlugName(name); got != want {
			t.Errorf("%q: %q want %q", name, got, want)
		}
	}
}

func TestFirstShareViewDropsRepeats(t *testing.T) {
	cache := ttlcache.New[string, struct{}](maxShareViewKeys)
	now := time.Now()
	if !firstShareView(cache, "abcdefghjk", "10.0.0.1", now) {
		t.Fatal("first view not counted")
	}
	if firstShareView(cache, "abcdefghjk", "10.0.0.1", now.Add(time.Minute)) {
		t.Fatal("refresh counted")
	}
	if !firstShareView(cache, "abcdefghjk", "10.0.0.2", now) || !firstShareView(cache, "abcdefghjk", "10.0.0.1", now.Add(shareViewWindow+time.Second)) {
		t.Fatal("new visitor or later visit not counted")
	}
}
