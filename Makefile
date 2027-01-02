.DEFAULT_GOAL := help
.PHONY: browser-check help backend-vet backend-lint backend-test backend-build backend-arch sqlc-unused web-arch web-typecheck web-format arch check sqlc-generate

help:
	@echo "make backend-vet | backend-lint | backend-build | backend-test | backend-arch | sqlc-unused | web-arch | web-typecheck | web-format | arch | check | sqlc-generate"

GO ?= go
GO_TEST_COUNT ?=
BACKEND_TEST_EXCLUDE ?=

backend-vet:
	GOWORK=off $(GO) -C backend vet ./...

backend-lint:
	cd backend && GOWORK=off golangci-lint run ./...

backend-arch:
	GOWORK=off $(GO) -C backend test ./internal/archtest -count=1

backend-test:
	@set -e; if [ -n '$(value BACKEND_TEST_EXCLUDE)' ]; then \
		all_pkgs=$$(GOWORK=off $(GO) -C backend list ./...); \
		pkgs=$$(printf '%s\n' "$$all_pkgs" | grep -vE '$(value BACKEND_TEST_EXCLUDE)'); \
		GOWORK=off $(GO) -C backend test -short $(if $(GO_TEST_COUNT),-count=$(GO_TEST_COUNT),) $$pkgs; \
	else \
		GOWORK=off $(GO) -C backend test -short $(if $(GO_TEST_COUNT),-count=$(GO_TEST_COUNT),) ./...; \
	fi

backend-build:
	GOWORK=off $(GO) -C backend build ./...

sqlc-unused:
	node scripts/check-sqlc-unused.mjs

web-arch:
	node scripts/check-arch.mjs

web-typecheck:
	npm --prefix web run typecheck

web-format:
	@if [ -x ../linear-bits/node_modules/.bin/oxfmt ]; then \
		../linear-bits/node_modules/.bin/oxfmt --check web/apps web/jobsPlatform web/modules web/standalone; \
	else \
		echo "skip web-format: ../linear-bits/node_modules/.bin/oxfmt not present"; \
	fi

browser-check:
	npm --prefix browser run check
	npm --prefix browser test
	npm --prefix browser run build

arch: backend-arch sqlc-unused web-arch

check:
	@set -e; logdir=$$(mktemp -d); trap 'rm -rf -- "$$logdir"' EXIT; \
	$(MAKE) --no-print-directory backend-vet >"$$logdir/vet.log" 2>&1 & p_vet=$$!; \
	$(MAKE) --no-print-directory backend-build >"$$logdir/build.log" 2>&1 & p_build=$$!; \
	$(MAKE) --no-print-directory arch >"$$logdir/arch.log" 2>&1 & p_arch=$$!; \
	$(MAKE) --no-print-directory backend-test BACKEND_TEST_EXCLUDE='/internal/archtest(/|$$)' >"$$logdir/test.log" 2>&1 & p_test=$$!; \
	$(MAKE) --no-print-directory browser-check >"$$logdir/browser.log" 2>&1 & p_browser=$$!; \
	rc=0; for pair in "vet:$$p_vet" "build:$$p_build" "arch:$$p_arch" "test:$$p_test" "browser:$$p_browser"; do \
		name="$${pair%%:*}"; pid="$${pair#*:}"; \
		if ! wait "$$pid"; then rc=1; echo "--- FAILED: $$name ---" >&2; fi; \
		cat "$$logdir/$$name.log"; \
	done; exit $$rc

sqlc-generate:
	cd backend && sqlc generate
