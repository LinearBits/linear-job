package jobs

import (
	"net/http"
	"strings"
	"testing"
)

func TestAdminOutboxSuppressionAndStateQueryContracts(t *testing.T) {
	if status, msg, handled := outboxRetryErrorStatus(errAdminOutboxSuppressed); !handled || status != http.StatusConflict || !strings.Contains(msg, "suppressed") {
		t.Fatalf("suppressed retry status = (%d, %q, %v), want 409 conflict", status, msg, handled)
	}
	if status, _, handled := outboxRetryErrorStatus(errAdminNotFound); !handled || status != http.StatusNotFound {
		t.Fatalf("not found retry status = (%d, %v), want 404", status, handled)
	}
	for _, s := range []string{"", "dead_lettered", "suppressed", "retrying", "needs_review"} {
		if !validAdminOutboxState(s) {
			t.Fatalf("expected state %q to be accepted", s)
		}
	}
	if validAdminOutboxState("bogus") {
		t.Fatal("bogus outbox state should be rejected")
	}

	notif := outboxDeadLetterQueries[outboxNotification]
	if !strings.Contains(notif.from, "suppressed_at is not null") || !strings.Contains(notif.columns, "'suppressed'") {
		t.Fatalf("notification query must include and label suppressed rows: %+v", notif)
	}
}
