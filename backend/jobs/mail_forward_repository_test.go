package jobs

import (
	"context"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

type stubForwardProfileLookup struct {
	profile *jobcontract.ProfileSummary
	err     error
}

func (s stubForwardProfileLookup) ProfileSummaryByID(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return s.profile, s.err
}
func (stubForwardProfileLookup) ProfileSummariesByIDs(context.Context, []string) (map[string]jobcontract.ProfileSummary, error) {
	return map[string]jobcontract.ProfileSummary{}, nil
}
func (stubForwardProfileLookup) ProfileSummaryByVerifiedEmail(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return nil, nil
}
func (stubForwardProfileLookup) ListProfileSummariesWithEmail(context.Context, string, int) ([]jobcontract.ProfileSummary, error) {
	return []jobcontract.ProfileSummary{}, nil
}
func (stubForwardProfileLookup) ListProfileIDsMatchingNameOrEmail(context.Context, string, int) ([]string, error) {
	return []string{}, nil
}
func (stubForwardProfileLookup) ListProfileIDsMatchingEmail(context.Context, string, int) ([]string, error) {
	return []string{}, nil
}

func TestVerifiedForwardEmailRequiresVerifiedNonAnonymousProfile(t *testing.T) {
	now := time.Now().UTC()
	cases := []struct {
		name    string
		profile *jobcontract.ProfileSummary
		want    string
	}{
		{name: "nil profile", profile: nil, want: ""},
		{name: "unverified email", profile: &jobcontract.ProfileSummary{Email: "User@Example.com"}, want: ""},
		{name: "anonymous verified", profile: &jobcontract.ProfileSummary{Email: "anon@example.com", IsAnonymous: true, EmailVerifiedAt: &now}, want: ""},
		{name: "verified member", profile: &jobcontract.ProfileSummary{Email: "  Ada@Example.COM ", EmailVerifiedAt: &now}, want: "ada@example.com"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := NewRepository(nil)
			r.SetProfileLookupPort(stubForwardProfileLookup{profile: tc.profile})
			got, err := r.verifiedForwardEmail(context.Background(), "prof-1")
			if err != nil {
				t.Fatalf("verifiedForwardEmail error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("verifiedForwardEmail = %q, want %q", got, tc.want)
			}
		})
	}
}
