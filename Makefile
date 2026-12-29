.DEFAULT_GOAL := help
.PHONY: browser-check help backend-vet backend-lint backend-test backend-build backend-arch sqlc-unused web-arch arch check sqlc-generate

help:
	@echo "make backend-vet | backend-lint | backend-build | backend-test | backend-arch | sqlc-unused | web-arch | arch | check | sqlc-generate"

GO ?= go

backend-vet:
	GOWORK=off $(GO) -C backend vet ./...

backend-lint:
	cd backend && GOWORK=off golangci-lint run ./...

backend-arch:
	GOWORK=off $(GO) -C backend test ./internal/archtest -count=1

backend-test:
	GOWORK=off $(GO) -C backend test -short ./... -count=1

backend-build:
	GOWORK=off $(GO) -C backend build ./...

sqlc-unused:
	node scripts/check-sqlc-unused.mjs

web-arch:
	node scripts/check-arch.mjs

browser-check:
	npm --prefix browser run check
	npm --prefix browser test
	npm --prefix browser run build

arch: backend-arch sqlc-unused web-arch

check: backend-vet backend-build arch backend-test browser-check

sqlc-generate:
	cd backend && sqlc generate
