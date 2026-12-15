package jobs

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"
)

func parseLibraryPage(r *http.Request, defaultLimit int) (int, int, string, error) {
	query := r.URL.Query()
	limit := defaultLimit
	if raw := query.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			return 0, 0, "", errors.New("invalid limit")
		}
		limit = min(n, 50)
	}
	offset := 0
	if raw := query.Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 1_000_000 {
			return 0, 0, "", errors.New("invalid offset")
		}
		offset = n
	}
	search := strings.TrimSpace(query.Get("q"))
	if utf8.RuneCountInString(search) > 120 {
		return 0, 0, "", errors.New("search is too long")
	}
	return limit, offset, search, nil
}
