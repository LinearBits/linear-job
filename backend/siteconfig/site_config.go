// Package siteconfig owns Jobs operator settings and public projections.
package siteconfig

import (
	"fmt"
	"net/url"
	"slices"
	"strings"
)

const maxJobsStoreURL = 300

// jobsExtensionStoreHosts is where each marketplace serves its listings. It
// mirrors EXTENSION_MARKETPLACE_HOSTS in web/apps/jobs/lib/extensionStores.ts;
// a listing on any other host is refused so a Chrome link never ships under
// the Edge badge, and nothing off-marketplace ships at all.
var jobsExtensionStoreHosts = map[string][]string{
	"chrome":  {"chromewebstore.google.com", "chrome.google.com"},
	"edge":    {"microsoftedge.microsoft.com"},
	"firefox": {"addons.mozilla.org"},
	"safari":  {"apps.apple.com"},
}

var jobsBoardViews = []string{"list", "grid"}

var jobsBoardSorts = []string{"fresh", "relevance", "posted", "salary", "ghost", "company"}

// trustedJobsStoreURL reports whether href is an https listing on store's own
// marketplace host, with no credentials and no port.
func trustedJobsStoreURL(store, href string) bool {
	hosts, ok := jobsExtensionStoreHosts[store]
	if !ok || href == "" || len([]rune(href)) > maxJobsStoreURL {
		return false
	}
	u, err := url.Parse(href)
	if err != nil || u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") {
		return false
	}
	return slices.Contains(hosts, strings.ToLower(u.Hostname()))
}

// Public projects the stored Jobs block for every viewer: allow-listed
// keys only, each value kept only when the client can use it. A field left out
// takes its client default (normalizeJobsSiteConfig in Linear Job).
func Public(jobs map[string]any) map[string]any {
	out := map[string]any{}
	if stored, ok := jobs["extensionStores"].(map[string]any); ok {
		stores := map[string]any{}
		for store := range jobsExtensionStoreHosts {
			if href, ok := stored[store].(string); ok {
				href = strings.TrimSpace(href)
				if href == "" || trustedJobsStoreURL(store, href) {
					stores[store] = href
				}
			}
		}
		out["extensionStores"] = stores
	}
	if view, ok := jobs["defaultView"].(string); ok && slices.Contains(jobsBoardViews, view) {
		out["defaultView"] = view
	}
	if sort, ok := jobs["defaultSort"].(string); ok && slices.Contains(jobsBoardSorts, sort) {
		out["defaultSort"] = sort
	}
	return out
}

func ValidatePatch(value any) error {
	jobs, ok := value.(map[string]any)
	if !ok {
		return fmt.Errorf("jobs must be an object")
	}
	for key, nested := range jobs {
		switch key {
		case "extensionStores":
			stores, ok := nested.(map[string]any)
			if !ok {
				return fmt.Errorf("jobs.extensionStores must be an object")
			}
			for store, raw := range stores {
				hosts, known := jobsExtensionStoreHosts[store]
				if !known {
					return fmt.Errorf("unknown jobs.extensionStores field %q", store)
				}
				href, ok := raw.(string)
				if !ok || (strings.TrimSpace(href) != "" && !trustedJobsStoreURL(store, strings.TrimSpace(href))) {
					return fmt.Errorf("jobs.extensionStores.%s must be empty or an https link on %s of at most %d characters",
						store, strings.Join(hosts, " or "), maxJobsStoreURL)
				}
			}
		case "defaultView":
			view, ok := nested.(string)
			if !ok || !slices.Contains(jobsBoardViews, view) {
				return fmt.Errorf("jobs.defaultView must be list or grid")
			}
		case "defaultSort":
			sort, ok := nested.(string)
			if !ok || !slices.Contains(jobsBoardSorts, sort) {
				return fmt.Errorf("jobs.defaultSort must be one of %s", strings.Join(jobsBoardSorts, ", "))
			}
		default:
			return fmt.Errorf("unknown jobs field %q", key)
		}
	}
	return nil
}
