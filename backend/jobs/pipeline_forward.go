package jobs

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

type ForwardedApplication = applymail.ForwardedApplication

func (r *Repository) ImportForwardedApplication(ctx context.Context, profileID, threadID string, sourceMessageID int64, candidate ForwardedApplication) (string, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err = tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended($1,0))`, profileID+"|forwarded-application"); err != nil {
		return "", err
	}
	canonicalURL := jobparse.CanonicalizeApplyURL(candidate.URL)
	catalogID := forwardedCatalogJobID(candidate.URL)
	var id string
	err = tx.QueryRow(ctx, `select application_id::text from linear_job.jobtrace_forwarded_applications where profile_id=$1::uuid and fingerprint=$2`, profileID, candidate.Fingerprint).Scan(&id)
	if err != nil && !database.IsNoRows(err) {
		return "", err
	}
	if id == "" && candidate.URL != "" {
		err = tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_applications where profile_id=$1::uuid and (canonical_url=$2 or source_url=$2 or canonical_url=$3) order by created_at limit 1`, profileID, candidate.URL, canonicalURL).Scan(&id)
		if err != nil && !database.IsNoRows(err) {
			return "", err
		}
	}
	if id == "" {
		var jobID *string
		title, company, location, description := candidate.Title, candidate.Company, "", ""
		if candidate.URL != "" {
			var matchedID, matchedTitle, matchedCompany string
			err = tx.QueryRow(ctx, `select j.id::text,j.title,c.name,j.location,j.description from linear_job.jobtrace_jobs j join linear_job.jobtrace_companies c on c.id=j.company_id where not j.hidden and (j.owner_profile_id is null or j.owner_profile_id=$1::uuid) and (j.canonical_apply_url=$3 or j.apply_url=$2 or j.id=nullif($4,'')::uuid) order by (j.status='active') desc,j.last_seen_at desc limit 1`, profileID, candidate.URL, canonicalURL, catalogID).Scan(&matchedID, &matchedTitle, &matchedCompany, &location, &description)
			if err != nil && !database.IsNoRows(err) {
				return "", err
			}
			if err == nil {
				jobID = &matchedID
				title = matchedTitle
				company = matchedCompany
			}
			if jobID != nil {
				err = tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_applications where profile_id=$1::uuid and job_id=$2::uuid`, profileID, *jobID).Scan(&id)
				if err != nil && !database.IsNoRows(err) {
					return "", err
				}
			}
		}
		if id == "" {
			payload, _ := json.Marshal(map[string]any{"source": "forwarded_email", "forwardedEmail": map[string]any{"sender": candidate.Sender, "subject": candidate.Subject, "date": candidate.Date, "messageId": sourceMessageID}, "location": location, "description": description, "forwardedMessageId": sourceMessageID, "originalSender": candidate.Sender, "originalSubject": candidate.Subject, "originalDate": candidate.Date})
			notes := "Tentative — forwarded recruiter email; review details and confirm the actual application date.\nOriginal sender: " + candidate.Sender + "\nOriginal subject: " + candidate.Subject + "\nOriginal date: " + candidate.Date
			err = tx.QueryRow(ctx, `insert into linear_job.jobtrace_applications(profile_id,job_id,status,job_title,job_company,source_url,canonical_url,capture_payload,notes,apply_method) values($1::uuid,$2::uuid,'tentative',$3,$4,$5,$5,$6,$7,'manual') returning id::text`, profileID, jobID, title, company, candidate.URL, payload, notes).Scan(&id)
			if err != nil {
				return "", err
			}
			if _, err = tx.Exec(ctx, `insert into linear_job.jobtrace_application_events(application_id,profile_id,kind,note) values($1::uuid,$2::uuid,'email','Tentative entry extracted from forwarded mail. Original headers are unverified; owner review required.')`, id, profileID); err != nil {
				return "", err
			}
		}
	}
	if _, err = tx.Exec(ctx, `insert into linear_job.jobtrace_forwarded_applications(profile_id,fingerprint,application_id) values($1::uuid,$2,$3::uuid) on conflict do nothing`, profileID, candidate.Fingerprint, id); err != nil {
		return "", err
	}
	if _, err = tx.Exec(ctx, `update linear_job.jobtrace_email_threads set application_id=$3::uuid,job_id=(select job_id from linear_job.jobtrace_applications where id=$3::uuid and profile_id=$2::uuid) where id=$1::uuid and profile_id=$2::uuid and application_id is null`, threadID, profileID, id); err != nil {
		return "", err
	}
	if err = tx.Commit(ctx); err != nil {
		return "", err
	}
	return id, nil
}

func forwardedCatalogJobID(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host != "linearbits.com" && host != "www.linearbits.com" {
		return ""
	}
	if !strings.HasPrefix(u.Path, "/jobs") {
		return ""
	}
	candidates := []string{u.Query().Get("job")}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) > 1 {
		candidates = append(candidates, parts[len(parts)-1])
	}
	for _, id := range candidates {
		if _, ok := database.ResourceUUID(id); ok {
			return id
		}
	}
	return ""
}
