package jobs

import (
	"crypto/rand"
	"encoding/hex"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func emailThreadFromRow(id, applicationID, jobID, subject, counterpart string, last, created pgtype.Timestamptz) EmailThread {
	return EmailThread{
		ID:            id,
		ApplicationID: applicationID,
		JobID:         jobID,
		Subject:       subject,
		Counterpart:   counterpart,
		LastMessageAt: database.PgTimestamptzTime(last),
		CreatedAt:     database.PgTimestamptzTime(created),
	}
}

func pgReadAt(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	v := t.Time
	return &v
}

func newApplyInboxLocalPart(name, email string) (string, error) {
	stem := applyInboxNameStem(name)
	if stem == "" {
		local, _, _ := strings.Cut(email, "@")
		local, _, _ = strings.Cut(local, "+")
		stem = applyInboxNameStem(local)
	}
	if stem == "" {
		stem = "applicant"
	}
	var b [4]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return stem + "." + hex.EncodeToString(b[:]), nil
}

func applyInboxNameStem(value string) string {
	var out strings.Builder
	separator := false
	for _, r := range strings.ToLower(strings.TrimSpace(value)) {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			if separator && out.Len() > 0 && out.Len() < 23 {
				out.WriteByte('.')
			}
			separator = false
			if out.Len() >= 24 {
				break
			}
			out.WriteRune(r)
		} else {
			separator = true
		}
	}
	return out.String()
}
