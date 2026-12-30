// Package config centralizes environment variable parsing for Linear Jobs.
package config

import (
	"os"
	"strings"
)

// TelegramConfig holds Telegram bot connector settings.
type TelegramConfig struct {
	Token    string
	APIBase  string
	Username string
	Secret   string
}

// ResumeObjectStoragePrimary reports whether durable object storage may
// replace database-stored résumé originals.
func ResumeObjectStoragePrimary() bool {
	return os.Getenv("RESUME_OBJECT_STORAGE_PRIMARY") == "true"
}

// ResumePDFEngine returns the configured resume PDF backend override (e.g. "typst").
func ResumePDFEngine() string {
	return strings.TrimSpace(os.Getenv("LINEAR_RESUME_PDF_ENGINE"))
}

// MigrationsDir returns an optional filesystem override for migration SQL files.
func MigrationsDir() string {
	return strings.TrimSpace(os.Getenv("MIGRATIONS_DIR"))
}

// MinExtensionVersion returns the raw JOBS_MIN_EXTENSION_VERSION value.
func MinExtensionVersion() string {
	return strings.TrimSpace(os.Getenv("JOBS_MIN_EXTENSION_VERSION"))
}

// APIPublicURL returns the configured external API base URL without trailing slash.
func APIPublicURL() string {
	return strings.TrimRight(strings.TrimSpace(os.Getenv("API_PUBLIC_URL")), "/")
}

// AppURL returns the configured web app base URL without trailing slash.
func AppURL() string {
	return strings.TrimRight(strings.TrimSpace(os.Getenv("APP_URL")), "/")
}

// TrustProxyHeaders reports whether forwarded proxy headers such as
// X-Forwarded-Proto may be trusted.
func TrustProxyHeaders() bool {
	return parseBoolEnv(os.Getenv("TRUST_PROXY_HEADERS"))
}

// LoadTelegram reads Telegram bot settings from environment variables.
func LoadTelegram() TelegramConfig {
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("TELEGRAM_API_BASE")), "/")
	if base == "" {
		base = "https://api.telegram.org"
	}
	return TelegramConfig{
		Token:    strings.TrimSpace(os.Getenv("TELEGRAM_BOT_TOKEN")),
		APIBase:  base,
		Username: strings.TrimPrefix(strings.TrimSpace(os.Getenv("TELEGRAM_BOT_USERNAME")), "@"),
		Secret:   strings.TrimSpace(os.Getenv("TELEGRAM_WEBHOOK_SECRET")),
	}
}

// InterviewReminderMinutes returns the raw comma-separated reminder lead list.
func InterviewReminderMinutes() string {
	return strings.TrimSpace(os.Getenv("INTERVIEW_REMINDER_MINUTES"))
}

// StandaloneConfig holds configuration for standalone cmd/server and cmd/migrate.
type StandaloneConfig struct {
	DatabaseURL              string
	Port                     string
	CoreAPIURL               string
	InternalServiceJWTSecret string
	ServiceAuthIssuer        string
	ServiceAuthAudience      string
	LogFormat                string
	LogLevel                 string
	OpenAIAPIKey             string
	OpenAIModel              string
	ResendAPIKey             string
	SMTPFrom                 string
	ResendWebhookSecret      string
	ApplyMailDomain          string
	CareersMailDomain        string
	TrustProxyHeaders        bool
	AllowedOrigins           []string
}

// LoadStandalone reads standalone Linear Jobs server/migration configuration.
func LoadStandalone() StandaloneConfig {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8082"
	}
	coreURL := strings.TrimSpace(os.Getenv("CORE_API_URL"))
	if coreURL == "" {
		coreURL = strings.TrimSpace(os.Getenv("CORE_PLATFORM_URL"))
	}
	smtpFrom := strings.TrimSpace(os.Getenv("SMTP_FROM"))
	applyDomain := strings.TrimSpace(os.Getenv("APPLY_MAIL_DOMAIN"))
	issuer := strings.TrimSpace(os.Getenv("SERVICE_AUTH_ISSUER"))
	if issuer == "" {
		issuer = "linear-jobs"
	}
	audience := strings.TrimSpace(os.Getenv("SERVICE_AUTH_AUDIENCE"))
	if audience == "" {
		audience = "linear-core"
	}
	var allowedOrigins []string
	for _, raw := range strings.Split(os.Getenv("ALLOWED_ORIGINS"), ",") {
		if o := strings.TrimRight(strings.TrimSpace(raw), "/"); o != "" {
			allowedOrigins = append(allowedOrigins, strings.ToLower(o))
		}
	}
	return StandaloneConfig{
		DatabaseURL:              strings.TrimSpace(os.Getenv("DATABASE_URL")),
		Port:                     port,
		CoreAPIURL:               strings.TrimRight(coreURL, "/"),
		InternalServiceJWTSecret: strings.TrimSpace(os.Getenv("INTERNAL_SERVICE_JWT_SECRET")),
		ServiceAuthIssuer:        issuer,
		ServiceAuthAudience:      audience,
		LogFormat:                strings.TrimSpace(os.Getenv("LOG_FORMAT")),
		LogLevel:                 strings.TrimSpace(os.Getenv("LOG_LEVEL")),
		OpenAIAPIKey:             strings.TrimSpace(os.Getenv("OPENAI_API_KEY")),
		OpenAIModel:              strings.TrimSpace(os.Getenv("OPENAI_MODEL")),
		ResendAPIKey:             strings.TrimSpace(os.Getenv("RESEND_API_KEY")),
		SMTPFrom:                 smtpFrom,
		ResendWebhookSecret:      strings.TrimSpace(os.Getenv("RESEND_WEBHOOK_SECRET")),
		ApplyMailDomain:          applyDomain,
		CareersMailDomain:        strings.TrimSpace(os.Getenv("CAREERS_MAIL_DOMAIN")),
		TrustProxyHeaders:        parseBoolEnv(os.Getenv("TRUST_PROXY_HEADERS")),
		AllowedOrigins:           allowedOrigins,
	}
}

func parseBoolEnv(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes":
		return true
	default:
		return false
	}
}
