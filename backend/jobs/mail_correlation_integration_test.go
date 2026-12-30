package jobs

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestNormalizeMailSubject(t *testing.T) {
	cases := map[string]string{
		"Re: Staff Engineer chat":          "staff engineer chat",
		"RE: re: Fwd:  Staff   Engineer":   "staff engineer",
		"AW: Ihre Bewerbung":               "ihre bewerbung",
		"Re[2]: Interview":                 "interview",
		"Staff Engineer chat":              "staff engineer chat",
		"  ":                               "",
		"Rebuild: the plan (not a prefix)": "rebuild: the plan (not a prefix)",
		"Fw:Offer letter":                  "offer letter",
	}
	for in, want := range cases {
		if got := normalizeMailSubject(in); got != want {
			t.Errorf("normalizeMailSubject(%q) = %q, want %q", in, got, want)
		}
	}
}

// An inbound reply finds its conversation by a quoted Message-ID of an earlier
// inbound mail, or, quoting nothing we know, by sender + subject.
func TestEmailThreadCorrelation(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, otherID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherID} {
		if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, profileID, otherID)
		for _, id := range []string{profileID, otherID} {
			_, _ = pool.Exec(bg, `delete from identity.users where id = $1::uuid`, id)
		}
	}()
	repo := NewRepository(db)

	inbound, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "dana@umbrella.io", "Opportunity at Umbrella",
		"inbound", "resend-in-1", "dana@umbrella.io", []string{"me@careers.test"}, "Hi", "",
		json.RawMessage(`{"message_id":"<abc-123@mail.umbrella.io>"}`))
	if err != nil {
		t.Fatal(err)
	}
	sent, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "dana@umbrella.io", "Re: Staff Engineer chat",
		"outbound", "resend-out-1", "me@careers.test", []string{"dana@umbrella.io"}, "Hello Dana", "", nil)
	if err != nil {
		t.Fatal(err)
	}

	// A quoted Message-ID of the employer's own earlier mail (brackets stripped,
	// as the webhook parses them).
	got, err := repo.FindEmailThreadByMessageIDs(ctx, profileID, []string{"abc-123@mail.umbrella.io"})
	if err != nil || got == nil || got.ID != inbound.ID {
		t.Fatalf("by inbound Message-ID: got %+v err %v, want %s", got, err, inbound.ID)
	}
	// Our own outbound mail is still found by its provider id.
	got, err = repo.FindEmailThreadByMessageIDs(ctx, profileID, []string{"resend-out-1"})
	if err != nil || got == nil || got.ID != sent.ID {
		t.Fatalf("by provider id: got %+v err %v, want %s", got, err, sent.ID)
	}
	// Another profile never sees these threads.
	if got, _ := repo.FindEmailThreadByMessageIDs(ctx, otherID, []string{"abc-123@mail.umbrella.io"}); got != nil {
		t.Fatalf("other profile matched %s", got.ID)
	}

	// Subject fallback: same sender, prefixes aside.
	got, err = repo.FindEmailThreadBySubject(ctx, profileID, "Dana@Umbrella.io", "RE: Re: staff  engineer CHAT")
	if err != nil || got == nil || got.ID != sent.ID {
		t.Fatalf("by subject: got %+v err %v, want %s", got, err, sent.ID)
	}
	// A different sender or a different subject is a different conversation.
	if got, _ := repo.FindEmailThreadBySubject(ctx, profileID, "noreply@umbrella.io", "Re: Staff Engineer chat"); got != nil {
		t.Fatalf("other sender matched %s", got.ID)
	}
	if got, _ := repo.FindEmailThreadBySubject(ctx, profileID, "dana@umbrella.io", "Re: Offer"); got != nil {
		t.Fatalf("other subject matched %s", got.ID)
	}
	// Only a reply joins: a fresh mail with the same subject starts its own thread.
	if got, _ := repo.FindEmailThreadBySubject(ctx, profileID, "dana@umbrella.io", "Staff Engineer chat"); got != nil {
		t.Fatalf("non-reply subject matched %s", got.ID)
	}
	// A shared ATS no-reply sender's generic subject never joins another
	// company's thread, even one holding mail the candidate sent.
	ats, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "no-reply@ats.example", "Interview invitation",
		"inbound", "resend-in-ats", "no-reply@ats.example", []string{"me@careers.test"}, "Company A", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.AppendEmailMessageToThread(ctx, ats.ID, profileID, "Re: Interview invitation", "outbound", "resend-out-ats",
		"me@careers.test", []string{"no-reply@ats.example"}, "Tuesday works", "", nil); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.FindEmailThreadBySubject(ctx, profileID, "no-reply@ats.example", "Re: Interview invitation"); got != nil {
		t.Fatalf("no-reply sender matched %s", got.ID)
	}
	// A thread with no mail from the candidate is not a conversation they started.
	if got, _ := repo.FindEmailThreadBySubject(ctx, profileID, "dana@umbrella.io", "Re: Opportunity at Umbrella"); got != nil {
		t.Fatalf("inbound-only thread matched %s", got.ID)
	}
	// Trash is not a conversation to join.
	if _, err := repo.SetEmailThreadDeleted(ctx, profileID, sent.ID, true); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.FindEmailThreadBySubject(ctx, profileID, "dana@umbrella.io", "Re: Staff Engineer chat"); got != nil {
		t.Fatalf("trashed thread matched %s", got.ID)
	}
}
