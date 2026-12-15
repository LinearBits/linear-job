package jobs

import "strings"

// sharedTenantDomains are registrable domains that host many unrelated
// tenants, so mail or a page under one proves nothing about any employer:
// anyone can make a Google Form, a Typeform or a SharePoint site and have it
// mail the candidate from the platform's own, DKIM-signed domain. None is
// ever allowlisted as a registrable domain. The value says whether a tenant
// host (acme.fa.us2.oraclecloud.com), when it is an apply site's own, still
// speaks for the site. False covers every host the extension refuses to open
// from mail (keep the two lists in step), and platforms whose tenants share
// hosts (docs.google.com/forms/...).
var sharedTenantDomains = map[string]bool{
	// Mailboxes anyone can send from.
	"gmail.com": false, "googlemail.com": false, "yahoo.com": false, "outlook.com": false,
	"hotmail.com": false, "live.com": false, "msn.com": false, "icloud.com": false,
	"me.com": false, "aol.com": false, "proton.me": false, "protonmail.com": false,
	"gmx.com": false, "gmx.de": false, "mail.com": false, "yandex.com": false, "yandex.ru": false,
	"zoho.com": false, "zohomail.com": false, "fastmail.com": false, "fastmail.fm": false,
	"mail.ru": false, "qq.com": false, "163.com": false, "126.com": false, "web.de": false,
	// Scheduling anyone can book through.
	"calendly.com": false, "cal.com": false, "doodle.com": false, "youcanbook.me": false,
	// Forms, documents, short links and hosting anyone can publish on.
	"google.com": false, "forms.gle": false, "goo.gl": false, "g.co": false, "youtube.com": false,
	"googleusercontent.com": false, "googleapis.com": false,
	"office.com": false, "office365.com": false, "office.net": false, "microsoft.com": false,
	"microsoft365.com": false, "microsoftonline.com": false, "sharepoint.com": false,
	"onedrive.com": false, "1drv.ms": false, "cloud.microsoft": false,
	"typeform.com": false, "notion.so": false, "notion.site": false, "airtable.com": false,
	"jotform.com": false, "surveymonkey.com": false, "tally.so": false, "formstack.com": false,
	"wufoo.com": false, "cognitoforms.com": false, "hsforms.com": false, "dropbox.com": false,
	"box.com": false, "wetransfer.com": false, "docsend.com": false, "canva.com": false,
	"github.com": false, "gitlab.com": false, "medium.com": false, "amazonaws.com": false,
	"bit.ly": false, "tinyurl.com": false, "t.co": false, "linktr.ee": false, "ow.ly": false, "is.gd": false,
	"github.io": false, "gitlab.io": false, "herokuapp.com": false, "vercel.app": false,
	"netlify.app": false, "pages.dev": false, "workers.dev": false, "web.app": false,
	"firebaseapp.com": false, "appspot.com": false, "azurewebsites.net": false,
	"cloudfront.net": false, "wixsite.com": false, "squarespace.com": false,
	"webflow.io": false, "carrd.co": false, "framer.website": false,
	// Hosting where each tenant gets a host of its own.
	"cloudapp.net": true, "oraclecloud.com": true, "blogspot.com": true, "wordpress.com": true,
	"myshopify.com": true, "atlassian.net": true, "zendesk.com": true, "freshdesk.com": true,
	"force.com": true, "glitch.me": true, "onrender.com": true, "fly.dev": true,
	"surge.sh": true, "canva.site": true,
}

// verificationOrigin is the allowlist key for a host: its registrable domain,
// or on a shared multi-tenant domain the tenant's own host, or "" when the
// host speaks for no single tenant. A job board speaks for none: an
// application's source page there names the board, not the employer.
func verificationOrigin(host string) string {
	domain := registrableDomain(host)
	if aiApplyJobBoardHost(domain) {
		return ""
	}
	subdomainTenants, shared := sharedTenantDomains[domain]
	if domain == "" || !shared {
		return domain
	}
	h := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
	if !subdomainTenants || h == domain || strings.HasPrefix(h, "www.") {
		return ""
	}
	return h
}
