package jobhub

import "context"

// ExportProfileData satisfies the host's Jobs runtime contract. Every Jobs
// section of the account export is a query in the privacy plan
// (privacy/export.go), which the host runs itself, so there is nothing to add.
func (h *Hub) ExportProfileData(context.Context, string) (map[string]any, error) {
	return map[string]any{}, nil
}
