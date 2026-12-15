package jobs

import (
	"strings"

	"github.com/LinearBits/linear-job/internal/roles"
)

// servedRoleCategory is the roleCategory a served job carries: the persisted
// classifier verdict, or the live verdict for a row the IT sweep has not
// classified yet. A non-tech verdict is never served, so it reads as "".
func servedRoleCategory(stored, title, department string) string {
	category := roles.Category(strings.TrimSpace(stored))
	if category == "" {
		category = roles.Classify(title, department)
	}
	if _, ok := roles.Parse(string(category)); !ok {
		return ""
	}
	return string(category)
}

// parseRoleCategories reads a comma-separated role filter. Every name must be
// an IT category; ok=false names the first one that is not.
func parseRoleCategories(raw string) (categories []string, bad string, ok bool) {
	seen := map[roles.Category]bool{}
	for _, value := range strings.Split(raw, ",") {
		if strings.TrimSpace(value) == "" {
			continue
		}
		category, valid := roles.Parse(value)
		if !valid {
			return nil, strings.TrimSpace(value), false
		}
		if !seen[category] {
			seen[category] = true
			categories = append(categories, string(category))
		}
	}
	return categories, "", true
}
