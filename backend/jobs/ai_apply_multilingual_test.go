package jobs

import "testing"

func TestMultilingualSensitiveQuestionGuard(t *testing.T) {
	t.Parallel()
	blocked := []struct {
		name  string
		label string
	}{
		{"spanish criminal", "¿Tienes antecedentes penales?"},
		{"french disability", "Avez-vous une situation de handicap ?"},
		{"german privacy/birth", "Bitte geben Sie Ihr Geburtsdatum an"},
		{"german union", "Sind Sie Mitglied einer Gewerkschaft?"},
		{"portuguese pregnancy", "Você está grávida ou em licença?"},
		{"italian citizenship", "Hai la cittadinanza italiana?"},
		{"dutch criminal", "Kun je een VOG of verklaring omtrent strafblad overleggen?"},
		{"uncovered japanese", "犯罪歴はありますか？"},
		{"uncovered arabic", "هل لديك إعاقة؟"},
		{"uncovered cyrillic", "Есть ли у вас судимость?"},
	}
	for _, tc := range blocked {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if !neverDraft(tc.label) {
				t.Fatalf("expected neverDraft(%q) = true", tc.label)
			}
		})
	}
	if neverDraft("Why are you interested in building distributed systems at Acme?") {
		t.Fatal("ordinary English open-ended question should remain draftable")
	}
}
