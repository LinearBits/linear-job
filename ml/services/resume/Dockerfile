# Standalone Linear Jobs Resume Parser API (FastAPI).
# BUILD FROM ml/services/resume:
#   docker build -t linearml-resume .
FROM python:3.12.16-slim AS base

RUN python -m pip install --no-cache-dir --upgrade 'pip==26.3'

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:$PATH" \
    HOME=/home/linearml \
    HOST=0.0.0.0 \
    PORT=8091

RUN groupadd --gid 10001 linearml \
    && useradd --uid 10001 --gid 10001 --create-home \
        --home-dir /home/linearml --shell /usr/sbin/nologin linearml

WORKDIR /app

FROM base AS builder

RUN pip install --no-cache-dir 'uv==0.13.6' \
    && uv venv /app/.venv

COPY pyproject.toml README.md ./
COPY src src
RUN uv pip install --python /app/.venv/bin/python --no-cache .

FROM base AS runtime

ENV LINEAR_ML_ENVIRONMENT=production \
    RESUME_PARSER_ENVIRONMENT=production \
    RESUME_PARSER_LLM_CONFIG_PATH=/app/.runtime/llm-configs.json

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/.venv /app/.venv
RUN install -d -o 10001 -g 10001 /app/.runtime

USER 10001:10001

EXPOSE 8091
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=15s \
  CMD python -c "import os, urllib.request as u; port = os.environ.get('PORT') or '8091'; u.urlopen(f'http://127.0.0.1:{port}/healthz', timeout=3)"
CMD ["linear-ml-resume"]
