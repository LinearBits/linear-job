package employer

import (
	"errors"
	"testing"
)

func TestValidateCandidateReplyReplay(t *testing.T) {
	existing := Message{
		SenderProfileID: "11111111-1111-4111-8111-111111111111",
		Body:            "Thank you.",
	}
	if err := validateCandidateReplyReplay(
		existing,
		"11111111-1111-4111-8111-111111111111",
		"Thank you.",
	); err != nil {
		t.Fatalf("exact replay: %v", err)
	}
	for name, test := range map[string][2]string{
		"different body": {
			"11111111-1111-4111-8111-111111111111",
			"Different.",
		},
		"different candidate": {
			"22222222-2222-4222-8222-222222222222",
			"Thank you.",
		},
	} {
		t.Run(name, func(t *testing.T) {
			if err := validateCandidateReplyReplay(existing, test[0], test[1]); !errors.Is(err, ErrIdempotencyConflict) {
				t.Fatalf("error = %v, want %v", err, ErrIdempotencyConflict)
			}
		})
	}
}

func TestValidateEmployerReplyReplay(t *testing.T) {
	existing := Message{
		SenderProfileID: "11111111-1111-4111-8111-111111111111",
		Body:            "We would like to continue.",
	}
	if err := validateEmployerReplyReplay(
		existing,
		"11111111-1111-4111-8111-111111111111",
		"We would like to continue.",
	); err != nil {
		t.Fatalf("exact replay: %v", err)
	}
	for name, test := range map[string][2]string{
		"different body": {
			"11111111-1111-4111-8111-111111111111",
			"Different.",
		},
		"different sender": {
			"22222222-2222-4222-8222-222222222222",
			"We would like to continue.",
		},
	} {
		t.Run(name, func(t *testing.T) {
			if err := validateEmployerReplyReplay(existing, test[0], test[1]); !errors.Is(err, ErrIdempotencyConflict) {
				t.Fatalf("error = %v, want %v", err, ErrIdempotencyConflict)
			}
		})
	}
}
