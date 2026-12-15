package resume

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var updateLocaleGolden = flag.Bool("update-locale-golden", false, "rewrite resume/testdata/locale_golden/*.json")

func TestDateRangeReadsLocalizedDates(t *testing.T) {
	cases := []struct{ line, start, end string }{
		{"Jan 2020 – Present", "Jan 2020", "Present"},
		{"2018 to 2021", "2018", "2021"},
		{"marzo de 2021 – Actualidad", "marzo de 2021", "Actualidad"},
		{"ene. 2018 a feb. 2021", "ene. 2018", "feb. 2021"},
		{"Septiembre 2015 hasta la fecha", "Septiembre 2015", "la fecha"},
		{"janv. 2022 – aujourd'hui", "janv. 2022", "aujourd'hui"},
		{"sept. 2019 à déc. 2021", "sept. 2019", "déc. 2021"},
		{"février 2010 – à ce jour", "février 2010", "à ce jour"},
		{"März 2020 – heute", "März 2020", "heute"},
		{"10/2016 bis 02/2020", "10/2016", "02/2020"},
		{"Okt. 2015 – Dez. 2017", "Okt. 2015", "Dez. 2017"},
		{"março de 2022 – atual", "março de 2022", "atual"},
		{"set 2018 até fev 2022", "set 2018", "fev 2022"},
		{"giugno 2021 – presente", "giugno 2021", "presente"},
		{"gen 2019 al mag 2021", "gen 2019", "mag 2021"},
		{"mrt 2021 – heden", "mrt 2021", "heden"},
		{"okt 2017 tot feb 2021", "okt 2017", "feb 2021"},
		{"مارس 2021 - حتى الآن", "مارس 2021", "حتى الآن"},
		{"أيلول 2018 إلى شباط 2021", "أيلول 2018", "شباط 2021"},
		{"كانون الثاني 2019 – حاليا", "كانون الثاني 2019", "حاليا"},
	}
	for _, tc := range cases {
		m := dateRangeRe.FindStringSubmatch(tc.line)
		if len(m) != 3 || m[1] != tc.start || m[2] != tc.end {
			t.Errorf("dateRangeRe(%q) = %q, want [%q %q]", tc.line, m, tc.start, tc.end)
		}
		if !layoutDateRangeRe.MatchString(tc.line) {
			t.Errorf("layoutDateRangeRe misses %q", tc.line)
		}
	}
	for _, line := range []string{
		"Marketing 2020 budget",
		"Grew revenue 2019",
		"2019 – number of users",
		"Rolled out a 2019 redesign",
	} {
		if m := dateRangeRe.FindStringSubmatch(line); m != nil {
			t.Errorf("dateRangeRe(%q) = %q, want no match", line, m)
		}
	}
}

type localeGolden struct {
	Contact    Contact      `json:"contact"`
	Experience []Experience `json:"experience"`
	Education  []Education  `json:"education"`
}

// TestLocalizedResumeGolden parses one résumé per language: localized
// section headings, month names, range words and "present" words.
func TestLocalizedResumeGolden(t *testing.T) {
	inputs, err := filepath.Glob("testdata/locale_golden/*.txt")
	if err != nil || len(inputs) < 7 {
		t.Fatalf("golden inputs: %v (%d)", err, len(inputs))
	}
	for _, input := range inputs {
		name := strings.TrimSuffix(filepath.Base(input), ".txt")
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile(input)
			if err != nil {
				t.Fatal(err)
			}
			mapped, err := BasicMappingFromText(string(raw), name)
			if err != nil {
				t.Fatal(err)
			}
			var m Mapping
			if err := json.Unmarshal(mapped, &m); err != nil {
				t.Fatal(err)
			}
			got, err := json.MarshalIndent(localeGolden{Contact: m.Contact, Experience: m.Experience, Education: m.Education}, "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			got = append(got, '\n')
			goldenPath := strings.TrimSuffix(input, ".txt") + ".json"
			if *updateLocaleGolden {
				if err := os.WriteFile(goldenPath, got, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			want, err := os.ReadFile(goldenPath)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, want) {
				t.Errorf("%s parsed as\n%s\nwant\n%s", name, got, want)
			}
		})
	}
}
