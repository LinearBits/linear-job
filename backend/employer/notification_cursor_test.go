package employer

import "testing"

func TestNotificationCursorQuietKindDoesNotHoldOthers(t *testing.T) {
	quiet := true
	disposition := func(e NotificationEvent) notificationDisposition {
		if e.Kind == "reply" && quiet {
			return notificationDefer
		}
		return notificationDeliver
	}
	listed := []NotificationEvent{
		{ID: 1, Scope: "candidate", Kind: "stage"},
		{ID: 2, Scope: "candidate", Kind: "reply"},
		{ID: 3, Scope: "candidate", Kind: "interview"},
	}
	var c notificationCursor
	ready, deferred := c.take(listed, 3, 0, disposition)
	if len(ready) != 2 || ready[1].ID != 3 || deferred != 1 || c.candidateAfter != 1 {
		t.Fatalf("first poll ready=%v deferred=%d cursor=%d", ready, deferred, c.candidateAfter)
	}

	ready, _ = c.take(listed[1:], 3, 0, disposition)
	if len(ready) != 0 || c.candidateAfter != 1 {
		t.Fatalf("still quiet: ready=%v cursor=%d, want nothing resent", ready, c.candidateAfter)
	}

	quiet = false
	ready, deferred = c.take(listed[1:], 3, 0, disposition)
	if len(ready) != 1 || ready[0].ID != 2 || deferred != 0 || c.candidateAfter != 3 || len(c.sent) != 0 {
		t.Fatalf("after quiet hours ready=%v cursor=%d sent=%v", ready, c.candidateAfter, c.sent)
	}
}
