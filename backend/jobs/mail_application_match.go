package jobs

import (
	"strings"
	"unicode"
)

func mailMatchText(text string) string {
	return " " + strings.Join(strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '+' && r != '#'
	}), " ") + " "
}

func applicationForMail(apps []Application, subject, body string) *Application {
	text := mailMatchText(subject + "\n" + body)
	var match *Application
	for i := range apps {
		title, company := mailMatchText(apps[i].JobTitle), mailMatchText(apps[i].JobCompany)
		if len(strings.TrimSpace(title)) < 8 || len(strings.TrimSpace(company)) < 3 ||
			!strings.Contains(text, title) || !strings.Contains(text, company) {
			continue
		}
		if match != nil {
			return nil
		}
		match = &apps[i]
	}
	return match
}
