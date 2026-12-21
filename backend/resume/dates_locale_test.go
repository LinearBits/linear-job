package resume

import "testing"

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
		m := layoutDateRangeRe.FindStringSubmatch(tc.line)
		if len(m) != 3 || m[1] != tc.start || m[2] != tc.end {
			t.Errorf("layoutDateRangeRe(%q) = %q, want [%q %q]", tc.line, m, tc.start, tc.end)
		}
	}
	for _, line := range []string{
		"Marketing 2020 budget",
		"Grew revenue 2019",
		"2019 – number of users",
		"Rolled out a 2019 redesign",
	} {
		if m := layoutDateRangeRe.FindStringSubmatch(line); m != nil {
			t.Errorf("layoutDateRangeRe(%q) = %q, want no match", line, m)
		}
	}
}
