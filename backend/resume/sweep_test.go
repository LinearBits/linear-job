package resume

import (
	"context"
	"testing"
	"time"
)

func TestRepeatSweepOutlivesAPanic(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sweeps := make(chan int)
	n := 0
	go repeatSweep(ctx, "resume.test_sweep", time.Millisecond, func(context.Context, time.Time) {
		n++
		if n == 1 {
			panic("first sweep")
		}
		select {
		case sweeps <- n:
		case <-ctx.Done():
		}
	})
	select {
	case got := <-sweeps:
		if got != 2 {
			t.Fatalf("sweep %d ran after the panic, want 2", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no sweep ran after one panicked")
	}
}
