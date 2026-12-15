package ingest

import (
	"sync"
	"time"
)

// LoopStatus is a snapshot of a background poll loop's liveness.
type LoopStatus struct {
	Label       string     `json:"label"`
	LastRunAt   *time.Time `json:"lastRunAt"`
	Runs        int        `json:"runs"`
	IntervalSec int        `json:"intervalSec"`
	Running     bool       `json:"running"`
}

var (
	workerMu     sync.Mutex
	workerStatus = map[string]*LoopStatus{}
)

func loopStatusFor(label string) *LoopStatus {
	s := workerStatus[label]
	if s == nil {
		s = &LoopStatus{Label: label}
		workerStatus[label] = s
	}
	return s
}

func setLoopInterval(label string, interval time.Duration) {
	workerMu.Lock()
	defer workerMu.Unlock()
	loopStatusFor(label).IntervalSec = int(interval / time.Second)
}

func markLoopStart(label string) {
	workerMu.Lock()
	defer workerMu.Unlock()
	loopStatusFor(label).Running = true
}

func markLoopEnd(label string) {
	workerMu.Lock()
	defer workerMu.Unlock()
	s := loopStatusFor(label)
	now := time.Now()
	s.LastRunAt = &now
	s.Runs++
	s.Running = false
}

// WorkerStatus returns a snapshot of every background poll loop.
func WorkerStatus() []LoopStatus {
	workerMu.Lock()
	defer workerMu.Unlock()
	out := make([]LoopStatus, 0, len(workerStatus))
	for _, s := range workerStatus {
		out = append(out, *s)
	}
	return out
}
