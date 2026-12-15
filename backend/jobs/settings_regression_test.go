//go:build integration

package jobs

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSettingsMailExportIncludesOlderHistoryAndFullBodies(t *testing.T) {
	mux, h, owner, cleanup := newConnectedAppsMux(t)
	defer cleanup()
	ctx := context.Background()
	repo := h.repo.(*Repository)
	add := func(subject, plain, html string) string {
		t.Helper()
		thread, _, err := repo.AppendEmailMessage(ctx, owner, nil, nil, "hr@example.test", subject, "inbound", uuid.NewString(), "hr@example.test", []string{"apply@example.test"}, plain, html, json.RawMessage(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		return thread.ID
	}
	html := "<p>Meet on Tuesday</p>"
	textBody := strings.Repeat("x", 32000) + " Interview details at the end."
	thread := add("HTML interview", "", html)
	add("Long interview", textBody, "")
	if _, err := repo.db.Pool().Exec(ctx, `insert into linear_job.jobtrace_email_messages(thread_id,profile_id,direction,subject,received_at)
		select $1,$2,'inbound','Historical message '||n, now()-n*interval '1 minute' from generate_series(1,20001) n`, thread, owner); err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/export", nil))
	rows, err := csv.NewReader(res.Body).ReadAll()
	if err != nil || res.Code != http.StatusOK || len(rows) != 20004 {
		t.Fatalf("CSV status %d, rows %d, error %v", res.Code, len(rows), err)
	}
	if rows[1][4] != "Long interview" || rows[1][9] != textBody || rows[2][4] != "HTML interview" || rows[2][9] != html || rows[len(rows)-1][4] != "Historical message 20001" {
		t.Fatal("the export omitted a full body or the oldest message")
	}
}

func TestSettingsTelegramRetriesAndIncludesWaitingMatches(t *testing.T) {
	_, h, owner, cleanup := newConnectedAppsMux(t)
	defer cleanup()
	ctx := context.Background()
	repo := h.repo.(*Repository)
	pool := repo.db.Pool()
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_telegram_links(profile_id,chat_id,daily_summary,summary_hour) values($1,12345,true,8)`, owner); err != nil {
		t.Fatal(err)
	}
	board := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values($1,'Settings Fixture',$2,'greenhouse',$2)`, board, board); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id = $1`, board)
	var job string
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_jobs(company_id,external_id,title,role_category,status,posted_at,first_seen_at)
		values($1,'fixture','Backend Engineer','backend','active',now(),now()) returning id::text`, board).Scan(&job); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_applications(profile_id,job_id,status,job_title,job_company,created_at,updated_at)
		values($1,$2,'saved','Backend Engineer','Settings Fixture',now()-interval '1 day',now()-interval '1 day')`, owner, job); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_applications(profile_id,status,job_title,job_company)
		select $1,'saved','Manual application '||n,'Settings Fixture' from generate_series(1,100) n`, owner); err != nil {
		t.Fatal(err)
	}
	var attempts atomic.Int32
	var message atomic.Value
	local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		var payload struct{ Text string }
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		message.Store(payload.Text)
		w.WriteHeader(http.StatusOK)
	}))
	defer local.Close()
	bot := &telegramBot{base: local.URL, token: "fixture", client: local.Client()}
	now := time.Date(2026, time.November, 20, 8, 0, 0, 0, time.UTC)
	for _, delay := range []time.Duration{0, 10 * time.Minute, 20 * time.Minute} {
		RunTelegramSummaries(ctx, h, bot, repo, now.Add(delay))
	}
	text, _ := message.Load().(string)
	if attempts.Load() != 2 || !strings.Contains(text, "1 match waiting for you") {
		t.Fatalf("summary after retry: requests=%d, message=%q", attempts.Load(), text)
	}
}
