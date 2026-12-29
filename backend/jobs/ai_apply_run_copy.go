package jobs

import "strings"

const unknownFieldPrefix = "unknown-field:"

// missingFile is the file field a run stopped on. It shares its reason with a
// question the runner could not answer; the runner's last step tells them apart.
func missingFile(steps []AIApplyStep, reason string) (string, bool) {
	field, ok := strings.CutPrefix(reason, unknownFieldPrefix)
	return field, ok && len(steps) > 0 && steps[len(steps)-1].Step == "upload"
}

func needsUserStepCopy(steps []AIApplyStep, reason string) string {
	if field, missing := missingFile(steps, reason); missing {
		return "the form needs a file for “" + strings.TrimSpace(field) + "”; attach it there"
	}
	return needsUserCopy(reason)
}

func needsUserCopy(reason string) string {
	switch {
	case reason == "captcha":
		return "the site asked for a CAPTCHA"
	case reason == "consent":
		return "a privacy or terms box needs your OK"
	case reason == "signature":
		return "the employer form needs your signature"
	case reason == "attestation":
		return "a legal declaration needs your personal confirmation"
	case reason == "verification":
		return "the site's verification step needs your attention in the Apply Inbox"
	case reason == "resume_changed":
		return "review the changed résumé, cancel this run and queue the job again"
	case reason == "account" || reason == "account-site":
		return "the site's sign-in needs you"
	case reason == "email-pending":
		return "the email is still being delivered"
	case reason == "email-review":
		return "the email needs a check in Email reviews"
	case reason == "rate-limited":
		return "the employer site kept limiting requests"
	case reason == "blocked":
		return "the employer site blocked automated applications"
	case reason == "no-submit-button":
		return "AI Apply could not find the Submit button"
	case reason == "stuck":
		return "the page stopped moving forward"
	case reason == "changed-page":
		return "the application page changed; check the open tab before continuing"
	case reason == "stopped":
		return "the runner was turned off mid-application"
	case reason == "uncertain-submit":
		return "the runner lost contact near Submit; check the employer site or confirmation email before retrying"
	case reason == aiApplyReviewReason:
		return "answers it wrote need your approval before it submits"
	case reason == aiApplySkipJobBoard:
		return "the apply page is on a job board, where AI Apply does not apply for you"
	case reason == "external-apply":
		return "the employer's Apply button opens another site; continue there yourself"
	case strings.HasPrefix(reason, unknownFieldPrefix):
		return "it needs your answer to “" + strings.TrimSpace(strings.TrimPrefix(reason, unknownFieldPrefix)) + "”"
	case reason == "":
		return "the page needs you"
	}
	return reason
}

// failedRunCopy words why a run stopped for good, for the "could not apply"
// notification; the runner's codes never reach the candidate raw.
func failedRunCopy(reason string) string {
	switch reason {
	case "", "failed":
		return "the page did not finish"
	case "closed":
		return "the tab was closed before it finished"
	case "timeout":
		return "the application took too long"
	case "error":
		return "the page hit an error"
	case "invalid-url":
		return "the apply link is not a web page"
	case "invalid-packet":
		return "the application details were incomplete"
	case "interrupted":
		return "Chrome restarted the extension mid-application"
	case "max-pages":
		return "the application had more pages than AI Apply follows"
	case "posting-closed":
		return "the employer page says this job is closed"
	case "no-form":
		return "no application form was found; it may already be submitted"
	}
	return needsUserCopy(reason)
}

// failedRunBody words the "could not apply" notice. A run that may have
// reached Submit never tells the candidate to apply again on their own.
func failedRunBody(possibleSubmit bool, reason string) string {
	if possibleSubmit {
		return "It may already have been submitted: check the employer site and your apply inbox for a confirmation before you retry (" + failedRunCopy(reason) + ")."
	}
	return "Retry it from AI Apply or apply yourself (" + failedRunCopy(reason) + ")."
}

func runNotificationDetails(run *AIApplyRun, body string) (*string, string) {
	var jobID *string
	if run.JobID != "" {
		jobID = &run.JobID
	}
	if run.ID != "" {
		body = "ai-apply-run:" + run.ID + "\n" + body
	}
	return jobID, clampLen(body, 500)
}
