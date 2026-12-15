package resume

import (
	"net/http"
	"sync"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const maxConcurrentResumeIntakes = 4

var resumeIntakeSlots = make(chan struct{}, maxConcurrentResumeIntakes)

// Acquire before reading multipart bodies so concurrent uploads cannot each
// allocate a 25 MiB source while waiting for the bounded parser workers.
func beginResumeIntake(w http.ResponseWriter, r *http.Request) (func(), bool) {
	if r.Context().Err() != nil {
		return nil, false
	}
	select {
	case resumeIntakeSlots <- struct{}{}:
		var once sync.Once
		return func() { once.Do(func() { <-resumeIntakeSlots }) }, true
	default:
		w.Header().Set("Retry-After", "5")
		httputil.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "The document reader is busy. Try again in a moment.", "code": "extraction_busy"})
		return nil, false
	}
}
