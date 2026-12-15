package ingest

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
)

// redactedURL is a request URL safe for an error message: scheme, host and
// path, never the query (Adzuna sends app_id/app_key there).
func redactedURL(u *url.URL) string {
	if u == nil {
		return ""
	}
	return u.Scheme + "://" + u.Host + u.EscapedPath()
}

// requestError rewrites a transport error so it names the redacted URL; the
// standard *url.Error embeds the full URL, query and all.
func requestError(u *url.URL, err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return fmt.Errorf("%s %s: %w", urlErr.Op, redactedURL(u), urlErr.Err)
	}
	return err
}

// scrubSecrets replaces every configured feed credential in a message (a key
// can sit in a URL path, as Jooble's does), so a source error stored in
// jobtrace_source_config.last_error, shown in the console or logged never
// carries one.
func scrubSecrets(msg string) string {
	for _, names := range sourceCredentialEnv {
		for _, name := range names {
			value := strings.TrimSpace(os.Getenv(name))
			if len(value) < 4 {
				continue
			}
			for _, form := range []string{value, url.QueryEscape(value), url.PathEscape(value)} {
				msg = strings.ReplaceAll(msg, form, "[redacted]")
			}
		}
	}
	return msg
}
