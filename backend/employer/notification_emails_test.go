package employer

import (
	"context"
	"testing"
)

func TestCandidateEmailDisabledWithoutProvider(t *testing.T) {
	repository := &Repository{}
	queued, err := repository.enqueueCandidateNotificationEmail(
		context.Background(),
		nil,
		"11111111-1111-4111-8111-111111111111",
		"reply",
		"message:1",
		"Subject",
		"Body",
		nil,
	)
	if err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	if queued {
		t.Fatal("email was queued without an available provider")
	}
}
