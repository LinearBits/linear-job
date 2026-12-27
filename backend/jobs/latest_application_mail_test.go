package jobs

import (
	"context"
	"strings"
	"testing"
	"unicode/utf8"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

// The follow-up writer reads the newest message on an application's threads:
// its subject, direction and a whitespace-collapsed 400-character preview.
func TestLatestApplicationMailReadsOnlyTheNewestMessageIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	const profileID = "e8d00000-0000-4000-8000-0000000000a1"
	cleanup := func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `insert into identity.users (id, email) values ($1::uuid, 'latest-mail@example.test')`, profileID); err != nil {
		t.Fatal(err)
	}
	var appID, threadID string
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
		values ($1::uuid, 'applied', 'Platform Engineer', 'Globex') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_email_threads (profile_id, application_id, subject, counterpart)
		values ($1::uuid, $2::uuid, 'Interview', 'hr@globex.test') returning id::text`, profileID, appID).Scan(&threadID); err != nil {
		t.Fatal(err)
	}
	long := "Thanks   for\n\n applying. " + strings.Repeat("We will be in touch soon. ", 400)
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_email_messages (thread_id, profile_id, direction, from_address, to_addresses, subject, body_text, received_at) values
		($1::uuid, $2::uuid, 'outbound', 'me@careers.test', '{hr@globex.test}', 'Following up', 'Older note', now() - interval '2 days'),
		($1::uuid, $2::uuid, 'inbound', 'hr@globex.test', '{me@careers.test}', 'Re: Following up', $3, now() - interval '1 hour')`,
		threadID, profileID, long); err != nil {
		t.Fatal(err)
	}
	subject, preview, direction, _, found, err := NewRepository(db).LatestApplicationMail(ctx, profileID, appID)
	if err != nil || !found {
		t.Fatalf("LatestApplicationMail = found %v, err %v", found, err)
	}
	if subject != "Re: Following up" || direction != "inbound" {
		t.Fatalf("got %q (%s), want the newest inbound reply", subject, direction)
	}
	if !strings.HasPrefix(preview, "Thanks for applying. We will") || utf8.RuneCountInString(preview) != 400 {
		t.Fatalf("preview = %q (%d runes), want the collapsed first 400 characters", preview, utf8.RuneCountInString(preview))
	}
}
