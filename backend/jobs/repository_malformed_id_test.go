package jobs

import (
	"context"
	"testing"
)

func TestGetJobMalformedIDIsAbsence(t *testing.T) {
	repo := NewRepository(nil)
	got, err := repo.GetJob(context.Background(), "local-stripe-backend")
	if err != nil || got != nil {
		t.Fatalf("want (nil, nil), got (%v, %v)", got, err)
	}
}
