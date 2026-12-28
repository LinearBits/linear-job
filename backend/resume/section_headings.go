package resume

import "strings"

type sectionKind string

const (
	sectionSummary  sectionKind = "summary"
	sectionSkills   sectionKind = "skills"
	sectionExp      sectionKind = "experience"
	sectionProjects sectionKind = "projects"
	sectionEdu      sectionKind = "education"
	sectionCerts    sectionKind = "certifications"
)

func looksLikeSectionHeader(line string) bool {
	_, ok := classifySectionHeader(line)
	return ok
}

func classifySectionHeader(line string) (sectionKind, bool) {
	s := strings.TrimSpace(line)
	if s == "" || len(s) > 48 {
		return "", false
	}
	// Headers are usually short title-case / ALL CAPS lines, sometimes with trailing colon.
	s = strings.TrimRight(s, ":")
	compact := strings.ToLower(strings.Join(strings.Fields(s), " "))
	switch compact {
	case "summary", "professional summary", "profile", "about", "about me", "objective", "career objective":
		return sectionSummary, true
	case "skills", "technical skills", "core skills", "key skills", "technologies", "tech stack", "expertise":
		return sectionSkills, true
	case "experience", "work experience", "professional experience", "employment", "work history", "employment history":
		return sectionExp, true
	case "projects", "personal projects", "selected projects", "key projects":
		return sectionProjects, true
	case "education", "academic background", "academics":
		return sectionEdu, true
	case "certifications", "certificates", "licenses", "licenses & certifications", "licenses and certifications":
		return sectionCerts, true
	default:
		kind, ok := localizedSectionHeaders[compact]
		return kind, ok
	}
}

// localizedSectionHeaders are section headings in Spanish, French, German,
// Portuguese, Italian, Dutch and Arabic, lowercased.
var localizedSectionHeaders = map[string]sectionKind{
	"resumen": sectionSummary, "perfil": sectionSummary, "perfil profesional": sectionSummary, "sobre mí": sectionSummary,
	"profil": sectionSummary, "profil professionnel": sectionSummary, "à propos": sectionSummary,
	"zusammenfassung": sectionSummary, "kurzprofil": sectionSummary, "über mich": sectionSummary,
	"resumo": sectionSummary, "resumo profissional": sectionSummary, "sobre mim": sectionSummary, //nolint:misspell // Portuguese heading
	"profilo": sectionSummary, "profilo professionale": sectionSummary, "sommario": sectionSummary,
	"profiel": sectionSummary, "samenvatting": sectionSummary, "over mij": sectionSummary,
	"الملخص": sectionSummary, "نبذة": sectionSummary, "نبذة عني": sectionSummary, "الملف الشخصي": sectionSummary,

	"habilidades": sectionSkills, "competencias": sectionSkills, "aptitudes": sectionSkills, "conocimientos": sectionSkills,
	"compétences": sectionSkills, "compétences techniques": sectionSkills,
	"kenntnisse": sectionSkills, "fähigkeiten": sectionSkills, "fachkenntnisse": sectionSkills, "kompetenzen": sectionSkills,
	"competências": sectionSkills,
	"competenze":   sectionSkills, "competenze tecniche": sectionSkills, //nolint:misspell // Italian heading
	"vaardigheden": sectionSkills, "competenties": sectionSkills,
	"المهارات": sectionSkills, "المهارات التقنية": sectionSkills,

	"experiencia": sectionExp, "experiencia laboral": sectionExp, "experiencia profesional": sectionExp,
	"expérience": sectionExp, "expériences": sectionExp, "expérience professionnelle": sectionExp, "expériences professionnelles": sectionExp,
	"berufserfahrung": sectionExp, "erfahrung": sectionExp, "berufliche erfahrung": sectionExp, "werdegang": sectionExp, "beruflicher werdegang": sectionExp,
	"experiência": sectionExp, "experiência profissional": sectionExp, //nolint:misspell // Portuguese heading
	"esperienza": sectionExp, "esperienze": sectionExp, "esperienza professionale": sectionExp, "esperienze lavorative": sectionExp, "esperienza lavorativa": sectionExp,
	"werkervaring": sectionExp, "ervaring": sectionExp, "professionele ervaring": sectionExp,
	"الخبرة": sectionExp, "الخبرات": sectionExp, "الخبرة العملية": sectionExp, "الخبرات العملية": sectionExp, "الخبرة المهنية": sectionExp,

	"proyectos": sectionProjects, "projets": sectionProjects, "projekte": sectionProjects, "projetos": sectionProjects,
	"progetti": sectionProjects, "projecten": sectionProjects, "المشاريع": sectionProjects,

	"educación": sectionEdu, "formación": sectionEdu, "formación académica": sectionEdu,
	"formation": sectionEdu, "études": sectionEdu, "éducation": sectionEdu,
	"ausbildung": sectionEdu, "bildung": sectionEdu, "bildungsweg": sectionEdu, "studium": sectionEdu,
	"educação": sectionEdu, "formação": sectionEdu, "formação acadêmica": sectionEdu, "formação académica": sectionEdu,
	"istruzione": sectionEdu, "formazione": sectionEdu,
	"opleiding": sectionEdu, "opleidingen": sectionEdu,
	"التعليم": sectionEdu, "المؤهلات العلمية": sectionEdu, "المؤهلات": sectionEdu,

	"certificaciones": sectionCerts, "certificats": sectionCerts, "zertifikate": sectionCerts, "zertifizierungen": sectionCerts, //nolint:misspell // French heading
	"certificações": sectionCerts, "certificazioni": sectionCerts, "certificaten": sectionCerts, "الشهادات": sectionCerts,
}
