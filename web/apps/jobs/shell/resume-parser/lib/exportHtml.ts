import type {
  ExpandedResumeTemplate,
  ResumeContentBlock,
  ResumeEntry,
  ResumeTemplate,
  ResumeWidget,
  ResumeWidgetId,
} from '../templates/types';
import { visibleWidgets, withAlpha } from './exportShared';

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;',
      })[character]!,
  );
}

function densityScale(density: ResumeTemplate['theme']['density']): {
  pagePad: string;
  sectionGap: string;
  nameSize: string;
  bodySize: string;
} {
  if (density === 'compact') {
    return {
      pagePad: '36px 40px',
      sectionGap: '14px',
      nameSize: '28px',
      bodySize: '13.5px',
    };
  }
  if (density === 'airy') {
    return {
      pagePad: '56px 56px',
      sectionGap: '26px',
      nameSize: '34px',
      bodySize: '15.5px',
    };
  }
  return {
    pagePad: '48px 48px',
    sectionGap: '20px',
    nameSize: '32px',
    bodySize: '14.5px',
  };
}

function renderEntryHtml(entry: ResumeEntry): string {
  return `<article class="entry"><div class="entry__head"><h3>${escapeHtml(entry.title)}</h3>${
    entry.meta ? `<span class="entry__meta">${escapeHtml(entry.meta)}</span>` : ''
  }</div>${entry.subtitle ? `<p class="entry__subtitle">${escapeHtml(entry.subtitle)}</p>` : ''}${
    entry.details.length
      ? `<ul>${entry.details.map((detail) => `<li>${escapeHtml(detail)}</li>`).join('')}</ul>`
      : ''
  }</article>`;
}

function renderBlockHtml(block: ResumeContentBlock, widgetId: ResumeWidgetId): string {
  if (block.kind === 'paragraph') {
    return `<p>${escapeHtml(block.text)}</p>`;
  }
  if (block.kind === 'list') {
    if (widgetId === 'skills') {
      return `<div class="chips">${block.items
        .map((item) => `<span class="chip">${escapeHtml(item)}</span>`)
        .join('')}</div>`;
    }
    if (widgetId === 'contact' || widgetId === 'languages') {
      return `<p class="inline-list">${block.items.map(escapeHtml).join(' · ')}</p>`;
    }
    return `<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
  }
  return block.entries.map(renderEntryHtml).join('');
}

function renderSectionHtml(widget: ResumeWidget): string {
  return `<section class="section section--${widget.id}"><h2>${escapeHtml(
    widget.label,
  )}</h2><div class="section__body">${widget.blocks
    .map((block) => renderBlockHtml(block, widget.id))
    .join('')}</div></section>`;
}

function buildHtmlStyles(template: ResumeTemplate): string {
  const { theme } = template;
  const density = densityScale(theme.density);
  const accentSoft = withAlpha(theme.accent, '22');
  const accentLine = withAlpha(theme.accent, '55');
  const sidebarTint = withAlpha(theme.accent, '12');

  return `
:root {
  --ink: ${theme.ink};
  --muted: ${theme.muted};
  --accent: ${theme.accent};
  --paper: ${theme.paper};
  --accent-soft: ${accentSoft};
  --accent-line: ${accentLine};
  --sidebar-tint: ${sidebarTint};
  --heading: ${theme.headingFont};
  --body: ${theme.bodyFont};
}
* { box-sizing: border-box; }
body {
  margin: 0;
  color: var(--ink);
  background: #e8edf5;
  font: ${density.bodySize}/1.55 var(--body);
}
main.resume {
  max-width: 820px;
  margin: 32px auto;
  padding: ${density.pagePad};
  background: var(--paper);
  color: var(--ink);
  box-shadow: 0 18px 48px rgba(23, 32, 51, 0.12);
}
header.masthead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
header.masthead h1 {
  margin: 0;
  font-family: var(--heading);
  font-size: ${density.nameSize};
  line-height: 1.05;
  letter-spacing: -0.03em;
}
header.masthead .headline {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 1.05em;
}
header.masthead .location {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 0.92em;
  white-space: nowrap;
}
.rule {
  height: 3px;
  margin: 18px 0 22px;
  background: var(--accent);
  border: 0;
}
.sections {
  display: grid;
  gap: ${density.sectionGap};
}
.section h2 {
  margin: 0 0 8px;
  color: var(--accent);
  font-family: var(--heading);
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.section__body p,
.section__body li,
.section__body .inline-list {
  margin: 0;
}
.section__body ul {
  margin: 6px 0 0;
  padding-left: 1.15em;
}
.section__body li + li { margin-top: 3px; }
.entry + .entry { margin-top: 12px; }
.entry__head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: baseline;
}
.entry h3 {
  margin: 0;
  font-family: var(--heading);
  font-size: 1.05em;
}
.entry__meta {
  color: var(--muted);
  font-size: 0.88em;
  white-space: nowrap;
}
.entry__subtitle {
  margin: 2px 0 0 !important;
  color: var(--muted);
  font-size: 0.94em;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  display: inline-block;
  padding: 4px 9px;
  color: var(--ink);
  background: var(--accent-soft);
  border: 1px solid var(--accent-line);
  border-radius: 999px;
  font-size: 0.86em;
  line-height: 1.3;
}
.resume--split .section {
  display: grid;
  grid-template-columns: 118px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.resume--split .section h2 { margin: 2px 0 0; }
.resume--stacked .rule { height: 1px; }
.resume--stacked .section h2 {
  padding-bottom: 5px;
  border-bottom: 1px solid var(--accent-line);
  letter-spacing: 0.14em;
}
.resume--centered header.masthead {
  display: block;
  text-align: center;
}
.resume--centered header.masthead h1 {
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.resume--centered .rule {
  height: 1px;
  box-shadow: 0 3px 0 var(--accent-soft);
}
.resume--centered .section h2 { text-align: right; }
.resume--sidebar {
  background:
    linear-gradient(90deg, var(--sidebar-tint) 0 31%, var(--paper) 31%);
}
.resume--sidebar .sections {
  grid-template-columns: minmax(0, 0.42fr) minmax(0, 1fr);
  grid-auto-flow: dense;
  column-gap: 28px;
  row-gap: ${density.sectionGap};
}
.resume--sidebar .section--contact,
.resume--sidebar .section--skills,
.resume--sidebar .section--education,
.resume--sidebar .section--certifications,
.resume--sidebar .section--languages {
  grid-column: 1;
}
.resume--sidebar .section--summary,
.resume--sidebar .section--experience,
.resume--sidebar .section--projects {
  grid-column: 2;
}
.resume--sidebar .section h2 {
  padding-bottom: 4px;
  border-bottom: 1px solid var(--accent-line);
}
@media print {
  body { background: white; }
  main.resume {
    margin: 0;
    max-width: none;
    box-shadow: none;
  }
}
`.trim();
}

export function toHtml(document: ExpandedResumeTemplate): string {
  const { template, resume } = document;
  const sections = visibleWidgets(document).map(renderSectionHtml).join('');
  const title = escapeHtml(resume.name || 'Resume');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — ${escapeHtml(template.name)} ${escapeHtml(template.format)}</title>
<style>${buildHtmlStyles(template)}</style>
</head>
<body>
<main class="resume resume--${template.layout} resume--${template.theme.density}" data-template="${escapeHtml(template.id)}">
<header class="masthead">
  <div>
    <h1>${title}</h1>
    ${resume.headline ? `<p class="headline">${escapeHtml(resume.headline)}</p>` : ''}
  </div>
  ${resume.location ? `<p class="location">${escapeHtml(resume.location)}</p>` : ''}
</header>
<hr class="rule" />
<div class="sections">${sections}</div>
</main>
</body>
</html>`;
}
