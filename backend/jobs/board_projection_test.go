package jobs

import (
	"context"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func TestBoardProjectionFilters(t *testing.T) {
	for _, field := range reflect.VisibleFields(reflect.TypeFor[JobFilter]()) {
		if !field.IsExported() || field.Anonymous {
			continue
		}
		t.Run(field.Name, func(t *testing.T) {
			var f JobFilter
			v := reflect.ValueOf(&f).Elem().FieldByIndex(field.Index)
			switch v.Kind() {
			case reflect.Bool:
				v.SetBool(true)
			case reflect.Int32:
				v.SetInt(9)
			case reflect.Float64:
				v.SetFloat(1.25)
			case reflect.String:
				v.SetString("d3000000-0000-4000-8000-0000000000a1")
			case reflect.Slice:
				v.Set(reflect.ValueOf([]string{"skill"}))
			case reflect.Pointer:
				v.Set(reflect.New(v.Type().Elem()))
			default:
				t.Fatal("add a sample for this field")
			}
			switch field.Name {
			case "Q", "Company", "ViewerProfileID", "MutedBy", "ResumeID", "MatchFloor", "SeenAfter", "AfterKey":
				if canCachePublicBoardListing(f, false) {
					t.Fatal("viewer or scan filter entered public cache")
				}
			case "SeenAfterID":
				return // Only participates with SeenAfter.
			default:
				if publicBoardCacheKey(f) == publicBoardCacheKey(JobFilter{}) {
					t.Fatal("public cache key did not change")
				}
			}
			switch field.Name {
			case "SkipAggregates", "CountOnly", "Sort", "Offset", "Limit", "SeenAfter", "AfterKey":
				return
			}
			base := countJobtraceParams(f)
			if reflect.DeepEqual(base, countJobtraceParams(JobFilter{})) {
				t.Fatal("count omitted this predicate")
			}
			list := reflect.ValueOf(boardListParams(base, f))
			count := reflect.ValueOf(base)
			for i := 0; i < count.NumField(); i++ {
				name := count.Type().Field(i).Name
				if n, _ := strconv.Atoi(strings.TrimPrefix(name, "Column")); n >= 10 {
					name = "Column" + strconv.Itoa(n+3)
				}
				if !reflect.DeepEqual(list.FieldByName(name).Interface(), count.Field(i).Interface()) {
					t.Fatalf("list field %s differs from the count", name)
				}
			}
		})
	}
}

func TestBoardProjectionFacetsAndCache(t *testing.T) {
	f := JobFilter{Location: "Remote, US", Sort: "fresh", Limit: 10, Offset: 20, Department: "Sales", Source: "lever"}
	base := countJobtraceParams(f)
	list := boardListParams(base, f)
	if list.Column3 != "true" || list.Column20 != "remote" || list.Column10 != f.Sort || list.Limit != 10 || list.Offset != 20 {
		t.Fatalf("incorrect remote or page settings: %+v", list)
	}
	_, _, err := loadFacetDimension(context.Background(), base,
		func(p *postgres.CountJobtraceJobsParams) { p.Column7 = "" },
		func(_ context.Context, p postgres.FacetCountJobtraceDepartmentsParams) ([]string, error) {
			if p.Column7 != "" || p.Column5 != f.Source || p.Column3 != "true" {
				t.Fatal("department facet changed another filter")
			}
			return nil, nil
		}, func(s string) (string, int64) { return s, 1 })
	if err != nil || base.Column7 != f.Department {
		t.Fatalf("facet mutated the base filter or failed: %v", err)
	}
	if canCachePublicBoardListing(JobFilter{priorityAlertSearchID: "alert", prioritySeenBefore: time.Now()}, false) || canCachePublicBoardListing(f, true) {
		t.Fatal("alert and past-page requests must bypass the cache")
	}
	if publicBoardCacheKey(JobFilter{Benefits: []string{"a,b"}}) == publicBoardCacheKey(JobFilter{Benefits: []string{"a", "b"}}) {
		t.Fatal("cache key conflated different benefit sets")
	}
}
