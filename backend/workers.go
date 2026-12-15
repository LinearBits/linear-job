package jobhub

import "context"

// StartWorkers hands every Jobs background loop (see Workers) to the host's
// supervised runner: the transactional ones always, the ingest ones only with
// JOBS_INGEST_ENABLED. Each pass stands down while the `jobs` flag is off.
func (h *Hub) StartWorkers(_ context.Context, run func(name string, fn func(ctx context.Context))) {
	for _, worker := range h.Workers() {
		run(worker.Name, worker.Run)
	}
}
