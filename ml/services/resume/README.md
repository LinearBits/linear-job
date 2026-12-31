# Linear Resume Parser API

FastAPI service for deterministic document extraction and resume parsing. Users can configure optional external LLM providers. The service discards resume text after responding.

## Run

This service lives in the LinearBits ML hub (`linear-bits/ml/services/resume`). Run it
standalone from the hub workspace root:

```bash
uv sync --package linearml-resume
uv run --package linearml-resume uvicorn linearml_resume.main:app --host 0.0.0.0 --port 8091
```

The comparison screen is the Linear Jobs page at `/jobs/resume-parser`
([source](https://github.com/LinearBits/linear-job/tree/main/web/apps/jobs/shell/resume-parser)).
From the `linear-bits` root, `make start` serves it on `http://localhost:4321/jobs/resume-parser`, and
`make resume-parser-dev` runs this API on `http://localhost:8091` with
`RESUME_PARSER_ALLOWED_ORIGINS` set to the Learn origin.

Build the container from the ML workspace with
`docker build -f services/resume/Dockerfile -t linearml-resume .`.

## Engines

`GET /api/parsers` lists the available engines.

- `unified-v1` is the default parser. It repairs reading order, recognizes sections,
  and applies curated education vocabulary and normalization rules.
- `layout-v1` applies reading-order repair and field normalization. Request it
  explicitly to compare its structured output.

Both engines return the same schema, including awards and publications.
The former local engine IDs `spacy-v1`, `spark-nlp-v1`, `education-ner-v1`,
`skills-ner-v1`, and `sections-v1` return an invalid-parser response with a
migration message. Choose `unified-v1` for an existing client.

Enabled, ready LLM configurations are registered dynamically as `llm-<slug>` parsers. Supported providers are OpenAI-compatible chat completions, Anthropic Messages, and Gemini `generateContent`. No LLM parser or outbound inference request exists until a configuration is enabled with its required URL, model, and credential.

## API

- `GET /healthz` — bounded, single-flight parser/extractor counts and per-engine readiness (`status: degraded` on timeout/error).
- `GET /api/parsers` — parser descriptors.
- `POST /api/parse` — parse UTF-8 resume text with an optional ordered `parserIds` list.
- `GET /api/formats` — supported upload descriptors and limits.
- `POST /api/extract` — extract one multipart `file` into normalized text.
- `GET /api/llm-configs` — list sanitized LLM configurations and readiness.
- `PUT /api/llm-configs/{slug}` — create or update a configuration; omitting `apiKey` preserves the stored credential and sending an empty value clears it.
- `DELETE /api/llm-configs/{slug}` — remove a configuration and its parser.
- `POST /api/llm-configs/{slug}/test` — run a bounded provider connection and response test.

Example:

```bash
curl http://localhost:8091/api/parsers
curl -F 'file=@resume.pdf' http://localhost:8091/api/extract
curl -H 'Content-Type: application/json' \
  -d '{"text":"Jane Doe\njane@example.com\n\nSKILLS\nPython, SQL","parserIds":["unified-v1","layout-v1"]}' \
  http://localhost:8091/api/parse
```

Parse responses preserve requested engine order and include provenance, structured resume fields, diagnostics, and timings. Unavailable, timed-out, and temporarily busy engines return ordered failure entries without discarding successful outputs, including when every selected engine fails.

The extraction registry supports selectable-text PDF, DOCX, ODT, RTF, HTML/HTM, Markdown, and UTF-8 TXT. It does not advertise legacy `.doc` or OCR. Uploads are capped at 25 MiB, multipart data stays in memory, JSON parse bodies are capped at 2 MiB, extracted text is capped at 400,000 characters, and ZIP/XML formats apply expansion and traversal guards. PDF reader setup and text decoding run in a terminable child process with a memory ceiling plus page, content-stream, Form-resource, and font-map expansion limits. `/api/extract` claims its only admission slot before time-bounded multipart parsing, returns `extraction_busy` immediately while occupied, and keeps the slot until a timed-out worker exits.

The PDF reader checks page content, forms and font maps before extracting text. It accepts plain streams, Flate compression and ASCII85 with or without a following Flate decoder. Both decoding steps enforce size limits. Other filter chains return `unsupported_format`.

Errors use `{ "error": { "code": "...", "message": "..." } }`. Resume content and uploaded documents are never logged or persisted.

LLM credentials are stored only in `.runtime/llm-configs.json` with owner-only permissions. They are never returned by the API or logged; responses expose only `hasCredential`, `ready`, and a sanitized readiness reason. Keep `.runtime` on private local storage and configure it with `RESUME_PARSER_LLM_CONFIG_PATH` when the backend working directory is read-only.

## Configuration

Export the variables listed in `.env.example` before starting the service. The `RESUME_PARSER_*_TIMEOUT_SECONDS` settings bound parsing, file extraction, and readiness checks.

For a separately hosted frontend, set `RESUME_PARSER_ALLOWED_ORIGINS` to its exact origin. The
frontend's production `VITE_RESUME_PARSER_API_URL` must include this service's `/api` prefix.

`RESUME_PARSER_LLM_TIMEOUT_SECONDS` bounds each provider request to at most 60 seconds. Provider base URLs must be valid HTTP(S) URLs without embedded credentials, query strings, or fragments.

## Verify

```bash
make resume-parser-check
```

Run it from the `linear-bits` root. It covers this Python service only. The comparison screen is tested with
Linear Jobs.
