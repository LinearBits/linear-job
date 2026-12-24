import { useState } from 'react';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Columns3Icon,
  HouseIcon,
  KanbanIcon,
  PanelRightIcon,
  RotateCcwIcon,
  Rows3Icon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react';
import { chromeText, cn } from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { HOME_CARDS, useHomeLayout } from '@jobs/shell/dashboard/HomeCustomize';
import {
  DEFAULT_STUDIO_PREFS,
  useJobsStudioStore,
  type StudioRightTab,
} from '@jobs/shell/studio/studioStore';
import {
  FactRow,
  JobsSettingsPageShell,
  SettingsPanel,
  SettingsSwitchRow,
  StatTile,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const SECTIONS: readonly SectionJumpLink[] = [
  { id: 'display', label: 'Layout & density' },
  { id: 'home-cards', label: 'Jobs Home cards' },
  { id: 'studio-dock', label: 'Studio dock' },
];

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.search),
    label: 'Search & board',
    description: 'Set your weekly target and manage saved lists.',
    icon: SearchIcon,
  },
  {
    to: JOBS_PATHS.home,
    label: 'Jobs Home',
    description: 'Preview your customized card layout and weekly battle plan.',
    icon: HouseIcon,
  },
  {
    to: JOBS_PATHS.pipeline,
    label: 'Applications tracker',
    description: 'Open your pipeline in your chosen default view.',
    icon: KanbanIcon,
  },
];

const DENSITY_OPTIONS = [
  { id: 'compact', label: 'Compact' },
  { id: 'comfortable', label: 'Comfortable' },
] as const;

const PIPELINE_VIEW_OPTIONS = [
  { id: 'table', label: 'Table' },
  { id: 'board', label: 'Board' },
] as const;

const DOCK_TAB_OPTIONS = [
  { id: 'inspector', label: 'Inspector' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'pins', label: 'Pins' },
] as const satisfies readonly { id: StudioRightTab; label: string }[];

const MOVE_BTN_CLS =
  'grid size-7 shrink-0 place-items-center rounded-[var(--radius)] text-ink3 transition-colors hover:bg-panel2 hover:text-ink disabled:pointer-events-none disabled:opacity-35';

/**
 * `/jobs/settings/preferences`: Jobs mirror of ERP's `PreferencesPage` — live
 * workspace density, pipeline view, Jobs Home cards customization, and studio
 * dock controls. Works for both signed-in users and guests (saved per device).
 */
export function DisplayPreferencesPage() {
  const { readOnly } = useJobsSettingsEnvironment();
  const { push: toast } = useToast();
  const { prefs, update } = useJobsUiPrefs();
  const homeLayout = useHomeLayout();
  const studio = useJobsStudioStore();
  const [announcement, setAnnouncement] = useState('');

  const visibleHomeCount = homeLayout.visible.length;
  const totalHomeCount = homeLayout.order.length;

  return (
    <JobsSettingsPageShell
      icon={SparklesIcon}
      title="Display preferences"
      description="Control workspace spacing, default pipeline layout, Jobs Home cards, and the right Studio dock. Applies at once on this browser."
      sections={SECTIONS}
      relatedLinks={RELATED}
    >
      <div
        data-settings-kpis="true"
        aria-label="Active display settings"
        className="grid grid-cols-2 gap-2.5 lg:grid-cols-4"
      >
        <StatTile
          label="Density"
          value={prefs.density === 'comfortable' ? 'Comfortable' : 'Compact'}
          hint="Spacing across Jobs"
        />
        <StatTile
          label="Pipeline view"
          value={prefs.pipelineView === 'board' ? 'Board' : 'Table'}
          hint="Default Applications layout"
        />
        <StatTile
          label="Home cards"
          value={`${visibleHomeCount} / ${totalHomeCount}`}
          hint={homeLayout.customized ? 'Custom order' : 'Default layout'}
        />
        <StatTile
          label="Studio dock"
          value={studio.prefs.rightOpen ? 'Open' : 'Hidden'}
          hint={`Tab: ${studio.prefs.rightTab} · ${studio.prefs.pins.length} pins`}
        />
      </div>

      <SettingsPanel
        id="display"
        title="Layout & density"
        description="Applies immediately on this browser."
        padded
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="settings-row flex flex-col gap-1.5">
            <span className={cn(chromeText.xs, 'flex items-center gap-1.5 font-medium text-ink2')}>
              <Rows3Icon aria-hidden="true" className="size-3.5 text-[var(--jh)]" />
              Workspace density
            </span>
            <JobsSegmented
              label="Workspace density"
              options={DENSITY_OPTIONS}
              value={prefs.density}
              disabled={readOnly}
              onChange={(density) => {
                update({ density });
                toast(`Workspace density set to ${density}.`, 'info');
              }}
            />
            <span className={cn(chromeText.xs, 'text-ink3')}>
              Compact fits more rows per screen; Comfortable adds breathing room.
            </span>
          </div>

          <div className="settings-row flex flex-col gap-1.5">
            <span className={cn(chromeText.xs, 'flex items-center gap-1.5 font-medium text-ink2')}>
              <Columns3Icon aria-hidden="true" className="size-3.5 text-[var(--jh)]" />
              Default pipeline view
            </span>
            <JobsSegmented
              label="Default pipeline view"
              options={PIPELINE_VIEW_OPTIONS}
              value={prefs.pipelineView}
              disabled={readOnly}
              onChange={(pipelineView) => {
                update({ pipelineView });
                toast(`Default pipeline view set to ${pipelineView}.`, 'info');
              }}
            />
            <span className={cn(chromeText.xs, 'text-ink3')}>
              Choose whether Applications opens as a dense table or Kanban columns.
            </span>
          </div>
        </div>
      </SettingsPanel>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <SettingsPanel
          id="home-cards"
          title="Jobs Home cards"
          description="Show, hide, or reorder cards on your Jobs Home overview."
          actions={
            <button
              tabIndex={readOnly || !homeLayout.customized ? -1 : 0}
              type="button"
              className="jobs-btn-soft"
              disabled={readOnly || !homeLayout.customized}
              onClick={() => {
                homeLayout.reset();
                setAnnouncement('Home cards reset to default order.');
                toast('Home cards reset to defaults.', 'info');
              }}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden />
              Reset
            </button>
          }
          padded
        >
          <p className="sr-only">Home cards visibility and order</p>
          <ul
            aria-label="Home cards"
            className="m-0 flex list-none flex-col divide-y divide-edge p-0"
          >
            {homeLayout.order.map((id, index) => {
              const card = HOME_CARDS.find((item) => item.id === id);
              if (!card) return null;
              const Icon = card.icon;
              const shown = !homeLayout.hidden.has(id);
              const first = index === 0;
              const last = index === homeLayout.order.length - 1;
              return (
                <li key={id} className="flex min-h-10 items-center gap-2 py-1.5">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={shown}
                      disabled={readOnly}
                      onChange={() => {
                        homeLayout.toggle(id);
                        setAnnouncement(`${card.title} ${shown ? 'hidden' : 'shown'} on Home.`);
                      }}
                      className="size-4 shrink-0 accent-[var(--accent)]"
                    />
                    <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                    <span
                      className={cn(
                        chromeText.sm,
                        'truncate font-medium',
                        shown ? 'text-ink' : 'text-ink3',
                      )}
                    >
                      {card.title}
                    </span>
                  </label>
                  <button
                    tabIndex={readOnly || first ? -1 : 0}
                    type="button"
                    disabled={readOnly || first}
                    aria-label={`Move ${card.title} up`}
                    onClick={() => {
                      homeLayout.move(id, -1);
                      setAnnouncement(`${card.title} moved up.`);
                    }}
                    className={MOVE_BTN_CLS}
                  >
                    <ChevronUpIcon className="size-3.5" aria-hidden />
                  </button>
                  <button
                    tabIndex={readOnly || last ? -1 : 0}
                    type="button"
                    disabled={readOnly || last}
                    aria-label={`Move ${card.title} down`}
                    onClick={() => {
                      homeLayout.move(id, 1);
                      setAnnouncement(`${card.title} moved down.`);
                    }}
                    className={MOVE_BTN_CLS}
                  >
                    <ChevronDownIcon className="size-3.5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
          <span role="status" className="sr-only">
            {announcement}
          </span>
        </SettingsPanel>

        <SettingsPanel
          id="studio-dock"
          title="Studio dock"
          description="Configure the right-side Inspector, Pulse, and Pins rail."
          actions={
            <button
              tabIndex={readOnly ? -1 : 0}
              type="button"
              className="jobs-btn-soft"
              disabled={readOnly}
              onClick={() => {
                studio.update(() => ({
                  ...DEFAULT_STUDIO_PREFS,
                  pins: [...DEFAULT_STUDIO_PREFS.pins],
                }));
                toast('Studio dock reset to defaults.', 'info');
              }}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden />
              Reset dock
            </button>
          }
          padded
        >
          <div className="flex flex-col gap-3">
            <SettingsSwitchRow
              label="Show right studio dock"
              hint="Keep the Inspector, Pulse, and Pins side dock open on wide screens."
              checked={studio.prefs.rightOpen}
              disabled={readOnly}
              onChange={(rightOpen) => {
                studio.update((prev) => ({ ...prev, rightOpen }));
                toast(rightOpen ? 'Studio dock shown.' : 'Studio dock hidden.', 'info');
              }}
            />
            <div className="settings-row flex flex-col gap-1.5 border-t border-edge pt-3">
              <span
                className={cn(chromeText.xs, 'flex items-center gap-1.5 font-medium text-ink2')}
              >
                <PanelRightIcon aria-hidden="true" className="size-3.5 text-[var(--jh)]" />
                Default dock tab
              </span>
              <JobsSegmented
                label="Default dock tab"
                options={DOCK_TAB_OPTIONS}
                value={studio.prefs.rightTab}
                disabled={readOnly}
                onChange={(rightTab) => {
                  studio.update((prev) => ({ ...prev, rightTab }));
                  toast(`Default dock tab set to ${rightTab}.`, 'info');
                }}
              />
            </div>
            <dl className="m-0 divide-y divide-edge border-t border-edge pt-2">
              <FactRow label="Dock width" value={`${studio.prefs.rightWidth} px`} />
              <FactRow label="Pinned items" value={String(studio.prefs.pins.length)} />
            </dl>
          </div>
        </SettingsPanel>
      </div>
    </JobsSettingsPageShell>
  );
}
