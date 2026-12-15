package jobs

import (
	"fmt"
	"sync"
	"testing"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func TestNewRepository(t *testing.T) {
	repo := NewRepository(nil)
	if repo == nil {
		t.Errorf("expected non-nil repository")
	}
}

// Public company-profile reads start the board resolve; a burst of views must
// share one resolve per board and stay within the slot cap.
func TestStartBoardResolveIsBoundedAndDeduplicated(t *testing.T) {
	release := make(chan struct{})
	var started sync.WaitGroup
	var mu sync.Mutex
	ran := map[string]int{}
	resolve := func(id string) func() {
		return func() {
			mu.Lock()
			ran[id]++
			mu.Unlock()
			started.Done()
			<-release
		}
	}
	started.Add(1)
	if !startBoardResolve("board-a", resolve("board-a")) {
		t.Fatal("first resolve for a board must start")
	}
	for i := 0; i < 50; i++ {
		if startBoardResolve("board-a", resolve("board-a")) {
			t.Fatal("a board already resolving must not start a second resolve")
		}
	}
	slots := cap(boardResolveSlots)
	started.Add(slots - 1)
	accepted := 1
	for i := 0; i < 100; i++ {
		if startBoardResolve(fmt.Sprintf("board-%d", i), resolve(fmt.Sprintf("board-%d", i))) {
			accepted++
		}
	}
	if accepted != slots {
		t.Fatalf("accepted %d concurrent resolves, want the %d-slot cap", accepted, slots)
	}
	started.Wait()
	close(release)
	mu.Lock()
	defer mu.Unlock()
	if ran["board-a"] != 1 {
		t.Fatalf("board-a resolved %d times, want 1", ran["board-a"])
	}
}

func BenchmarkFacetCountParams(b *testing.B) {
	base := postgres.CountJobtraceJobsParams{
		Column1:  "active",
		Column5:  "greenhouse",
		Column12: []string{"go", "typescript"},
		Column16: "US",
		Column31: []string{"backend"},
	}
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, err := facetCountParams[postgres.FacetCountJobtraceSourcesParams](base); err != nil {
			b.Fatal(err)
		}
	}
}
