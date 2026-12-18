import { useMemo } from 'react';
import { LayoutGrid, LayoutTemplate, List, ScanText } from 'lucide-react';
import {
  chromeText,
  cn,
  NoMatches,
  PageFrame,
  PageGrid,
  PageStack,
  PageToolbar,
  PanelBoundary,
  SearchField,
  Segments,
  SplitView,
  ToggleSwitch,
  useQueryParam,
  useQueryText,
  useScreenPref,
  useViewMode,
  ViewToggle,
  type ViewToggleOption,
} from '@linearbits/sdk/ui';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ButtonLink } from '../components/ButtonLink';
import { TemplateCard, TemplateRow } from '../components/TemplateCards';
import { useParserSession } from '../lib/session';
import {
  matchTemplates,
  templateCategoryCounts,
  type TemplateFilter,
} from '../lib/templateGallery';
import { RESUME_TEMPLATES } from '../templates/catalog';
import { TEMPLATE_SAMPLE_RESUME, TemplatePreview } from '../templates/TemplatePreview';
import { useActiveTemplate } from '../templates/useExportPreferences';
import '../resumeParser.css';

type GalleryView = 'cards' | 'list';

const FILTERS: readonly { value: TemplateFilter; label: string }[] = [
  { value: 'all', label: 'All templates' },
  { value: 'professional', label: 'Professional' },
  { value: 'technical', label: 'Technical' },
  { value: 'creative', label: 'Creative' },
  { value: 'compact', label: 'Compact' },
  { value: 'classic', label: 'Classic' },
];

const CATEGORIES: readonly TemplateFilter[] = FILTERS.map((filter) => filter.value);

const CATEGORY_COUNTS = templateCategoryCounts(RESUME_TEMPLATES);

const FILTER_OPTIONS = FILTERS.map((filter) => ({
  ...filter,
  count: CATEGORY_COUNTS.get(filter.value) ?? 0,
}));

const VIEWS: readonly GalleryView[] = ['cards', 'list'];
const VIEW_OPTIONS: readonly ViewToggleOption<GalleryView>[] = [
  { value: 'cards', label: 'Cards with previews', icon: LayoutGrid },
  { value: 'list', label: 'Compact list', icon: List },
];

/**
 * `/jobs/resume-parser/templates`: every résumé and CV template, previewed with
 * the parsed résumé (or a realistic sample). Choosing one sets the template
 * every download uses. The search (`?q=`) and category (`?category=`) live in
 * the URL.
 */
export default function TemplatesPage({ embedded = false }: { readonly embedded?: boolean } = {}) {
  const { result } = useParserSession();
  const { preferences, template: activeTemplate, choose } = useActiveTemplate();
  const [search, setSearch] = useQueryText('q');
  const [category, setCategory] = useQueryParam<TemplateFilter>('category', 'all', {
    allowed: CATEGORIES,
  });
  const [view, setView] = useViewMode(VIEWS, 'cards');
  const [useOwnResume, setUseOwnResume] = useScreenPref<boolean>('own-resume', true);
  const ownResume = result && useOwnResume ? result.resume : null;
  const previewResume = ownResume ?? TEMPLATE_SAMPLE_RESUME;
  const templates = useMemo(
    () => matchTemplates(RESUME_TEMPLATES, category, search),
    [category, search],
  );

  const clearFilters = () => {
    setSearch('');
    setCategory('all');
  };

  const stack = (
    <PageStack className="erp-resume-parser">
        <PageToolbar
          label="Template filters"
          sticky
          stickyFrom="lg"
          start={
            <>
              <SearchField
                slashFocus
                label="Search templates"
                placeholder="Search by role, style, or goal"
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                className="min-w-[14rem] flex-1 sm:max-w-sm"
              />
              <Segments<TemplateFilter>
                label="Template categories"
                value={category}
                onChange={(next) => setCategory(next, { push: true })}
                options={FILTER_OPTIONS}
              />
            </>
          }
          end={
            <>
              {result && (
                <ToggleSwitch
                  label="Preview my résumé"
                  checked={useOwnResume}
                  onChange={setUseOwnResume}
                />
              )}
              <ViewToggle
                label="Template layout"
                options={VIEW_OPTIONS}
                value={view}
                onChange={setView}
              />
            </>
          }
        />

        <SplitView
          inspectorTitle="Active template"
          width="clamp(20rem, 30vw, 26rem)"
          inspectorResetKeys={[activeTemplate.id, previewResume, preferences.widgetIds]}
          inspector={
            <PageStack tight className="p-[var(--erp-panel-pad,0.75rem)]">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className={cn(chromeText.title, 'text-ink')}>{activeTemplate.name}</h3>
                <strong className={cn(chromeText.xs, 'shrink-0 text-ink3 uppercase')}>
                  {activeTemplate.format} · {activeTemplate.theme.density}
                </strong>
              </div>
              <TemplatePreview
                template={activeTemplate}
                resume={previewResume}
                widgetIds={preferences.widgetIds}
                detailed
              />
              <div>
                <strong className={cn(chromeText.sm, 'font-semibold text-ink')}>
                  {activeTemplate.bestFor}
                </strong>
                <p className={cn(chromeText.xs, 'text-ink3')}>
                  {!ownResume
                    ? 'Using a realistic sample résumé.'
                    : ownResume.name
                      ? `Previewing ${ownResume.name}’s parsed résumé.`
                      : 'Previewing the parsed résumé.'}
                </p>
              </div>
            </PageStack>
          }
        >
          <PanelBoundary
            what="the template previews"
            resetKeys={[previewResume, category, search, view]}
          >
            {templates.length === 0 ? (
              <NoMatches
                title="No templates match that search."
                hint="Try a role, a style, or a goal, or pick another category."
                icon={<LayoutTemplate />}
                onClear={clearFilters}
              />
            ) : view === 'list' ? (
              <PageStack as="ul" tight aria-label="Résumé templates">
                {templates.map((template) => (
                  <li key={template.id}>
                    <TemplateRow
                      template={template}
                      active={template.id === activeTemplate.id}
                      onUse={choose}
                    />
                  </li>
                ))}
              </PageStack>
            ) : (
              <PageGrid as="ul" min="16rem" label="Résumé templates">
                {templates.map((template) => (
                  <li key={template.id}>
                    <TemplateCard
                      template={template}
                      active={template.id === activeTemplate.id}
                      onUse={choose}
                      resume={previewResume}
                    />
                  </li>
                ))}
              </PageGrid>
            )}
          </PanelBoundary>
        </SplitView>
      </PageStack>
  );

  if (embedded) return stack;

  return (
    <PageFrame
      icon={LayoutTemplate}
      title="Templates"
      description="Every template uses the same parsed result, so design changes never alter the source."
      actions={
        <ButtonLink
          to={JOBS_PATHS.resumeParser}
          icon={<ScanText aria-hidden="true" className="size-3.5" />}
        >
          {result ? 'Back to the résumé' : 'Parse a résumé'}
        </ButtonLink>
      }
    >
      {stack}
    </PageFrame>
  );
}
