package jobs

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestParseDirectoryKeys(t *testing.T) {
	keys, ok := parseDirectoryKeys(" acme , d2000000-0000-4000-8000-0000000000a1,,acme ")
	if !ok || !reflect.DeepEqual(keys, []string{"acme", "d2000000-0000-4000-8000-0000000000a1"}) {
		t.Fatalf("keys = %v ok = %v", keys, ok)
	}
	if keys, ok := parseDirectoryKeys("  "); !ok || keys != nil {
		t.Fatalf("empty keys = %v ok = %v", keys, ok)
	}
	many := make([]string, maxDirectoryKeys+1)
	for i := range many {
		many[i] = "k" + strings.Repeat("x", i)
	}
	if _, ok := parseDirectoryKeys(strings.Join(many, ",")); ok {
		t.Fatal("more than maxDirectoryKeys keys accepted")
	}
	if _, ok := parseDirectoryKeys(strings.Repeat("a", maxDirectoryKeyLen+1)); ok {
		t.Fatal("over-long key accepted")
	}
}

func TestCompaniesDirectoryPassesKeys(t *testing.T) {
	store := &marketCaptureStore{}
	mux := http.NewServeMux()
	(&Handler{repo: store}).Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/companies/directory?keys=stripe,acme&limit=2", nil))
	if res.Code != http.StatusOK || !reflect.DeepEqual(store.directory.Keys, []string{"stripe", "acme"}) {
		t.Fatalf("status = %d keys = %v", res.Code, store.directory.Keys)
	}
	many := make([]string, maxDirectoryKeys+1)
	for i := range many {
		many[i] = strconv.Itoa(i)
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/companies/directory?keys="+strings.Join(many, ","), nil))
	if res.Code != http.StatusBadRequest {
		t.Fatalf("too many keys status = %d, want 400", res.Code)
	}
}

func TestRisingSkillGrowthHasNoInventedPercentForNewSkills(t *testing.T) {
	if got := risingSkillGrowth(12, 0); got != 0 {
		t.Fatalf("new skill growth = %v, want 0 (PriorCount 0 marks it new)", got)
	}
	if got := risingSkillGrowth(15, 10); got != 50 {
		t.Fatalf("growth = %v, want 50", got)
	}
	if got := risingSkillGrowth(9, 12); got != -25 {
		t.Fatalf("growth = %v, want -25", got)
	}
}
