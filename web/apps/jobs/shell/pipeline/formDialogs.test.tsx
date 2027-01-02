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

/** A field's label, and what to put in it when text will not do. */
type Field = string | readonly [label: string | RegExp, value: string];

const FORMS: [string, (onClose: () => void) => ReactElement, Field[], string][] = [
  [
    'New application kit',
    (onClose) => <NewKitDialog onClose={onClose} />,
    [
      'Job description',
      'Job title (optional)',
      'Company (optional)',
      'Job link (optional)',
      'Notes for the writer (optional)',
    ],
    'What you entered for this kit has not been used yet.',
  ],
  [
    'Add a job',
    (onClose) => <AddJobDialog draft={{}} onClose={onClose} />,
    [
      'Job link',
      'Role title *',
      'Company *',
      'Location / work mode',
      'Job description (scores your match)',
    ],
    'This job has not been saved.',
  ],
  [
    'Add application',
    (onClose) => (
      <QuickAddDialog onClose={onClose} onAddJob={vi.fn()} onAddUrl={vi.fn()} onDone={vi.fn()} />
    ),
    ['Job link'],
    'This application has not been added.',
  ],
  [
    'Role searches',
    (onClose) => <RolesDialog startAdding onClose={onClose} />,
    [
      'Role name',
      'Target titles (comma separated)',
      ['Minimum hourly rate (optional, $/hr)', '75'],
    ],
    'The new role search has not been added.',
  ],
  [
    'Log a work-search activity',
    (onClose) => <LogActivityModal owner={{ kind: 'guest' }} onClose={onClose} />,
    [
      ['Date *', '2026-01-05'],
      ['How you made contact', 'radio:Phone call'],
      'Employer or organization *',
      'Job title or event *',
      'Person you contacted (optional)',
      'Result',
      'Notes or confirmation number (optional)',
    ],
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
    ['Notes (optional)'],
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
    [[/^Channel/, 'radio:Email'], ['Follow up in (days)', '3'], 'Message or note'],
    'This outreach has not been logged.',
  ],
  [
    'Import from CSV',
    (onClose) => (
      <CsvImportDialog onAddJob={vi.fn()} onAddUrl={vi.fn()} onClose={onClose} onDone={vi.fn()} />
    ),
    ['CSV text'],
    'These rows have not been imported yet.',
  ],
  [
    'Draft a message',
    (onClose) => <TemplateComposerDialog status="applied" context={{}} onClose={onClose} />,
    ['Subject', 'Draft'],
    'Your edits have not been saved.',
  ],
];

const FIELDS = FORMS.flatMap(([name, form, fields, body]) =>
  fields.map((field) => {
    const [label, value] = typeof field === 'string' ? [field, 'Something typed'] : field;
    return [name, label, value, form, body] as const;
  }),
);

it.each(FIELDS)('%s asks before it drops a changed %s', async (_name, label, value, form, body) => {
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

  // The message composer opens on its templates; the form is one pick away.
  const template = screen.queryByRole('button', { name: /^Checking in after applying/ });
  if (template) fireEvent.click(template);
  if (value.startsWith('radio:')) {
    fireEvent.click(screen.getByRole('radio', { name: value.slice(6) }));
  } else {
    if (!screen.queryByLabelText(label)) {
      for (const tab of screen.queryAllByRole('tab')) {
        fireEvent.click(tab);
        if (screen.queryByLabelText(label)) break;
      }
    }
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => {});
  expect(confirm).toHaveBeenCalledExactlyOnceWith(body);
  expect(onClose).toHaveBeenCalledTimes(1);

  confirm.mockReturnValue(true);
  fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => {});
  expect(onClose).toHaveBeenCalledTimes(2);
});
