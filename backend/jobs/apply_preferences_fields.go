package jobs

import "encoding/json"

// coupledPreferenceFields are normalized together: the location names are
// derived from the places.
var coupledPreferenceFields = [][]string{{"locations", "locationPrefs"}}

// sharedPreferenceFields are the apply preferences every search role shares;
// the rest is a role's own targeting.
var sharedPreferenceFields = map[string]bool{
	"dailyCap": true, "sources": true, "excludedCompanies": true, "autopilotEnabled": true, "weeklyGoal": true,
}

// preferenceWriteFields is what a preferences PUT writes: the fields it
// sent, with their coupled fields.
func preferenceWriteFields(sent map[string]json.RawMessage) []string {
	fields := make([]string, 0, len(sent)+1)
	for key := range sent {
		if key != "updatedAt" {
			fields = append(fields, key)
		}
	}
	for _, group := range coupledPreferenceFields {
		for i, key := range group {
			if _, ok := sent[key]; ok {
				for j, other := range group {
					if _, sentToo := sent[other]; j != i && !sentToo {
						fields = append(fields, other)
					}
				}
				break
			}
		}
	}
	return fields
}

func sharedPreferenceWriteFields(fields []string) []string {
	out := make([]string, 0, len(fields))
	for _, key := range fields {
		if sharedPreferenceFields[key] {
			out = append(out, key)
		}
	}
	return out
}
