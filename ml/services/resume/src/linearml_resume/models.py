from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictStr

NonNegativeNumber = Annotated[float, Field(ge=0)]


class APIModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class ParserDescriptor(APIModel):
    id: str
    name: str
    version: str
    kind: str
    description: str = ""
    capabilities: list[str] = Field(default_factory=list)


class ParsedExperience(APIModel):
    role: str = ""
    company: str = ""
    location: str = ""
    start_date: str = Field("", alias="startDate")
    end_date: str = Field("", alias="endDate")
    current: bool = False
    highlights: list[str] = Field(default_factory=list)


class ParsedEducation(APIModel):
    institution: str = ""
    degree: str = ""
    field: str = ""
    location: str = ""
    start_date: str = Field("", alias="startDate")
    end_date: str = Field("", alias="endDate")


class ParsedProject(APIModel):
    name: str = ""
    description: str = ""
    technologies: list[str] = Field(default_factory=list)
    link: str = ""


class ParsedResume(APIModel):
    name: str = ""
    headline: str = ""
    email: str = ""
    phone: str = ""
    location: str = ""
    links: list[str] = Field(default_factory=list)
    summary: str = ""
    skills: list[str] = Field(default_factory=list)
    experience: list[ParsedExperience] = Field(default_factory=list)
    education: list[ParsedEducation] = Field(default_factory=list)
    projects: list[ParsedProject] = Field(default_factory=list)
    awards: list[str] = Field(default_factory=list)
    publications: list[str] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    languages: list[str] = Field(default_factory=list)


class ParseDiagnostics(APIModel):
    confidence: Annotated[float, Field(ge=0, le=1)] = 0
    recognized_sections: list[str] = Field(default_factory=list, alias="recognizedSections")
    missing_fields: list[str] = Field(default_factory=list, alias="missingFields")
    warnings: list[str] = Field(default_factory=list)
    metrics: dict[str, NonNegativeNumber] = Field(default_factory=dict)


class ParseRequest(APIModel):
    text: StrictStr
    parser_ids: list[StrictStr] | None = Field(None, alias="parserIds")


class ErrorBody(APIModel):
    code: str
    message: str


class ParserResult(APIModel):
    parser: ParserDescriptor
    resume: ParsedResume
    diagnostics: ParseDiagnostics
    duration_ms: NonNegativeNumber = Field(alias="durationMs")


class ParserFailure(APIModel):
    parser: ParserDescriptor
    error: ErrorBody
    duration_ms: NonNegativeNumber = Field(alias="durationMs")


class ParseResponse(APIModel):
    request_id: str = Field(alias="requestId")
    duration_ms: NonNegativeNumber = Field(alias="durationMs")
    results: list[ParserResult]
    failures: list[ParserFailure] | None = None
    # Present when 2+ parsers succeed — confidence-weighted ensemble resume.
    merged: ParserResult | None = None


class ParsersResponse(APIModel):
    parsers: list[ParserDescriptor]


class LLMConfigView(APIModel):
    slug: str
    parser_id: str = Field(alias="parserId")
    name: str
    provider: Literal["openai-compatible", "anthropic", "gemini"]
    enabled: bool
    base_url: str = Field(alias="baseUrl")
    model: str
    options: dict[str, float | int] = Field(default_factory=dict)
    has_credential: bool = Field(alias="hasCredential")
    ready: bool
    readiness: str


class LLMConfigsResponse(APIModel):
    configs: list[LLMConfigView]


class LLMConfigResponse(APIModel):
    config: LLMConfigView


class LLMConfigUpsert(APIModel):
    name: StrictStr
    provider: Literal["openai-compatible", "anthropic", "gemini"]
    enabled: bool = False
    base_url: StrictStr = Field("", alias="baseUrl")
    model: StrictStr = ""
    api_key: SecretStr | None = Field(None, alias="apiKey")
    options: dict[str, float | int] = Field(default_factory=dict)


class LLMConfigTestResponse(APIModel):
    ok: bool
    message: str


class FileFormatDescriptor(APIModel):
    id: str
    label: str
    extensions: list[str]
    mime_types: list[str] = Field(alias="mimeTypes")
    max_bytes: int = Field(alias="maxBytes", ge=0)
    description: str = ""
    limitations: list[str] = Field(default_factory=list)


class FormatsResponse(APIModel):
    formats: list[FileFormatDescriptor]
    max_upload_bytes: int = Field(alias="maxUploadBytes", ge=0)


class ExtractedFile(APIModel):
    name: str
    format_id: str = Field(alias="formatId")
    media_type: str = Field(alias="mediaType")
    size_bytes: int = Field(alias="sizeBytes", ge=0)


class ExtractResponse(APIModel):
    file: ExtractedFile
    text: str
    warnings: list[str] = Field(default_factory=list)
    metrics: dict[str, NonNegativeNumber] = Field(default_factory=dict)


class HealthResponse(APIModel):
    status: str
    parsers: int = Field(ge=0)
    extractors: int = Field(ge=0)
    engines: dict[str, Any] | None = None


class ErrorEnvelope(APIModel):
    error: ErrorBody
