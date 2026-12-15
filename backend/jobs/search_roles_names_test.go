package jobs

import (
	"strings"
	"testing"
)

func TestNormalizeRoleNameSaysWhatIsWrong(t *testing.T) {
	cases := []struct {
		in, want, problem string
	}{
		{in: "  Data   engineer ", want: "Data engineer"},
		{in: "Rôle numéro 1", want: "Rôle numéro 1"},
		// A blank name used to answer "name the role in 60 characters or fewer".
		{in: "   ", problem: msgRoleNameMissing},
		{in: strings.Repeat("x", maxSearchRoleName+1), problem: msgRoleNameTooLong},
		{in: strings.Repeat("é", maxSearchRoleName), want: strings.Repeat("é", maxSearchRoleName)},
	}
	for _, tc := range cases {
		got, problem := normalizeRoleName(tc.in)
		if got != tc.want || problem != tc.problem {
			t.Errorf("normalizeRoleName(%q) = %q, %q; want %q, %q", tc.in, got, problem, tc.want, tc.problem)
		}
	}
	for _, msg := range []string{msgRoleNameMissing, msgRoleNameTooLong, msgRoleLimit, msgRoleNameTaken} {
		if msg == "" || strings.ToUpper(msg[:1]) != msg[:1] || !strings.HasSuffix(msg, ".") {
			t.Errorf("message %q should be a plain sentence", msg)
		}
	}
}
