package resume

import (
	"testing"
	"time"
)

func TestNewShareSlug(t *testing.T) {
	seen := map[string]bool{}
	for range 50 {
		slug, err := newShareSlug()
		if err != nil || !shareSlugRe.MatchString(slug) || seen[slug] {
			t.Fatalf("slug %q err %v", slug, err)
		}
		seen[slug] = true
	}
}

func TestFirstShareViewDropsRepeats(t *testing.T) {
	now := time.Now()
	if !firstShareView("abcdefghjk", "10.0.0.1", now) {
		t.Fatal("first view not counted")
	}
	if firstShareView("abcdefghjk", "10.0.0.1", now.Add(time.Minute)) {
		t.Fatal("refresh counted")
	}
	if !firstShareView("abcdefghjk", "10.0.0.2", now) || !firstShareView("abcdefghjk", "10.0.0.1", now.Add(shareViewWindow+time.Second)) {
		t.Fatal("new visitor or later visit not counted")
	}
}
