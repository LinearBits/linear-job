package jobs

import (
	"context"
	"encoding/json"

	"github.com/LinearBits/linear-bits/shared/padml"
)

// PadRoles is the title-role fallback over linearml-pad's /predict/roles
// module: Jobs' role classifier, served by the host's ML gateway and reached
// through the host's generic client.
type PadRoles struct{ Client *padml.Client }

// Available reports whether the ML gateway is configured.
func (p PadRoles) Available() bool { return p.Client != nil && p.Client.Available() }

// PredictRoles labels a posting title with a role and a 0-1 confidence.
func (p PadRoles) PredictRoles(ctx context.Context, title, department, description string) (string, float64, error) {
	raw, err := p.Client.PredictRaw(ctx, "roles", map[string]any{
		"title":       title,
		"department":  department,
		"description": description,
	})
	if err != nil {
		return "", 0, err
	}
	var out struct {
		Role       string  `json:"role"`
		Confidence float64 `json:"confidence"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", 0, err
	}
	return out.Role, out.Confidence, nil
}
