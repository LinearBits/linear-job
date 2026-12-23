package jobs

import (
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Repository wraps the sqlc queries and database access for the user-owned
// Jobs Career OS (applications, résumés, apply inbox, assisted AI Apply,
// interviews, offers, contacts, and direct employer integrations).
type Repository struct {
	db *database.DB
}

// NewRepository constructs a Repository backed by db.
func NewRepository(db *database.DB) *Repository { return &Repository{db: db} }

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
