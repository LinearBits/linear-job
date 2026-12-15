package privacy

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestMemberExportsCoverColumnsWithoutCredentials(t *testing.T) {
	pool := openPrivacyTestPool(t)
	ctx := context.Background()
	exclusions := map[string][]string{
		"jobtrace_applicant_profile": nil,
		"jobtrace_applications":      {"resume_id", "resume_variant_id", "cover_letter_id", "kit_ready", "capture_payload", "detection_payload", "last_client_event_id", "role_id", "interview_session_id", "erp_job_application_id", "last_extension_token_id"},
		"jobtrace_contacts":          {"id", "company_id"},
		"jobtrace_ai_apply_settings": {"site_password_enc", "needs_you_digest_at"},
		"jobtrace_answers":           nil,
		"jobtrace_device_notes":      nil,
		"jobtrace_email_threads":     nil,
		"jobtrace_email_messages":    {"provider_id", "raw_payload"},
		"jobtrace_extension_tokens":  {"token_hash", "token_prefix", "replaced_by"},
	}
	for _, query := range exportQueries {
		table := strings.TrimPrefix(query.Table, "linear_job.")
		excluded, check := exclusions[table]
		if !check {
			continue
		}
		delete(exclusions, table)
		var columns []string
		if err := pool.QueryRow(ctx, `select array_agg(column_name::text)
			from information_schema.columns where table_schema = 'linear_job' and table_name = $1`, table).Scan(&columns); err != nil {
			t.Fatal(err)
		}
		rows, err := pool.Query(ctx, query.SQL, uuid.New())
		if err != nil {
			t.Fatal(err)
		}
		exported := map[string]bool{}
		for _, field := range rows.FieldDescriptions() {
			exported[field.Name] = true
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		for _, col := range columns {
			want := col != "profile_id" && !slices.Contains(excluded, col)
			if exported[col] != want {
				t.Errorf("%s.%s exported = %t, want %t", table, col, exported[col], want)
			}
		}
	}
	for table := range exclusions {
		t.Errorf("missing export for %s", table)
	}
}

func TestRetentionOnlyTrimsFinishedRecords(t *testing.T) {
	pool := openPrivacyTestPool(t)
	ctx := context.Background()
	for _, tc := range []struct {
		name, columns string
		days          int
	}{
		{"jobs_notification_email_outbox", "delivered_at dead_lettered_at suppressed_at", 90},
		{"email_forward_outbox", "delivered_at", 90},
		{"resend_webhook_events", "processed_at", 30},
		{"extension_tokens", "expires_at revoked_at", 30},
		{"read_notifications", "read_at", 180},
	} {
		i := slices.IndexFunc(retention, func(r jobcontract.RetentionRule) bool { return r.Name == tc.name })
		if i < 0 || retention[i].Window != time.Duration(tc.days)*24*time.Hour {
			t.Errorf("%s missing %d-day rule", tc.name, tc.days)
			continue
		}
		rule := retention[i]
		if _, err := pool.Exec(ctx, "select 1 from "+rule.Table+" where "+rule.Where+" limit 0", time.Now()); err != nil {
			t.Fatal(err)
		}
		for _, col := range strings.Fields(tc.columns) {
			var matches int
			err := pool.QueryRow(ctx, "select count(*) from (select (jsonb_populate_record(null::"+rule.Table+
				", jsonb_build_object($2::text, stamp))).* from (values (now() - interval '1 day'), (now()), (null)) v(stamp)) t where "+rule.Where,
				time.Now().Add(-time.Hour), col).Scan(&matches)
			if err != nil || matches != 1 {
				t.Errorf("%s.%s matched %d rows, want one old record, err=%v", rule.Table, col, matches, err)
			}
		}
	}
}

// Every export query runs against the migrated schema, so a renamed or
// dropped column fails here rather than in a member's account export.
func TestEveryExportQueryRunsAgainstTheSchema(t *testing.T) {
	pool := openPrivacyTestPool(t)
	ctx := context.Background()
	profile := uuid.New()
	for _, query := range exportQueries {
		rows, err := pool.Query(ctx, query.SQL, profile)
		if err != nil {
			t.Errorf("%s: %v", query.Key, err)
			continue
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			t.Errorf("%s: %v", query.Key, err)
		}
	}
}
