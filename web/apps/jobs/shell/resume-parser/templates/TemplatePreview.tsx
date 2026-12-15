import type { CSSProperties } from 'react';
import type { ParsedResume } from '../lib/types';
import { resumeTemplateEngine } from './templateEngine';
import type { ResumeTemplate, ResumeWidgetId } from './types';

export const TEMPLATE_SAMPLE_RESUME: ParsedResume = {
  name: 'Maya Chen',
  headline: 'Staff Product Engineer',
  email: 'maya.chen@example.com',
  phone: '+1 312 555 0142',
  location: 'Chicago, IL',
  links: ['mayachen.dev'],
  summary: 'Builds calm, high-leverage products and the systems that keep them reliable.',
  skills: ['TypeScript', 'React', 'Python', 'Distributed systems'],
  experience: [
    {
      role: 'Staff Product Engineer',
      company: 'Northstar Labs',
      location: 'Chicago, IL',
      startDate: '2022',
      endDate: '',
      current: true,
      highlights: ['Led a platform redesign that cut workflow time by 38%.'],
    },
  ],
  education: [
    {
      institution: 'University of Illinois',
      degree: 'B.S.',
      field: 'Computer Science',
      startDate: '2013',
      endDate: '2017',
    },
  ],
  projects: [
    {
      name: 'Signal Kit',
      description: 'Open-source observability toolkit.',
      technologies: ['TypeScript', 'OpenTelemetry'],
      link: 'github.com/maya/signal-kit',
    },
  ],
  certifications: ['AWS Solutions Architect'],
  languages: ['English', 'Mandarin'],
};

export interface TemplatePreviewProps {
  readonly template: ResumeTemplate;
  readonly resume?: ParsedResume | undefined;
  readonly widgetIds?: readonly ResumeWidgetId[] | undefined;
  readonly detailed?: boolean | undefined;
}

export function TemplatePreview({
  template,
  resume = TEMPLATE_SAMPLE_RESUME,
  widgetIds,
  detailed = false,
}: TemplatePreviewProps) {
  const expanded = resumeTemplateEngine.expand(resume, template, widgetIds);
  const visibleWidgets = expanded.widgets.filter((widget) => !widget.empty);
  return (
    <div
      className={`template-preview template-preview--${template.theme.density} template-preview--${template.layout}${detailed ? ' template-preview--detailed' : ''}`}
      style={
        {
          '--template-accent': template.theme.accent,
          '--template-ink': template.theme.ink,
          '--template-muted': template.theme.muted,
          '--template-paper': template.theme.paper,
          '--template-heading': template.theme.headingFont,
          '--template-body': template.theme.bodyFont,
        } as CSSProperties
      }
      role="img"
      aria-label={`${template.name} ${template.format} preview`}
    >
      <header className="template-preview__header">
        <div>
          <h3>{resume.name || 'Candidate name'}</h3>
          <p>{resume.headline || 'Professional headline'}</p>
        </div>
        <span>{resume.location}</span>
      </header>
      <div className="template-preview__rule" />
      <div className="template-preview__sections">
        {visibleWidgets.slice(0, detailed ? visibleWidgets.length : 5).map((widget) => (
          <section
            key={widget.id}
            className={`template-preview__section template-preview__section--${widget.id}`}
          >
            <h4>{widget.label}</h4>
            <div>
              {widget.blocks.slice(0, detailed ? 3 : 1).map((block, index) => {
                if (block.kind === 'paragraph') return <p key={index}>{block.text}</p>;
                if (block.kind === 'list') {
                  if (widget.id === 'skills') {
                    return (
                      <div key={index} className="template-preview__chips">
                        {block.items.slice(0, detailed ? 8 : 4).map((item) => (
                          <span key={item} className="template-preview__chip">
                            {item}
                          </span>
                        ))}
                      </div>
                    );
                  }
                  return <p key={index}>{block.items.slice(0, detailed ? 6 : 3).join(' · ')}</p>;
                }
                return block.entries.slice(0, detailed ? 3 : 1).map((entry) => (
                  <article key={`${entry.title}-${entry.meta}`}>
                    <div className="template-preview__entry-head">
                      <strong>{entry.title}</strong>
                      {entry.meta ? <em>{entry.meta}</em> : null}
                    </div>
                    {entry.subtitle ? <span>{entry.subtitle}</span> : null}
                    {detailed &&
                      entry.details.slice(0, 2).map((detail) => <p key={detail}>{detail}</p>)}
                  </article>
                ));
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
