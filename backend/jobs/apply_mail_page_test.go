package jobs

import (
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
)

func pageParamsFor(t *testing.T, query string) (int, int) {
	t.Helper()
	return mailPageParams(httptest.NewRequest(http.MethodGet, "/api/jobs/mail?"+query, nil))
}

// An offset past int32 used to wrap negative when the handler narrowed it for
// SQL, so Postgres rejected the query and a bad query string became a 500.
func TestMailPageParamsClampsOffsetToInt32(t *testing.T) {
	_, offset := pageParamsFor(t, "offset=99999999999")
	if offset > math.MaxInt32 {
		t.Fatalf("offset %d exceeds int32 and will wrap negative in SQL", offset)
	}
	if int32(offset) < 0 {
		t.Fatalf("offset %d narrows to a negative int32 (%d)", offset, int32(offset))
	}
}

func TestMailPageParamsKeepsOrdinaryPaging(t *testing.T) {
	limit, offset := pageParamsFor(t, "limit=50&offset=100")
	if limit != 50 || offset != 100 {
		t.Fatalf("got limit=%d offset=%d, want 50/100", limit, offset)
	}
}

func TestMailPageParamsRejectsGarbageAndOutOfRange(t *testing.T) {
	limit, offset := pageParamsFor(t, "limit=0&offset=-5")
	if limit != defaultLimit {
		t.Fatalf("limit %d should fall back to the default %d", limit, defaultLimit)
	}
	if offset != 0 {
		t.Fatalf("negative offset should stay 0, got %d", offset)
	}
	if limit, _ := pageParamsFor(t, "limit=100000"); limit != defaultLimit {
		t.Fatalf("over-max limit %d should fall back to the default", limit)
	}
}
