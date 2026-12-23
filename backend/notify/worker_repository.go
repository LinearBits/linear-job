package notify

import (
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// NewWorkerWithDB builds a Worker backed by db's Postgres pool.
func NewWorkerWithDB(db *database.DB, sender Sender, profiles jobcontract.ProfileLookup) *Worker {
	if db == nil {
		return nil
	}
	return NewWorker(db.Pool(), sender, profiles)
}
