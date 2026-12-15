package jobs

import (
	"fmt"
	"reflect"
	"testing"
)

func TestTopFacetValuesKeepsTheCommonAndThePicked(t *testing.T) {
	values := []string{"Design", "Engineering", "Legal", "Sales", "Zeta"}
	counts := map[string]int{"Design": 5, "Engineering": 90, "Legal": 1, "Sales": 40, "Zeta": 5}

	got, gotCounts := topFacetValues(values, counts, 3, "")
	if want := []string{"Design", "Engineering", "Sales"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("top 3 = %v, want %v", got, want)
	}
	if len(gotCounts) != 3 || gotCounts["Engineering"] != 90 {
		t.Fatalf("counts = %v", gotCounts)
	}

	// The department the filter picked stays listed even when it is rare.
	got, gotCounts = topFacetValues(values, counts, 3, " legal ")
	if want := []string{"Design", "Engineering", "Legal", "Sales"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("with picked = %v, want %v", got, want)
	}
	if gotCounts["Legal"] != 1 {
		t.Fatalf("picked count = %v", gotCounts)
	}

	// Under the limit nothing changes.
	got, _ = topFacetValues(values, counts, 10, "")
	if !reflect.DeepEqual(got, values) {
		t.Fatalf("under limit = %v", got)
	}

	many := make([]string, 0, 400)
	manyCounts := map[string]int{}
	for i := 0; i < 400; i++ {
		v := fmt.Sprintf("Dept %03d", i)
		many = append(many, v)
		manyCounts[v] = i
	}
	got, _ = topFacetValues(many, manyCounts, maxDepartmentFacets, "")
	if len(got) != maxDepartmentFacets || got[len(got)-1] != "Dept 399" {
		t.Fatalf("bounded list: len %d last %q", len(got), got[len(got)-1])
	}
}
