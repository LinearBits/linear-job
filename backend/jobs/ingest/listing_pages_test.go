package ingest

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestReadListingPages(t *testing.T) {
	one := []RawJob{{ExternalID: "first"}}
	two := []RawJob{{ExternalID: "first"}, {ExternalID: "second"}}
	for _, tc := range []struct {
		name     string
		pages    []listingPage
		n        int
		complete bool
	}{
		{"full page at cap", []listingPage{{jobs: two, raw: 2, total: 3}}, 2, false},
		{"short final page", []listingPage{{jobs: two, raw: 2, total: 3}, {jobs: one, raw: 1}}, 3, true},
		{"rejected rows", []listingPage{{jobs: one, raw: 2, total: 3}, {jobs: one, raw: 1}}, 2, false},
		{"unknown total", []listingPage{{jobs: one, raw: 1, total: -1}}, 1, false},
		{"invalid rows are not an empty board", []listingPage{{raw: 1}}, 0, false},
		{"blocked second page", []listingPage{{jobs: two, raw: 2, total: 3}, {partial: true}}, 2, false},
		{"empty board with explicit total", []listingPage{{}}, 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			jobs, complete, err := readListingPages(t.Context(), len(tc.pages), 2, 0, func(offset, accepted int) (listingPage, error) {
				if offset != calls*2 || (calls > 0 && accepted != len(tc.pages[0].jobs)) {
					t.Fatalf("offset=%d accepted=%d", offset, accepted)
				}
				calls++
				return tc.pages[calls-1], nil
			})
			if err != nil || len(jobs) != tc.n || complete != tc.complete || calls != len(tc.pages) {
				t.Fatalf("calls=%d jobs=%d complete=%v err=%v", calls, len(jobs), complete, err)
			}
		})
	}
}

func TestReadListingPagesCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	jobs, complete, err := readListingPages(ctx, 2, 1, time.Hour, func(offset, accepted int) (listingPage, error) {
		cancel()
		return listingPage{jobs: []RawJob{{ExternalID: "one"}}, raw: 1, total: 2}, nil
	})
	if !errors.Is(err, context.Canceled) || complete || len(jobs) != 1 {
		t.Fatalf("jobs=%d complete=%v err=%v", len(jobs), complete, err)
	}
}
