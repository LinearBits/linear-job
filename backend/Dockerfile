# syntax=docker/dockerfile:1
# Standalone Linear Jobs backend image (independent scope deployment).
# Build from the parent workspace root containing linear-bits/ and linear-job/:
#   docker build -f linear-job/backend/Dockerfile -t linear-jobs-backend .

FROM golang:1.26.11-bookworm AS build
ENV GOWORK=off CGO_ENABLED=0

WORKDIR /src/linear-job/backend
COPY linear-bits/backend/shared/go.* /src/linear-bits/backend/shared/
COPY linear-job/backend/go.* ./
COPY linear-bits/backend/shared/ /src/linear-bits/backend/shared/
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY linear-job/backend/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    mkdir -p /out/bin \
 && go build -ldflags="-s -w" -o /out/bin/jobs-server ./cmd/server \
 && go build -ldflags="-s -w" -o /out/bin/jobs-migrate ./cmd/migrate

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 linear \
 && useradd --system --uid 10001 --gid linear --home /home/linear --create-home linear

WORKDIR /app
COPY --from=build /out/bin/jobs-server /out/bin/jobs-migrate /usr/local/bin/
COPY --from=build /src/linear-job/backend/db/migrations /app/migrations

ENV PORT=8082 \
    MIGRATIONS_DIR=/app/migrations

USER 10001:10001
EXPOSE 8082
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=10s \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${PORT:-8082} && printf 'GET /healthz HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && head -n1 <&3 | grep -q ' 200 '"]

CMD ["jobs-server"]
