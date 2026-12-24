// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/shell/ToastProvider';
import type { NetworkContactOverview } from '@jobs/shell/jobs/data/featuresApi';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { NewKitDialog } from '@jobs/shell/apply/kits/NewKitDialog';
import { TemplateComposerDialog } from '@jobs/shell/apply/templates/TemplateComposerDialog';
import { AddJobDialog } from '@jobs/shell/find-jobs/AddJobDialog';
import { ReportPostingDialog } from '@jobs/shell/hub/job-search/detail/ReportPostingDialog';
import { LogActivityModal } from '@jobs/shell/hub/workSearch/LogActivityModal';
import { RolesDialog } from '@jobs/shell/roles/RolesDialog';
import { AcceptOfferDialog } from './applications/AcceptOfferDialog';
import { CsvImportDialog } from './applications/CsvImportDialog';
import { QuickAddDialog } from './applications/QuickAddForm';
import { OutreachDialog } from './network/NetworkOutreachDialog';

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@/platform/session/authContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/session/authContext')>()),
  useAuth: () => ({ user: null, impersonating: false }),
}));

const confirm = vi.fn(() => false);
beforeEach(() => {
  confirm.mockReset().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('fetch', () => new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const application = { id: 'app-1', notes: '', jobTitle: 'Engineer', jobCompany: 'Acme' };
const contact = {
  id: 'c1',
  fullName: 'Dana Wu',
  companyName: 'Acme',
  relationship: 'referral',
  matchingApplications: [],
  suggestedMessage: 'Hi Dana',
};

const FORMS: [string, (onClose: () => void) => ReactElement, () => HTMLElement, string][] = [
  [
    'New application kit',
    (onClose) => <NewKitDialog onClose={onClose} />,
    () => screen.getByLabelText('Job description'),
    'What you entered for this kit has not been used yet.',
  ],
  [
    'Add a job',
    (onClose) => <AddJobDialog draft={{}} onClose={onClose} />,
    () => screen.getByLabelText('Role title *'),
    'This job has not been saved.',
  ],
  [
    'Add application',
    (onClose) => (
      <QuickAddDialog onClose={onClose} onAddJob={vi.fn()} onAddUrl={vi.fn()} onDone={vi.fn()} />
    ),
    () => screen.getByLabelText('Job link'),
    'This application has not been added.',
  ],
  [
    'Report posting',
    (onClose) => <ReportPostingDialog jobId="j1" company="Acme" onClose={onClose} />,
    () => screen.getByLabelText('Details (optional)'),
    'Your report has not been sent.',
  ],
  [
    'Role searches',
    (onClose) => <RolesDialog startAdding onClose={onClose} />,
    () => screen.getByLabelText('Role name'),
    'The new role search has not been added.',
  ],
  [
    'Log a work-search activity',
    (onClose) => <LogActivityModal owner={{ kind: 'guest' }} onClose={onClose} />,
    () => screen.getByLabelText(/Employer or organization/),
    'This activity has not been saved.',
  ],
  [
    'Accept offer',
    (onClose) => (
      <AcceptOfferDialog
        app={application as unknown as Application}
        otherOpenCount={0}
        onAccepted={vi.fn()}
        onClose={onClose}
      />
    ),
    () => screen.getByLabelText('Notes (optional)'),
    'Your notes on this offer have not been saved.',
  ],
  [
    'Reach out',
    (onClose) => (
      <OutreachDialog
        contact={contact as unknown as NetworkContactOverview}
        onClose={onClose}
        onLogged={vi.fn()}
      />
    ),
    () => screen.getByLabelText('Message or note'),
    'This outreach has not been logged.',
  ],
  [
    'Import from CSV',
    (onClose) => (
      <CsvImportDialog onAddJob={vi.fn()} onAddUrl={vi.fn()} onClose={onClose} onDone={vi.fn()} />
    ),
    () => screen.getByLabelText('CSV text'),
    'These rows have not been imported yet.',
  ],
  [
    'Draft a message',
    (onClose) => <TemplateComposerDialog status="applied" context={{}} onClose={onClose} />,
    () => screen.getByLabelText('Draft'),
    'Your edits have not been saved.',
  ],
];

it.each(FORMS)('%s asks before it drops what was typed', async (_name, form, field, body) => {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <ToastProvider>{form(onClose)}</ToastProvider>
    </MemoryRouter>,
  );
  fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => {});
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();

  fireEvent.change(field(), { target: { value: 'Something typed' } });
  fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => {});
  expect(confirm).toHaveBeenCalledExactlyOnceWith(body);
  expect(onClose).toHaveBeenCalledTimes(1);

  confirm.mockReturnValue(true);
  fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => {});
  expect(onClose).toHaveBeenCalledTimes(2);
});
