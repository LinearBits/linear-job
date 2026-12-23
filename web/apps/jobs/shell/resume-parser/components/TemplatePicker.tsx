import { useId } from 'react';
import { LayoutTemplateIcon } from 'lucide-react';
import { chromeText, cn, INPUT_CLS, PageStack } from '@linearbits/sdk/ui';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ButtonLink } from './ButtonLink';
import { RESUME_TEMPLATES } from '../templates/catalog';
import { useActiveTemplate } from '../templates/useExportPreferences';

/** The active CV template for every download, with a way into the full gallery. */
export function TemplatePicker() {
  const { template: activeTemplate, choose } = useActiveTemplate();
  const headingId = useId();
  const selectId = useId();
  return (
    <PageStack as="section" tight aria-labelledby={headingId} data-print="hide">
      <div>
        <h3 id={headingId} className={cn(chromeText.sm, 'font-semibold text-ink')}>
          CV template
        </h3>
        <p className={cn(chromeText.xs, 'text-ink3')}>
          One structured résumé, ready in every format.
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={selectId} className={cn(chromeText.xs, 'font-semibold text-ink2')}>
          Active template
        </label>
        <select
          id={selectId}
          className={INPUT_CLS}
          value={activeTemplate.id}
          onChange={(event) => choose(event.currentTarget.value)}
        >
          {RESUME_TEMPLATES.map((template) => (
            <option key={template.id} value={template.id}>
              {template.name} — {template.format.toUpperCase()}
            </option>
          ))}
        </select>
        <p className={cn(chromeText.xs, 'text-ink3')}>Best for {activeTemplate.bestFor}.</p>
      </div>
      <ButtonLink
        to={JOBS_PATHS.resumeParserTemplates}
        icon={<LayoutTemplateIcon aria-hidden="true" className="size-3.5" />}
      >
        Browse all templates
      </ButtonLink>
    </PageStack>
  );
}
