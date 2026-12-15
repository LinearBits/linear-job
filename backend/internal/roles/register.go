package roles

import "github.com/LinearBits/linear-bits/shared/jobcontract"

// The host checks the featured roles an operator picks in the Jobs site
// config against the categories the board serves.
func init() {
	ids := make([]string, 0, len(ITCategories))
	for _, category := range ITCategories {
		ids = append(ids, string(category))
	}
	jobcontract.RegisterRoleCategories(ids)
}
