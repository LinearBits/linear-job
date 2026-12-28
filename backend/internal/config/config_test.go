package config

import "testing"

func TestLoadStandaloneDefaults(t *testing.T) {
	t.Setenv("PORT", "")
	t.Setenv("SERVICE_AUTH_ISSUER", "")
	t.Setenv("SERVICE_AUTH_AUDIENCE", "")
	t.Setenv("CORE_API_URL", "https://core.example.com/ ")

	cfg := LoadStandalone()
	if cfg.Port != "8082" {
		t.Fatalf("Port = %q, want 8082", cfg.Port)
	}
	if cfg.ServiceAuthIssuer != "linear-jobs" {
		t.Fatalf("ServiceAuthIssuer = %q, want linear-jobs", cfg.ServiceAuthIssuer)
	}
	if cfg.ServiceAuthAudience != "linear-core" {
		t.Fatalf("ServiceAuthAudience = %q, want linear-core", cfg.ServiceAuthAudience)
	}
	if cfg.CoreAPIURL != "https://core.example.com" {
		t.Fatalf("CoreAPIURL = %q, want trimmed URL", cfg.CoreAPIURL)
	}
}

func TestLoadTelegramDefaults(t *testing.T) {
	t.Setenv("TELEGRAM_BOT_TOKEN", " tok ")
	t.Setenv("TELEGRAM_API_BASE", "")
	t.Setenv("TELEGRAM_BOT_USERNAME", "@mybot")
	t.Setenv("TELEGRAM_WEBHOOK_SECRET", " sec ")

	tg := LoadTelegram()
	if tg.Token != "tok" || tg.Username != "mybot" || tg.Secret != "sec" {
		t.Fatalf("unexpected telegram config: %+v", tg)
	}
	if tg.APIBase != "https://api.telegram.org" {
		t.Fatalf("APIBase = %q, want default", tg.APIBase)
	}
}

func TestAccessors(t *testing.T) {
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "true")
	if !ResumeObjectStoragePrimary() {
		t.Fatal("expected ResumeObjectStoragePrimary() true")
	}
	t.Setenv("RESUME_OBJECT_STORAGE_PRIMARY", "false")
	if ResumeObjectStoragePrimary() {
		t.Fatal("expected ResumeObjectStoragePrimary() false")
	}
	t.Setenv("MIGRATIONS_DIR", " /tmp/m ")
	if got := MigrationsDir(); got != "/tmp/m" {
		t.Fatalf("MigrationsDir() = %q", got)
	}
	t.Setenv("JOBS_MIN_EXTENSION_VERSION", " 1.2.3 ")
	if got := MinExtensionVersion(); got != "1.2.3" {
		t.Fatalf("MinExtensionVersion() = %q", got)
	}
	t.Setenv("API_PUBLIC_URL", "https://api.example.com/")
	if got := APIPublicURL(); got != "https://api.example.com" {
		t.Fatalf("APIPublicURL() = %q", got)
	}
	t.Setenv("APP_URL", "https://app.example.com/")
	if got := AppURL(); got != "https://app.example.com" {
		t.Fatalf("AppURL() = %q", got)
	}
	t.Setenv("INTERVIEW_REMINDER_MINUTES", " 60,15 ")
	if got := InterviewReminderMinutes(); got != "60,15" {
		t.Fatalf("InterviewReminderMinutes() = %q", got)
	}
}
