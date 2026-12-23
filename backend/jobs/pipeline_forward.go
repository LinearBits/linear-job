package jobs

import (
	"net/url"
	"strings"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type ForwardedApplication = applymail.ForwardedApplication

func forwardedCatalogJobID(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host != "linearbits.com" && host != "www.linearbits.com" {
		return ""
	}
	if !strings.HasPrefix(u.Path, "/jobs") {
		return ""
	}
	candidates := []string{u.Query().Get("job")}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) > 1 {
		candidates = append(candidates, parts[len(parts)-1])
	}
	for _, id := range candidates {
		if _, ok := database.ResourceUUID(id); ok {
			return id
		}
	}
	return ""
}
