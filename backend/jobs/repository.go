package jobs

import (
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Repository wraps the sqlc queries and database access for the user-owned
// Jobs Career OS (applications, résumés, apply inbox, assisted AI Apply,
// interviews, offers, contacts, and direct employer integrations).
type Repository struct {
	db            *database.DB
	profileLookup jobcontract.ProfileLookupPort
	learning      jobcontract.LearningEvidenceReader
	files         jobcontract.FileStore
}

// NewRepository constructs a Repository backed by db.
func NewRepository(db *database.DB) *Repository { return &Repository{db: db} }

// SetFileStore wires shared object storage for applicant photos.
func (r *Repository) SetFileStore(store jobcontract.FileStore) {
	if r != nil {
		r.files = store
	}
}

func (r *Repository) SetProfileLookup(p jobcontract.ProfileLookup) {
	if r != nil {
		r.profileLookup = p
	}
}

func (r *Repository) SetProfileLookupPort(p jobcontract.ProfileLookupPort) {
	if r != nil {
		r.profileLookup = p
	}
}

func (r *Repository) SetLearningEvidenceReader(l jobcontract.LearningEvidenceReader) {
	if r != nil {
		r.learning = l
	}
}

type dbHealthChecker interface {
	hasDB() bool
}

func (r *Repository) hasDB() bool { return r != nil && r.db != nil }

func storeHasDB(repo Store) bool {
	if repo == nil {
		return false
	}
	checker, ok := repo.(dbHealthChecker)
	return ok && checker.hasDB()
}
