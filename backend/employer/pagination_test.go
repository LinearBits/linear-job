package employer

import (
	"net/http/httptest"
	"testing"
)

func TestApplicantBoardPageCap(t *testing.T) {
	board := httptest.NewRequest("GET", "/applicants?limit=500&offset=0", nil)
	if limit, _ := paginationUpTo(board, maxApplicantBoardSize); limit != 500 {
		t.Fatalf("applicants board limit = %d, want 500", limit)
	}
	if limit, _ := paginationUpTo(httptest.NewRequest("GET", "/applicants?limit=501", nil), maxApplicantBoardSize); limit != defaultPageSize {
		t.Fatalf("over-cap applicants limit = %d, want default %d", limit, defaultPageSize)
	}
	// Other lists keep their cap and default.
	if limit, _ := pagination(board); limit != defaultPageSize {
		t.Fatalf("generic limit=500 = %d, want default %d", limit, defaultPageSize)
	}
	if limit, offset := pagination(httptest.NewRequest("GET", "/x?limit=100&offset=40", nil)); limit != 100 || offset != 40 {
		t.Fatalf("generic page = %d,%d, want 100,40", limit, offset)
	}
}
