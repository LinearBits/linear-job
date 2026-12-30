package jobs

import (
	"context"
	"encoding/csv"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// MailExportRow is one apply-inbox message in the CSV export.
type MailExportRow struct {
	ReceivedAt  time.Time
	Direction   string
	From        string
	To          []string
	Subject     string
	Label       string
	Tag         string
	Archived    bool
	Application string
	Body        string
}

// csvUTF8Mark opens a CSV download so Excel reads it as UTF-8; without it
// "São Paulo" opens as "SÃ£o Paulo".
const csvUTF8Mark = "\ufeff"

// mailExportStore is optional so handler fakes need not implement it.
type mailExportStore interface {
	EachMailForExport(ctx context.Context, profileID string, fn func(MailExportRow) error) error
}

// handleExportMail downloads every apply-inbox message as CSV (deleted
// threads stay out, as they do everywhere else). Rows stream straight to the
// response as the query yields them, so a large inbox never sits in memory.
func (h *Handler) handleExportMail(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().mailExportStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "mail export is not available")
		return
	}
	var cw *csv.Writer
	started := false
	start := func() {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="apply-inbox.csv"`)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(csvUTF8Mark))
		cw = csv.NewWriter(w)
		_ = cw.Write([]string{"Received", "Direction", "From", "To", "Subject", "Category", "Tag", "Archived", "Application", "Body"})
		started = true
	}
	err := store.EachMailForExport(r.Context(), p.ID, func(row MailExportRow) error {
		if !started {
			start()
		}
		archived := ""
		if row.Archived {
			archived = "yes"
		}
		if err := cw.Write([]string{
			row.ReceivedAt.UTC().Format(mailExportTimeLayout), mailExportDirection(row.Direction), sanitizeCSVCell(row.From),
			sanitizeCSVCell(strings.Join(row.To, "; ")), sanitizeCSVCell(row.Subject), mailLabelName(row.Label), mailLabelName(row.Tag),
			archived, sanitizeCSVCell(row.Application), sanitizeCSVCell(row.Body),
		}); err != nil {
			return err
		}
		cw.Flush()
		return cw.Error()
	})
	if err != nil && !started {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "export failed")
		return
	}
	if err != nil {
		// The header is out; a cut-short file is all that can be signalled now.
		slog.WarnContext(r.Context(), "jobs: mail export stopped mid-stream", "profile", p.ID, "error", err)
		return
	}
	if !started {
		start()
	}
	cw.Flush()
}

// mailExportTimeLayout sorts as text and reads as a date in a spreadsheet,
// which an RFC 3339 "T…Z" string does not.
const mailExportTimeLayout = "2006-01-02 15:04 UTC"

// mailLabelNames are the categories as the inbox shows them. The export is
// read by people, so it carries these, never the classifier's keys.
var mailLabelNames = map[string]string{
	"interview":                "Interview invite",
	"offer":                    "Offer",
	"assessment_invite":        "Assessment invite",
	"incomplete_application":   "Incomplete application",
	"recruiter":                "Recruiter",
	"application_confirmation": "Application confirmation",
	"rejection":                "Not this time",
	"eeo_form":                 "EEO form",
	"newsletter":               "Newsletter",
	"auto_reply":               "Auto-reply",
	"other":                    "Other",
}

func mailLabelName(label string) string {
	label = strings.TrimSpace(label)
	if name, ok := mailLabelNames[label]; ok {
		return name
	}
	return strings.ReplaceAll(label, "_", " ")
}

func mailExportDirection(direction string) string {
	switch direction {
	case "inbound":
		return "Received"
	case "outbound":
		return "Sent"
	}
	return direction
}

// mailExportBatchSize bounds how many rows are buffered per keyset page so a
// slow HTTP client never pins an open PostgreSQL cursor across network I/O.
const mailExportBatchSize = 250

// EachMailForExport hands every one of the profile's messages, newest first,
// to fn one row at a time using bounded keyset batches; fn's error (or the
// request ending) stops the scan.
func (r *Repository) EachMailForExport(ctx context.Context, profileID string, fn func(MailExportRow) error) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	const baseSelect = `
select m.id, m.received_at, m.direction, m.from_address, m.to_addresses, m.subject, coalesce(m.label, ''),
       coalesce(t.user_label, ''), t.archived_at is not null,
       coalesce(concat_ws(' · ', nullif(trim(a.job_title), ''), nullif(trim(a.job_company), '')), ''),
       case when btrim(m.body_text) <> '' then m.body_text else coalesce(m.body_html, '') end
  from jobs.jobtrace_email_messages m
  join jobs.jobtrace_email_threads t on t.id = m.thread_id and t.profile_id = m.profile_id and t.deleted_at is null
  left join jobs.jobtrace_applications a on a.id = t.application_id and a.profile_id = t.profile_id
 where m.profile_id = $1`
	const firstPageSQL = baseSelect + `
 order by m.received_at desc, m.id desc
 limit $2::int`
	const nextPageSQL = baseSelect + `
   and (m.received_at, m.id) < ($2::timestamptz, $3::bigint)
 order by m.received_at desc, m.id desc
 limit $4::int`

	hasCursor := false
	var lastReceivedAt time.Time
	var lastID int64
	for {
		batch, nextReceivedAt, nextID, err := r.readMailExportBatch(ctx, firstPageSQL, nextPageSQL, pid, hasCursor, lastReceivedAt, lastID, mailExportBatchSize)
		if err != nil {
			return err
		}
		for _, row := range batch {
			if err := fn(row); err != nil {
				return err
			}
		}
		if len(batch) < mailExportBatchSize {
			return nil
		}
		hasCursor = true
		lastReceivedAt = nextReceivedAt
		lastID = nextID
	}
}
