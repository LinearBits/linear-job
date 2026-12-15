package ingest

import "testing"

func TestPostingCompExplicitlyAbsent(t *testing.T) {
	tests := []struct {
		name string
		job  RawJob
		want bool
	}{
		{
			name: "healthy posting without pay",
			job:  RawJob{Description: "Build reliable APIs with Go and PostgreSQL."},
			want: true,
		},
		{
			name: "competitive pay replaces old disclosure",
			job:  RawJob{Description: "Competitive salary and excellent benefits."},
			want: true,
		},
		{
			name: "empty payload is ambiguous",
			job:  RawJob{},
			want: false,
		},
		{
			name: "invalid structured salary is ambiguous",
			job: RawJob{
				Description: "Join the platform team.",
				SalaryMin:   120000,
				SalaryUnit:  "mystery",
			},
			want: false,
		},
		{
			name: "malformed structured currency is ambiguous",
			job: RawJob{
				Description:    "Join the platform team.",
				SalaryMin:      120000,
				SalaryCurrency: "US Dollars",
				SalaryUnit:     "year",
			},
			want: false,
		},
		{
			name: "negative structured salary is ambiguous",
			job: RawJob{
				Description: "Join the platform team.",
				SalaryMin:   -1,
				SalaryUnit:  "year",
			},
			want: false,
		},
		{
			name: "malformed range is ambiguous",
			job:  RawJob{Description: "Salary: $120,000 - competitive per year."},
			want: false,
		},
		{
			name: "valid disclosure is not absent",
			job:  RawJob{Description: "Salary: $120,000-$150,000 per year."},
			want: false,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := postingCompExplicitlyAbsent(test.job); got != test.want {
				t.Fatalf("postingCompExplicitlyAbsent() = %v, want %v", got, test.want)
			}
		})
	}
}
