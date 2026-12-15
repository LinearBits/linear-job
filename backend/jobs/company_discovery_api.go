package jobs

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

type companyDiscoveryDTO struct {
	ID            string          `json:"id"`
	Company       string          `json:"company"`
	WebsiteURL    string          `json:"websiteUrl"`
	BoardID       string          `json:"boardId"`
	State         string          `json:"state"`
	Detail        string          `json:"detail"`
	Attempts      int             `json:"attempts"`
	Applications  int             `json:"applications"`
	Sources       []string        `json:"sources"`
	Observations  json.RawMessage `json:"observations"`
	NextAttemptAt time.Time       `json:"nextAttemptAt"`
	LastCheckedAt *time.Time      `json:"lastCheckedAt"`
	LeaseUntil    *time.Time      `json:"leaseUntil,omitempty"`
}

func (h *Handler) handleCompanyDiscoveryQueue(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, 503, "database not available")
		return
	}
	offset := 0
	if raw := r.URL.Query().Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 10000000 {
			httputil.WriteErr(w, 400, "invalid offset")
			return
		}
		offset = n
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	var total int
	if err := repo.db.Pool().QueryRow(r.Context(), `select count(*) from linear_job.jobtrace_company_discovery where ($1='' or company_name ilike '%'||$1||'%')`, query).Scan(&total); err != nil {
		httputil.LogAndWriteErr(w, err, 500, "could not count discovery queue")
		return
	}
	rows, err := repo.db.Pool().Query(r.Context(), `select d.id::text,d.company_name,d.website_url,coalesce(d.board_id::text,''),
case when d.state='running' and coalesce(d.lease_until,now())<=now() then 'retry' else d.state end,
case when d.state='running' and coalesce(d.lease_until,now())<=now() then 'Previous check lease expired' else d.last_error end,
d.attempts,(select count(*) from linear_job.jobtrace_application_discovery a where a.discovery_id=d.id)::int,d.next_attempt_at,d.last_checked_at,d.lease_until,
array(select o.source from linear_job.jobtrace_discovery_observations o where o.discovery_id=d.id order by o.source),
coalesce((select jsonb_agg(jsonb_build_object('source',o.source,'sampleUrl',o.sample_url,'lastSeenAt',o.last_seen_at) order by o.source) from linear_job.jobtrace_discovery_observations o where o.discovery_id=d.id),'[]'::jsonb)
from linear_job.jobtrace_company_discovery d
where ($1='' or d.company_name ilike '%'||$1||'%')
order by (d.state in ('needs_website','retry','unsupported')) desc,d.next_attempt_at,d.id limit 100 offset $2`, query, offset)
	if err != nil {
		httputil.LogAndWriteErr(w, err, 500, "could not load discovery queue")
		return
	}
	defer rows.Close()
	out := []companyDiscoveryDTO{}
	for rows.Next() {
		var d companyDiscoveryDTO
		if err := rows.Scan(&d.ID, &d.Company, &d.WebsiteURL, &d.BoardID, &d.State, &d.Detail, &d.Attempts, &d.Applications, &d.NextAttemptAt, &d.LastCheckedAt, &d.LeaseUntil, &d.Sources, &d.Observations); err != nil {
			httputil.LogAndWriteErr(w, err, 500, "could not read discovery queue")
			return
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		httputil.LogAndWriteErr(w, err, 500, "could not read discovery queue")
		return
	}
	httputil.WriteJSON(w, 200, map[string]any{"items": out, "total": total, "offset": offset, "limit": 100})
}
func (h *Handler) handleUpdateCompanyDiscovery(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	repo, ok := h.repo.(*Repository)
	if !ok || repo.db == nil {
		httputil.WriteErr(w, 503, "database not available")
		return
	}
	id, err := database.ParseUUID(r.PathValue("id"))
	if err != nil {
		httputil.WriteErr(w, 400, "invalid discovery id")
		return
	}
	var in struct {
		WebsiteURL *string `json:"websiteUrl"`
		Action     string  `json:"action"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in); err != nil {
		httputil.WriteErr(w, 400, "invalid request")
		return
	}
	if in.Action != "retry" && in.Action != "pause" {
		httputil.WriteErr(w, 400, "action must be retry or pause")
		return
	}
	if in.WebsiteURL != nil {
		value := strings.TrimSpace(*in.WebsiteURL)
		*in.WebsiteURL = value
		u, err := url.Parse(value)
		if value != "" && (err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || len(value) > 2000) {
			httputil.WriteErr(w, 400, "enter a public http or https company careers URL")
			return
		}
	}
	state := "queued"
	if in.Action == "pause" {
		state = "paused"
		in.WebsiteURL = nil
	}
	tag, err := repo.db.Pool().Exec(r.Context(), `update linear_job.jobtrace_company_discovery
set state=$2,manual_requested=($2='queued'),website_url=coalesce($3::text,website_url),
board_id=case when $3::text is not null and $3<>website_url then null else board_id end,
attempts=0,next_attempt_at=now(),lease_until=null,claim_token=null,last_error='',updated_at=now()
where id=$1 and (lease_until is null or lease_until<now())`, id, state, in.WebsiteURL)
	if err != nil {
		httputil.LogAndWriteErr(w, err, 500, "could not update discovery")
		return
	}
	if tag.RowsAffected() == 0 {
		httputil.WriteErr(w, 409, "discovery is running or no longer exists")
		return
	}
	httputil.WriteJSON(w, 200, map[string]bool{"ok": true})
}
