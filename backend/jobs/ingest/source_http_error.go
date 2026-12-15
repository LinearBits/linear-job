package ingest

import (
	"errors"
	"fmt"
	"net/http"
)

type sourceHTTPError struct {
	code     int
	endpoint string
}

func (e *sourceHTTPError) Error() string {
	return fmt.Sprintf("HTTP %d from %s", e.code, e.endpoint)
}

func publicFeedError(source string, err error) error {
	var response *sourceHTTPError
	if errors.As(err, &response) && response.code == http.StatusNotFound {
		return fmt.Errorf("%s: public feed unavailable (%w). Disable this source in Jobs until the provider confirms a supported feed", source, err)
	}
	return fmt.Errorf("%s: %w", source, err)
}
