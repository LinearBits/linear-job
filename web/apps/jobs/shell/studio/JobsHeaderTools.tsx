import {
  CommandIcon,
  KeyboardIcon,
  LayersIcon,
  PanelRightIcon,
  SettingsIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { TOUR_ANCHORS, tourAnchor } from '@/shell/jobsHostSeam';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { CreditsWidget } from '@jobs/shell/hub/shared/CreditsWidget';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { useCompanionBrowser } from '@jobs/shell/hub/shared/extensionStoreLinks';
import {
  CompanionPanel,
  companionNeedsAttention,
  companionStatus,
} from '@jobs/shell/layout/CompanionHeaderPill';
import { JOBS_PALETTE_KEY_LABEL } from '@jobs/shell/layout/JobsQuickPalette';
import {
  JobsHeaderAlertsPortal,
  NotificationBell,
} from '@jobs/shell/pipeline/NotificationBell';
import { WorkspaceLink } from '@jobs/shell/privateWorkspace/WorkspaceAccess';
import { useActiveRole } from '@jobs/shell/roles/activeRole';
import { openRolesDialog } from '@jobs/shell/roles/rolesDialogStore';
import { useJobsStudio, useStudioDockInline } from './JobsStudioContext';

/**
 * The header's tools: credits, the bell, and one ⚙ menu for everything else
 * (Jump, settings, role searches, the browser Companion, the right dock,
 * density and keyboard shortcuts). A dot on ⚙ says something in it wants
 * attention (the Companion needs you, an inspector is waiting).
 */
export function JobsHeaderTools({
  signedIn,
  hideBell = false,
}: {
  signedIn: boolean;
  hideBell?: boolean;
}) {
  const {
    prefs,
    toggleRightOpen,
    setMobileRightOpen,
    inspector,
    requestOpenPalette,
    requestOpenShortcuts,
  } = useJobsStudio();
  const { prefs: uiPrefs, toggleDensity } = useJobsUiPrefs();
  const bridge = useCompanionBridge();
  const extensionOn = useFeatureFlag('jobs_extension');
  const roomy = useStudioDockInline();
  const activeRole = useActiveRole();

  const companion = companionStatus(bridge.state, useCompanionBrowser());
  const companionAlert = extensionOn && companionNeedsAttention(bridge.state);
  const inspectorWaiting = Boolean(inspector) && !(roomy && prefs.rightOpen);
  const menuLabel = companionAlert ? `Workspace menu · ${companion.label}` : 'Workspace menu';

  const handleRightToggle = () => {
    if (roomy) toggleRightOpen();
    else setMobileRightOpen(true);
  };

  return (
    <>
      {signedIn ? (
        <span className="jobs-topbar-credits">
          <CreditsWidget />
        </span>
      ) : null}

      {signedIn ? (hideBell ? <JobsHeaderAlertsPortal /> : <NotificationBell />) : null}

      <span
        className="jobs-topbar-menu relative inline-flex shrink-0"
        data-hue={companion.hue}
        // The trigger is a bare gear: the tooltip says what is behind it.
        title={companionAlert ? `Settings and layout · ${companion.label}` : 'Settings and layout'}
        {...tourAnchor(TOUR_ANCHORS.jobsPrefs)}
      >
        <MoreMenu label={menuLabel} iconOnly icon={SettingsIcon} hue="indigo" width={304}>
          {(close) => (
            <>
              <MenuLabel>Jobs</MenuLabel>
              <MenuItem
                icon={CommandIcon}
                label="Jump to a page or action"
                hint={`Search every Jobs page · ${JOBS_PALETTE_KEY_LABEL}`}
                close={close}
                opensDialog
                onClick={requestOpenPalette}
              />
              <MenuItem
                icon={Settings2Icon}
                label="Jobs settings"
                hint={
                  signedIn
                    ? 'Search, matching, pipeline, inbox, AI, display & data'
                    : 'Board defaults, display preferences & device data'
                }
                to={JOBS_PATHS.settings}
                close={close}
              />
              {signedIn ? (
                <MenuItem
                  icon={LayersIcon}
                  label="Role searches"
                  hint={`AI Apply is set up for ${activeRole?.name ?? 'Main search'}`}
                  close={close}
                  opensDialog
                  onClick={() => openRolesDialog(false)}
                />
              ) : null}
              {signedIn ? <WorkspaceLink close={close} /> : null}

              {extensionOn ? (
                <>
                  <MenuLabel>Chrome Companion</MenuLabel>
                  <CompanionPanel bridge={bridge} />
                </>
              ) : null}

              <MenuLabel>Layout</MenuLabel>
              <MenuItem
                icon={PanelRightIcon}
                label={
                  roomy
                    ? prefs.rightOpen
                      ? 'Hide the right dock'
                      : 'Show the right dock'
                    : 'Open the right dock'
                }
                hint={
                  inspector ? `Inspecting ${inspector.title}` : 'Inspector, pulse & pinned notes'
                }
                close={close}
                opensDialog={!roomy}
                onClick={handleRightToggle}
              />
              <MenuItem
                icon={SlidersHorizontalIcon}
                label={`Density: ${uiPrefs.density === 'compact' ? 'Compact' : 'Comfortable'}`}
                hint={`Switch to ${uiPrefs.density === 'compact' ? 'comfortable' : 'compact'}`}
                onClick={toggleDensity}
              />

              <MenuLabel>Help</MenuLabel>
              <MenuItem
                icon={KeyboardIcon}
                label="Keyboard shortcuts"
                hint="Or press ? anywhere in Jobs"
                close={close}
                opensDialog
                onClick={requestOpenShortcuts}
              />
            </>
          )}
        </MoreMenu>
        {companionAlert || inspectorWaiting ? (
          <span
            aria-hidden
            data-testid="workspace-menu-dot"
            className={cn(
              'pointer-events-none absolute right-0 top-0 size-2 rounded-full ring-2 ring-[var(--surface,#fff)]',
              companionAlert ? 'bg-[var(--jh)]' : 'bg-ink3',
            )}
          />
        ) : null}
      </span>
    </>
  );
}
