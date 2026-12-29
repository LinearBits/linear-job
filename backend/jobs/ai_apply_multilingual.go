package jobs

import (
	"regexp"
	"strings"
	"unicode"
)

// multilingualSensitiveRe blocks automatic AI drafting for legal, attestation,
// signature, background, citizenship, age, demographic, health, union, and
// political questions across ES, FR, DE, PT, IT, and NL (complementing the
// English regexes in ai_apply_logic.go; MISSING_FEATURES #159).
var multilingualSensitiveRe = regexp.MustCompile(`(?i)` +
	// ES (Spanish)
	`\b(?:antecedentes(?: penales)?|delito|condena|pruebas? de drogas?|no competencia|arbitraje|confidencialidad|autorizacion de seguridad|ciudadania|nacionalidad|fecha de nacimiento|mayor de \d{2}|edad|firma|firmar|certifico|declaro|reconozco|genero|sexo|discapacidad|veterano|raza|etnia|orientacion sexual|transgenero|religion|embaraz|estado civil|hijos|salud|medic|sindicat|politica|politico)\b|` + //nolint:misspell // Spanish keyword (orientacion)
	// FR (French)
	`\b(?:casier judiciaire|antecedents|condamnation|depistage|non concurrence|arbitrage|confidentialite|habilitation|citoyennete|nationalite|date de naissance|age legal|signature|signer|certifie|atteste|declare|reconnais|genre|sexe|handicap|ancien combattant|veteran|race|origine ethnique|ethnique|orientation sexuelle|transgenre|religion|grossesse|enceinte|situation familiale|etat civil|enfants|sante|medical|syndicat|politique)\b|` + //nolint:misspell // French keyword (condamnation)
	// DE (German)
	`\b(?:vorstrafen|fuhrungszeugnis|straftat|drogentest|wettbewerbsverbot|schiedsgericht|vertraulichkeit|sicherheitsuberprufung|staatsangehorigkeit|staatsburgerschaft|geburtsdatum|volljahrig|alter|unterschrift|unterschreiben|bestatige|versichere|erklare|geschlecht|behinderung|schwerbehindert|veteran|rasse|ethnisch|sexuelle orientierung|transgender|religion|schwanger|familienstand|kinder|gesundheit|medizinisch|gewerkschaft|politisch)\b|` +
	// PT (Portuguese)
	`\b(?:antecedentes(?: criminais)?|crime|condenacao|exame toxicologico|nao concorrencia|arbitragem|confidencialidade|cidadania|nacionalidade|data de nascimento|maior de \d{2}|idade|assinatura|assinar|certifico|declaro|reconheco|genero|sexo|deficiencia|veterano|raca|etnia|orientacao sexual|transgenero|religiao|gravidez|gravid[ao]|gestante|estado civil|filhos|saude|medic|sindicato|politica)\b|` +
	// IT (Italian)
	`\b(?:precedenti penali|casellario|condanna|test antidroga|non concorrenza|arbitrato|riservatezza|cittadinanza|nazionalita|data di nascita|maggiorenne|eta|firma|firmare|certifico|dichiaro|riconosco|genere|sesso|disabilita|veterano|razza|etnia|orientamento sessuale|transgender|religione|gravidanza|stato civile|figli|salute|medic|sindacato|politica)\b|` +
	// NL (Dutch)
	`\b(?:strafblad|vog|veroordeling|drugstest|concurrentiebeding|arbitrage|geheimhouding|veiligheidsonderzoek|nationaliteit|staatsburgerschap|geboortedatum|ouder dan \d{2}|leeftijd|handtekening|ondertekenen|verklaar|bevestig|geslacht|handicap|beperking|veteraan|ras|etniciteit|seksuele geaardheid|transgender|religie|zwanger|burgerlijke staat|kinderen|gezondheid|medisch|vakbond|politiek)\b`)

// foldLatinDiacritics strips combining marks from common Western European
// Latin letters so accented ES/FR/DE/PT/IT/NL prompts match ASCII patterns.
func foldLatinDiacritics(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range strings.ToLower(s) {
		switch r {
		case 'á', 'à', 'â', 'ä', 'ã', 'å':
			b.WriteByte('a')
		case 'é', 'è', 'ê', 'ë':
			b.WriteByte('e')
		case 'í', 'ì', 'î', 'ï':
			b.WriteByte('i')
		case 'ó', 'ò', 'ô', 'ö', 'õ':
			b.WriteByte('o')
		case 'ú', 'ù', 'û', 'ü':
			b.WriteByte('u')
		case 'ç':
			b.WriteByte('c')
		case 'ñ':
			b.WriteByte('n')
		case 'ß':
			b.WriteString("ss")
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

// isMultilingualOrUncoveredSensitive fails closed on sensitive topics across
// EN/ES/FR/DE/PT/IT/NL and on scripts whose languages the rules do not cover.
func isMultilingualOrUncoveredSensitive(label string) bool {
	if multilingualSensitiveRe.MatchString(foldLatinDiacritics(label)) {
		return true
	}
	// Fail closed for scripts outside the Latin-script ruleset so AI never
	// auto-drafts a legal/demographic answer in an uncovered language.
	return strings.ContainsFunc(label, func(r rune) bool {
		return unicode.IsLetter(r) && !unicode.Is(unicode.Latin, r)
	})
}
