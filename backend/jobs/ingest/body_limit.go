package ingest

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
)

// errResponseTooLarge marks a response cut off by its read cap: the lookup
// fails with this error instead of parsing a truncated body.
var errResponseTooLarge = errors.New("response too large")

// readLimited reads all of body, failing when it runs past limit bytes.
func readLimited(body io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("%w: over %d bytes", errResponseTooLarge, limit)
	}
	return data, nil
}

// decodeJSONLimit decodes one JSON value from at most limit bytes of body. A
// value the cap cut off is reported as too large rather than as malformed.
func decodeJSONLimit(body io.Reader, limit int64, out any) error {
	capped := &io.LimitedReader{R: body, N: limit}
	err := json.NewDecoder(capped).Decode(out)
	if err != nil && capped.N == 0 {
		if n, _ := io.ReadFull(body, make([]byte, 1)); n == 1 {
			return fmt.Errorf("%w: over %d bytes", errResponseTooLarge, limit)
		}
	}
	return err
}
