package employer

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/internal/postingtext"
	"github.com/LinearBits/linear-job/internal/roles"
)

func normalizePostingInput(in PostingInput) PostingInput {
	in.Title = strings.TrimSpace(in.Title)
	in.Department = strings.TrimSpace(in.Department)
	in.Location = strings.TrimSpace(in.Location)
	in.WorkMode = strings.TrimSpace(in.WorkMode)
	if in.WorkMode == "" {
		in.WorkMode = "on_site"
	}
	in.EmploymentType = strings.TrimSpace(in.EmploymentType)
	if in.EmploymentType == "" {
		in.EmploymentType = "full_time"
	}
	in.Seniority = strings.TrimSpace(in.Seniority)
	in.Industry = strings.TrimSpace(in.Industry)
	in.CompanySize = strings.TrimSpace(in.CompanySize)
	in.SalaryCurrency = strings.ToUpper(strings.TrimSpace(in.SalaryCurrency))
	if in.SalaryCurrency == "" {
		in.SalaryCurrency = "USD"
	}
	in.Description = postingtext.NormalizeDescription(in.Description)
	in.ApplicationRoute = strings.TrimSpace(in.ApplicationRoute)
	if in.ApplicationRoute == "" {
		in.ApplicationRoute = "internal"
	}
	in.ApplyURL = strings.TrimSpace(in.ApplyURL)
	in.ApplyEmail = strings.ToLower(strings.TrimSpace(in.ApplyEmail))
	in.IdempotencyKey = strings.TrimSpace(in.IdempotencyKey)
	in.Skills = cleanList(in.Skills, 50, 80)
	in.Benefits = cleanList(in.Benefits, 40, 120)
	if len(in.ScreeningQuestions) == 0 || string(in.ScreeningQuestions) == "null" {
		in.ScreeningQuestions = json.RawMessage(`[]`)
	}
	if questions, err := canonicalScreeningQuestions(in.ScreeningQuestions); err == nil {
		in.ScreeningQuestions = questions
	}
	return in
}

func cleanList(values []string, maxItems, maxLen int) []string {
	out := make([]string, 0, len(values))
	seen := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" || len(value) > maxLen {
			continue
		}
		key := strings.ToLower(value)
		if !seen[key] {
			seen[key] = true
			out = append(out, value)
		}
		if len(out) == maxItems {
			break
		}
	}
	return out
}

// postingProblem is a posting the server refuses, with the reason in words the
// editor can show next to the form. It still matches ErrInvalidPosting.
type postingProblem string

func (p postingProblem) Error() string { return string(p) }

func (p postingProblem) Is(target error) bool { return target == ErrInvalidPosting }

const (
	maxPostingTitle       = 200
	maxPostingDescription = 50000
	// maxPostingSalary is the largest amount the salary columns (integer) hold.
	maxPostingSalary = math.MaxInt32
)

// postingFieldLimits are the character limits of the free-text posting fields.
// They count characters, not bytes, so a title in any script gets the same room.
var postingFieldLimits = []struct {
	label string
	max   int
	value func(PostingInput) string
}{
	{"Job title", maxPostingTitle, func(in PostingInput) string { return in.Title }},
	{"Role category", 160, func(in PostingInput) string { return in.Department }},
	{"Location", 240, func(in PostingInput) string { return in.Location }},
	{"Seniority", 120, func(in PostingInput) string { return in.Seniority }},
	{"Industry", 160, func(in PostingInput) string { return in.Industry }},
	{"Company size", 80, func(in PostingInput) string { return in.CompanySize }},
	{"Description", maxPostingDescription, func(in PostingInput) string { return in.Description }},
	{"Application link", 2048, func(in PostingInput) string { return in.ApplyURL }},
	{"Application email", 254, func(in PostingInput) string { return in.ApplyEmail }},
}

func validatePostingInput(in PostingInput, publishing bool) error {
	if !validWorkModes[in.WorkMode] {
		return postingProblem("Choose remote, hybrid or on-site.")
	}
	if !validEmploymentTypes[in.EmploymentType] {
		return postingProblem("Choose full time, part time, contract, temporary or internship.")
	}
	if !validApplicationRoutes[in.ApplicationRoute] {
		return postingProblem("Choose where applications go.")
	}
	if len(in.SalaryCurrency) != 3 ||
		in.SalaryCurrency[0] < 'A' || in.SalaryCurrency[0] > 'Z' ||
		in.SalaryCurrency[1] < 'A' || in.SalaryCurrency[1] > 'Z' ||
		in.SalaryCurrency[2] < 'A' || in.SalaryCurrency[2] > 'Z' {
		return postingProblem("Use a three-letter salary currency, like USD.")
	}
	for _, salary := range []*int{in.SalaryMin, in.SalaryMax} {
		if salary == nil {
			continue
		}
		if *salary <= 0 {
			return postingProblem("Salary must be more than zero. Leave it empty to hide pay.")
		}
		if *salary > maxPostingSalary {
			return postingProblem("Salary is too large. Enter the yearly amount in whole units.")
		}
	}
	if in.SalaryMin != nil && in.SalaryMax != nil && *in.SalaryMin > *in.SalaryMax {
		return postingProblem("The minimum salary is higher than the maximum.")
	}
	var questions []ScreeningQuestion
	if err := json.Unmarshal(in.ScreeningQuestions, &questions); err != nil {
		return postingProblem("Screening questions could not be read.")
	}
	if len(questions) > 25 {
		return postingProblem("Use 25 screening questions or fewer.")
	}
	for _, question := range questions {
		promptLength := utf8.RuneCountInString(question.Prompt)
		if question.ID == "" || len(question.ID) > 80 || promptLength < 2 || promptLength > 500 {
			return postingProblem("Each screening question needs 2 to 500 characters.")
		}
		switch question.Type {
		case "text", "textarea", "boolean":
			if len(question.Options) != 0 {
				return postingProblem("Only choice questions can have options.")
			}
		case "select", "multiselect":
			if len(question.Options) < 2 || len(question.Options) > 30 {
				return postingProblem("A choice question needs 2 to 30 options.")
			}
		default:
			return postingProblem("A screening question has an unknown type.")
		}
	}
	for _, field := range postingFieldLimits {
		if utf8.RuneCountInString(field.value(in)) > field.max {
			return postingProblem(fmt.Sprintf(
				"%s is too long. Keep it under %s characters.", field.label, groupThousands(field.max),
			))
		}
	}
	if len(in.IdempotencyKey) > 200 {
		return postingProblem("The draft key is too long.")
	}
	switch {
	case in.ApplyURL != "" && !validHTTPURL(in.ApplyURL):
		return postingProblem("Enter the full application link, starting with https://.")
	case in.ApplyEmail != "" && !validEmail(in.ApplyEmail):
		return postingProblem("Enter a valid application email, like jobs@company.com.")
	case in.ApplicationRoute == "email" && in.ApplyEmail == "":
		return postingProblem("Add the email address applications go to.")
	case in.ApplicationRoute == "external" && in.ApplyURL == "":
		return postingProblem("Add the link to your application page.")
	}
	if publishing {
		switch {
		case utf8.RuneCountInString(in.Title) < 2:
			return postingProblem("Add a job title before publishing.")
		case utf8.RuneCountInString(in.Location) < 2:
			return postingProblem("Add a location before publishing, even for remote roles.")
		case utf8.RuneCountInString(in.Description) < 40:
			return postingProblem("Write a description of at least 40 characters before publishing.")
		}
		if postingtext.ITOnly() && !roles.IsIT(in.Title, in.Department) {
			return ErrNotTechRole
		}
	}
	return nil
}

// groupThousands writes 50000 as "50,000".
func groupThousands(value int) string {
	digits := strconv.Itoa(value)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "," + digits[i:]
	}
	return digits
}

func canonicalScreeningQuestions(raw json.RawMessage) (json.RawMessage, error) {
	var incoming []struct {
		ID       string   `json:"id"`
		Prompt   string   `json:"prompt"`
		Label    string   `json:"label"`
		Question string   `json:"question"`
		Type     string   `json:"type"`
		Required bool     `json:"required"`
		Options  []string `json:"options"`
	}
	if err := json.Unmarshal(raw, &incoming); err != nil || len(incoming) > 25 {
		return nil, ErrInvalidPosting
	}
	out := make([]ScreeningQuestion, 0, len(incoming))
	used := map[string]bool{}
	for index, value := range incoming {
		prompt := strings.TrimSpace(value.Prompt)
		if prompt == "" {
			prompt = strings.TrimSpace(value.Label)
		}
		if prompt == "" {
			prompt = strings.TrimSpace(value.Question)
		}
		id := slugify(value.ID)
		if id == "" {
			id = slugify(prompt)
		}
		if id == "" {
			id = fmt.Sprintf("question-%d", index+1)
		}
		if len(id) > 70 {
			id = id[:70]
		}
		id = reserveScreeningQuestionID(id, used)
		questionType := strings.ToLower(strings.TrimSpace(value.Type))
		if questionType == "" {
			questionType = "text"
		}
		options := cleanList(value.Options, 30, 200)
		if options == nil {
			options = []string{}
		}
		out = append(out, ScreeningQuestion{
			ID: id, Prompt: prompt, Type: questionType,
			Required: value.Required, Options: options,
		})
	}
	return json.Marshal(out)
}

func reserveScreeningQuestionID(base string, used map[string]bool) string {
	candidate := base
	for suffix := 2; used[candidate]; suffix++ {
		suffixText := fmt.Sprintf("-%d", suffix)
		maxBaseLength := 80 - len(suffixText)
		trimmedBase := base
		if len(trimmedBase) > maxBaseLength {
			trimmedBase = trimmedBase[:maxBaseLength]
		}
		candidate = trimmedBase + suffixText
	}
	used[candidate] = true
	return candidate
}

func validateScreeningAnswers(
	rawQuestions, rawAnswers json.RawMessage,
) ([]string, error) {
	var questions []ScreeningQuestion
	if err := json.Unmarshal(rawQuestions, &questions); err != nil {
		return nil, ErrInvalidAnswers
	}
	var answers map[string]json.RawMessage
	if err := json.Unmarshal(rawAnswers, &answers); err != nil || answers == nil {
		return nil, ErrInvalidAnswers
	}
	known := make(map[string]bool, len(questions))
	missing := make([]string, 0)
	for _, question := range questions {
		if question.ID == "" || known[question.ID] {
			return nil, ErrInvalidAnswers
		}
		known[question.ID] = true
		raw, found := answers[question.ID]
		if !found || strings.TrimSpace(string(raw)) == "null" {
			if question.Required {
				missing = append(missing, question.ID)
			}
			continue
		}
		switch question.Type {
		case "text", "textarea":
			var value string
			if err := json.Unmarshal(raw, &value); err != nil {
				return nil, ErrInvalidAnswers
			}
			if strings.TrimSpace(value) == "" && question.Required {
				missing = append(missing, question.ID)
			}
		case "boolean":
			var value bool
			if err := json.Unmarshal(raw, &value); err != nil {
				return nil, ErrInvalidAnswers
			}
		case "select":
			var value string
			if err := json.Unmarshal(raw, &value); err != nil {
				return nil, ErrInvalidAnswers
			}
			if value == "" {
				if question.Required {
					missing = append(missing, question.ID)
				}
				continue
			}
			if !screeningOptionAllowed(question.Options, value) {
				return nil, ErrInvalidAnswers
			}
		case "multiselect":
			var values []string
			if err := json.Unmarshal(raw, &values); err != nil || values == nil {
				return nil, ErrInvalidAnswers
			}
			if len(values) == 0 {
				if question.Required {
					missing = append(missing, question.ID)
				}
				continue
			}
			seen := make(map[string]bool, len(values))
			for _, value := range values {
				if value == "" || seen[value] || !screeningOptionAllowed(question.Options, value) {
					return nil, ErrInvalidAnswers
				}
				seen[value] = true
			}
		default:
			return nil, ErrInvalidAnswers
		}
	}
	for key := range answers {
		if !known[key] {
			return nil, ErrInvalidAnswers
		}
	}
	return missing, nil
}

func screeningOptionAllowed(options []string, value string) bool {
	for _, option := range options {
		if option == value {
			return true
		}
	}
	return false
}
