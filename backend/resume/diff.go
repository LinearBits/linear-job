package resume

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

var (
	markdownLinkRegex = regexp.MustCompile(`\[[^\]]+\]\([^\)]+\)`)
	placeholderRegex  = regexp.MustCompile(`\[[^\]]+\]`)
)

// hasPlaceholder reports whether s contains a bracketed placeholder like "[cut X% latency]".
// Markdown links such as "[Portfolio](https://...)" are stripped first so they do not trigger false positives.
func hasPlaceholder(s string) bool {
	cleaned := markdownLinkRegex.ReplaceAllString(s, "")
	return placeholderRegex.MatchString(cleaned)
}

// ResumeDiffChange describes one atomic proposal made by the AI.
type ResumeDiffChange struct {
	ID          string `json:"id"`
	Path        string `json:"path"`
	Section     string `json:"section"`
	Title       string `json:"title"`
	Before      string `json:"before"`
	After       string `json:"after"`
	Reason      string `json:"reason"`
	Placeholder bool   `json:"placeholder"`
}

// DiffResumeMappings compares an original mapping with an AI-generated updated mapping,
// returning a list of granular, reviewable changes and whether unfilled placeholders exist.
func DiffResumeMappings(original, updated json.RawMessage) ([]ResumeDiffChange, bool, error) {
	var orig, upd Mapping
	if err := json.Unmarshal(original, &orig); err != nil {
		return nil, false, fmt.Errorf("unmarshal original mapping: %w", err)
	}
	if err := json.Unmarshal(updated, &upd); err != nil {
		return nil, false, fmt.Errorf("unmarshal updated mapping: %w", err)
	}

	// Never nil: "no changes" is [] on the wire, not null.
	changes := []ResumeDiffChange{}
	hasPlaceholders := false

	// 1. Professional Summary
	if strings.TrimSpace(orig.Summary) != strings.TrimSpace(upd.Summary) {
		ph := hasPlaceholder(upd.Summary)
		if ph {
			hasPlaceholders = true
		}
		changes = append(changes, ResumeDiffChange{
			ID:          "diff-summary",
			Path:        "summary",
			Section:     "summary",
			Title:       "Professional Summary",
			Before:      orig.Summary,
			After:       upd.Summary,
			Reason:      "Elevated executive clarity, impact, and tone",
			Placeholder: ph,
		})
	}

	// 2. Experience
	for i, updExp := range upd.Experience {
		roleTitle := strings.TrimSpace(updExp.Role)
		company := strings.TrimSpace(updExp.Company)
		heading := roleTitle
		if company != "" {
			heading = fmt.Sprintf("%s at %s", roleTitle, company)
		}
		if heading == "" {
			heading = fmt.Sprintf("Experience %d", i+1)
		}

		if i < len(orig.Experience) {
			origExp := orig.Experience[i]
			// Check bullets
			for bIdx, updBulletObj := range updExp.Bullets {
				updBullet := strings.TrimSpace(updBulletObj.Text)
				if bIdx < len(origExp.Bullets) {
					origBullet := strings.TrimSpace(origExp.Bullets[bIdx].Text)
					if origBullet != updBullet {
						ph := hasPlaceholder(updBullet)
						if ph {
							hasPlaceholders = true
						}
						changes = append(changes, ResumeDiffChange{
							ID:          fmt.Sprintf("diff-exp-%d-b-%d", i, bIdx),
							Path:        fmt.Sprintf("experience[%d].bullets[%d]", i, bIdx),
							Section:     "experience",
							Title:       fmt.Sprintf("%s (Bullet %d)", heading, bIdx+1),
							Before:      origBullet,
							After:       updBullet,
							Reason:      "Strengthened action verbs, removed fluff, and quantified impact",
							Placeholder: ph,
						})
					}
				} else {
					// New bullet appended to existing role
					ph := hasPlaceholder(updBullet)
					if ph {
						hasPlaceholders = true
					}
					changes = append(changes, ResumeDiffChange{
						ID:          fmt.Sprintf("diff-exp-%d-b-%d", i, bIdx),
						Path:        fmt.Sprintf("experience[%d].bullets[%d]", i, bIdx),
						Section:     "experience",
						Title:       fmt.Sprintf("%s (Added Bullet)", heading),
						Before:      "",
						After:       updBullet,
						Reason:      "Added new bullet point",
						Placeholder: ph,
					})
				}
			}
			// Check for deleted bullets in existing role
			for bIdx := len(updExp.Bullets); bIdx < len(origExp.Bullets); bIdx++ {
				origBullet := strings.TrimSpace(origExp.Bullets[bIdx].Text)
				changes = append(changes, ResumeDiffChange{
					ID:          fmt.Sprintf("diff-exp-%d-b-%d-del", i, bIdx),
					Path:        fmt.Sprintf("experience[%d].bullets[%d]", i, bIdx),
					Section:     "experience",
					Title:       fmt.Sprintf("%s (Removed Bullet)", heading),
					Before:      origBullet,
					After:       "",
					Reason:      "Removed redundant bullet point",
					Placeholder: false,
				})
			}
		} else {
			// Entirely new role added
			bulletTexts := make([]string, len(updExp.Bullets))
			for bIdx, b := range updExp.Bullets {
				bulletTexts[bIdx] = b.Text
			}
			allBullets := strings.Join(bulletTexts, "\n• ")
			if len(bulletTexts) > 0 {
				allBullets = "• " + allBullets
			}
			ph := hasPlaceholder(updExp.Role) || hasPlaceholder(updExp.Company) || hasPlaceholder(allBullets)
			if ph {
				hasPlaceholders = true
			}
			changes = append(changes, ResumeDiffChange{
				ID:          fmt.Sprintf("diff-exp-%d", i),
				Path:        fmt.Sprintf("experience[%d]", i),
				Section:     "experience",
				Title:       fmt.Sprintf("Added Role: %s", heading),
				Before:      "",
				After:       allBullets,
				Reason:      "Added new experience role",
				Placeholder: ph,
			})
		}
	}
	// Check for deleted experience roles
	for i := len(upd.Experience); i < len(orig.Experience); i++ {
		origExp := orig.Experience[i]
		roleTitle := strings.TrimSpace(origExp.Role)
		company := strings.TrimSpace(origExp.Company)
		heading := roleTitle
		if company != "" {
			heading = fmt.Sprintf("%s at %s", roleTitle, company)
		}
		if heading == "" {
			heading = fmt.Sprintf("Experience %d", i+1)
		}
		bulletTexts := make([]string, len(origExp.Bullets))
		for bIdx, b := range origExp.Bullets {
			bulletTexts[bIdx] = b.Text
		}
		allBullets := strings.Join(bulletTexts, "\n• ")
		if len(bulletTexts) > 0 {
			allBullets = "• " + allBullets
		}
		changes = append(changes, ResumeDiffChange{
			ID:          fmt.Sprintf("diff-exp-del-%d", i),
			Path:        fmt.Sprintf("experience[%d]", i),
			Section:     "experience",
			Title:       fmt.Sprintf("Removed Role: %s", heading),
			Before:      allBullets,
			After:       "",
			Reason:      "Removed older or redundant experience role",
			Placeholder: false,
		})
	}

	// 3. Projects
	for i, updProj := range upd.Projects {
		name := strings.TrimSpace(updProj.Name)
		if name == "" {
			name = fmt.Sprintf("Project %d", i+1)
		}
		if i < len(orig.Projects) {
			origProj := orig.Projects[i]
			for bIdx, updBulletObj := range updProj.Bullets {
				updBullet := strings.TrimSpace(updBulletObj.Text)
				if bIdx < len(origProj.Bullets) {
					origBullet := strings.TrimSpace(origProj.Bullets[bIdx].Text)
					if origBullet != updBullet {
						ph := hasPlaceholder(updBullet)
						if ph {
							hasPlaceholders = true
						}
						changes = append(changes, ResumeDiffChange{
							ID:          fmt.Sprintf("diff-proj-%d-b-%d", i, bIdx),
							Path:        fmt.Sprintf("projects[%d].bullets[%d]", i, bIdx),
							Section:     "projects",
							Title:       fmt.Sprintf("%s (Bullet %d)", name, bIdx+1),
							Before:      origBullet,
							After:       updBullet,
							Reason:      "Refined project outcome and technologies",
							Placeholder: ph,
						})
					}
				} else {
					ph := hasPlaceholder(updBullet)
					if ph {
						hasPlaceholders = true
					}
					changes = append(changes, ResumeDiffChange{
						ID:          fmt.Sprintf("diff-proj-%d-b-%d", i, bIdx),
						Path:        fmt.Sprintf("projects[%d].bullets[%d]", i, bIdx),
						Section:     "projects",
						Title:       fmt.Sprintf("%s (Added Bullet)", name),
						Before:      "",
						After:       updBullet,
						Reason:      "Added new project bullet",
						Placeholder: ph,
					})
				}
			}
			for bIdx := len(updProj.Bullets); bIdx < len(origProj.Bullets); bIdx++ {
				origBullet := strings.TrimSpace(origProj.Bullets[bIdx].Text)
				changes = append(changes, ResumeDiffChange{
					ID:          fmt.Sprintf("diff-proj-%d-b-%d-del", i, bIdx),
					Path:        fmt.Sprintf("projects[%d].bullets[%d]", i, bIdx),
					Section:     "projects",
					Title:       fmt.Sprintf("%s (Removed Bullet)", name),
					Before:      origBullet,
					After:       "",
					Reason:      "Removed redundant project bullet",
					Placeholder: false,
				})
			}
		} else {
			bulletTexts := make([]string, len(updProj.Bullets))
			for bIdx, b := range updProj.Bullets {
				bulletTexts[bIdx] = b.Text
			}
			allBullets := strings.Join(bulletTexts, "\n• ")
			ph := hasPlaceholder(updProj.Name) || hasPlaceholder(allBullets)
			if ph {
				hasPlaceholders = true
			}
			changes = append(changes, ResumeDiffChange{
				ID:          fmt.Sprintf("diff-proj-%d", i),
				Path:        fmt.Sprintf("projects[%d]", i),
				Section:     "projects",
				Title:       fmt.Sprintf("Added Project: %s", name),
				Before:      "",
				After:       allBullets,
				Reason:      "Added new project entry",
				Placeholder: ph,
			})
		}
	}
	// Check for deleted projects
	for i := len(upd.Projects); i < len(orig.Projects); i++ {
		origProj := orig.Projects[i]
		name := strings.TrimSpace(origProj.Name)
		if name == "" {
			name = fmt.Sprintf("Project %d", i+1)
		}
		changes = append(changes, ResumeDiffChange{
			ID:          fmt.Sprintf("diff-proj-del-%d", i),
			Path:        fmt.Sprintf("projects[%d]", i),
			Section:     "projects",
			Title:       fmt.Sprintf("Removed Project: %s", name),
			Before:      name,
			After:       "",
			Reason:      "Removed project entry",
			Placeholder: false,
		})
	}

	// 4. Skills
	origSkillNames := make([]string, len(orig.Skills))
	for i, s := range orig.Skills {
		origSkillNames[i] = strings.TrimSpace(s.Name)
	}
	updSkillNames := make([]string, len(upd.Skills))
	for i, s := range upd.Skills {
		updSkillNames[i] = strings.TrimSpace(s.Name)
	}
	origStr := strings.Join(origSkillNames, ", ")
	updStr := strings.Join(updSkillNames, ", ")
	if origStr != updStr {
		ph := hasPlaceholder(updStr)
		if ph {
			hasPlaceholders = true
		}
		changes = append(changes, ResumeDiffChange{
			ID:          "diff-skills",
			Path:        "skills",
			Section:     "skills",
			Title:       "Technical Skills",
			Before:      origStr,
			After:       updStr,
			Reason:      "Organized and emphasized high-priority skill proficiencies",
			Placeholder: ph,
		})
	}

	// 5. Education (Bug 1)
	for i, updEdu := range upd.Education {
		school := strings.TrimSpace(updEdu.School)
		degree := strings.TrimSpace(updEdu.Degree)
		heading := degree
		if school != "" {
			if heading != "" {
				heading = fmt.Sprintf("%s at %s", degree, school)
			} else {
				heading = school
			}
		}
		if heading == "" {
			heading = fmt.Sprintf("Education %d", i+1)
		}
		updStr := fmt.Sprintf("%s, %s (%s - %s)", degree, school, updEdu.Start, updEdu.End)
		if updEdu.Details != "" {
			updStr = updStr + "\n" + updEdu.Details
		}

		if i < len(orig.Education) {
			origEdu := orig.Education[i]
			origStr := fmt.Sprintf("%s, %s (%s - %s)", origEdu.Degree, origEdu.School, origEdu.Start, origEdu.End)
			if origEdu.Details != "" {
				origStr = origStr + "\n" + origEdu.Details
			}
			if strings.TrimSpace(origStr) != strings.TrimSpace(updStr) {
				ph := hasPlaceholder(updStr)
				if ph {
					hasPlaceholders = true
				}
				changes = append(changes, ResumeDiffChange{
					ID:          fmt.Sprintf("diff-edu-%d", i),
					Path:        fmt.Sprintf("education[%d]", i),
					Section:     "education",
					Title:       heading,
					Before:      origStr,
					After:       updStr,
					Reason:      "Updated education credentials and details",
					Placeholder: ph,
				})
			}
		} else {
			ph := hasPlaceholder(updStr)
			if ph {
				hasPlaceholders = true
			}
			changes = append(changes, ResumeDiffChange{
				ID:          fmt.Sprintf("diff-edu-%d", i),
				Path:        fmt.Sprintf("education[%d]", i),
				Section:     "education",
				Title:       fmt.Sprintf("Added Education: %s", heading),
				Before:      "",
				After:       updStr,
				Reason:      "Added education entry",
				Placeholder: ph,
			})
		}
	}
	for i := len(upd.Education); i < len(orig.Education); i++ {
		origEdu := orig.Education[i]
		heading := origEdu.Degree
		if origEdu.School != "" {
			if heading != "" {
				heading = fmt.Sprintf("%s at %s", origEdu.Degree, origEdu.School)
			} else {
				heading = origEdu.School
			}
		}
		changes = append(changes, ResumeDiffChange{
			ID:          fmt.Sprintf("diff-edu-del-%d", i),
			Path:        fmt.Sprintf("education[%d]", i),
			Section:     "education",
			Title:       fmt.Sprintf("Removed Education: %s", heading),
			Before:      fmt.Sprintf("%s, %s", origEdu.Degree, origEdu.School),
			After:       "",
			Reason:      "Removed education entry",
			Placeholder: false,
		})
	}

	// 6. Certifications (Bug 2)
	for i, updCert := range upd.Certifications {
		name := strings.TrimSpace(updCert.Name)
		if name == "" {
			name = fmt.Sprintf("Certification %d", i+1)
		}
		updStr := updCert.Display()
		if i < len(orig.Certifications) {
			origCert := orig.Certifications[i]
			origStr := origCert.Display()
			if strings.TrimSpace(origStr) != strings.TrimSpace(updStr) {
				ph := hasPlaceholder(updStr)
				if ph {
					hasPlaceholders = true
				}
				changes = append(changes, ResumeDiffChange{
					ID:          fmt.Sprintf("diff-cert-%d", i),
					Path:        fmt.Sprintf("certifications[%d]", i),
					Section:     "certifications",
					Title:       name,
					Before:      origStr,
					After:       updStr,
					Reason:      "Updated certification credential",
					Placeholder: ph,
				})
			}
		} else {
			ph := hasPlaceholder(updStr)
			if ph {
				hasPlaceholders = true
			}
			changes = append(changes, ResumeDiffChange{
				ID:          fmt.Sprintf("diff-cert-%d", i),
				Path:        fmt.Sprintf("certifications[%d]", i),
				Section:     "certifications",
				Title:       fmt.Sprintf("Added Certification: %s", name),
				Before:      "",
				After:       updStr,
				Reason:      "Added certification entry",
				Placeholder: ph,
			})
		}
	}
	for i := len(upd.Certifications); i < len(orig.Certifications); i++ {
		origCert := orig.Certifications[i]
		changes = append(changes, ResumeDiffChange{
			ID:          fmt.Sprintf("diff-cert-del-%d", i),
			Path:        fmt.Sprintf("certifications[%d]", i),
			Section:     "certifications",
			Title:       fmt.Sprintf("Removed Certification: %s", origCert.Name),
			Before:      origCert.Display(),
			After:       "",
			Reason:      "Removed certification entry",
			Placeholder: false,
		})
	}

	return changes, hasPlaceholders, nil
}
