import type { ResumeTerm } from '@/platform/api/resumesApi';

export interface ParserDescriptor {
  id: string;
  name: string;
  version: string;
  kind: string;
  description: string;
  capabilities: string[];
}

export interface ParsedExperience {
  role: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  highlights: string[];
}

export interface ParsedEducation {
  institution: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  location?: string;
}

export interface ParsedProject {
  name: string;
  description: string;
  technologies: string[];
  link: string;
}

export interface ParsedResume {
  name: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
  summary: string;
  skills: string[];
  experience: ParsedExperience[];
  education: ParsedEducation[];
  projects: ParsedProject[];
  awards?: string[];
  publications?: string[];
  certifications: string[];
  languages: string[];
  /** The reader's notes on this résumé's own terms, shown on hover. */
  glossary?: ResumeTerm[];
}

export interface ParseDiagnostics {
  confidence?: number;
  recognizedSections: string[];
  missingFields: string[];
  warnings: string[];
  metrics: Record<string, number>;
}

export interface ParserResult {
  parser: ParserDescriptor;
  resume: ParsedResume;
  diagnostics: ParseDiagnostics;
  durationMs: number;
}

export interface FileFormatDescriptor {
  id: string;
  label: string;
  extensions: string[];
  mimeTypes: string[];
  maxBytes: number;
  description: string;
  limitations: string[];
}

interface ExtractedFile {
  name: string;
  formatId: string;
  mediaType: string;
  sizeBytes: number;
}

export interface ExtractResponse {
  file: ExtractedFile;
  text: string;
  warnings: string[];
  metrics: Record<string, number>;
}
