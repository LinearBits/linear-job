import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';

const { chromium, expect: baseExpect } = createRequire(
  new URL('../../linear-bits/web/package.json', import.meta.url),
)('@playwright/test');
const timeout = 90_000;
const expect = baseExpect.configure({ timeout });
const { values } = parseArgs({
  options: { 'routes-only': { type: 'boolean' }, 'journey-only': { type: 'boolean' } },
});
assert(!(values['routes-only'] && values['journey-only']), 'Choose one scope or run both.');
const state = process.env.PAD_DEV_STATE_DIR;
assert(
  state && isAbsolute(state),
  'Set PAD_DEV_STATE_DIR to the disposable community stack directory.',
);
function loopback(port) {
  assert(/^\d{1,5}$/.test(port), 'Invalid local port');
  return 'http://127.0.0.1:' + port;
}
const web = loopback(process.env.PAD_DEV_WEB_PORT || '4431');
const api = loopback(process.env.PAD_DEV_API_PORT || '8170');
const email = 'community-admin@localhost.example';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const input = (page, name) => page.getByRole('textbox', { name, exact: true });
const visit = (page, path) => page.goto(web + '/jobs' + path, { waitUntil: 'domcontentloaded' });
const click = (page, name) => button(page, name).click();
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();
const progress = (message) => process.stdout.write(message + '\n');

async function authenticate(context) {
  const password = (await readFile(join(state, 'admin-password'), 'utf8')).trim();
  const headers = { Origin: web };
  const response = await context.request.post(api + '/api/auth/login', {
    headers,
    data: { identifier: email, password },
    maxRedirects: 0,
  });
  assert.equal(response.status(), 200, 'Local contributor login failed');
  const me = await context.request.get(api + '/api/auth/me', { headers, maxRedirects: 0 });
  const identity = await me.json();
  assert.equal(identity.email, email);
  assert.equal(identity.admin_role, 'owner');
}

const routes = [
  ['', 'Today'],
  ['/get-started', 'Get started'],
  ['/search', 'Companies & Jobs'],
  ['/companies', 'Companies & Jobs', '/search?view=companies'],
  ['/pipeline', 'Applications'],
  ['/pipeline/follow-ups', 'Follow-ups'],
  ['/pipeline/inbox', 'Inbox'],
  ['/pipeline/interviews', 'Interviews'],
  ['/pipeline/interviews/mock', 'Start a mock interview'],
  ['/pipeline/scheduler', 'Scheduling'],
  ['/pipeline/network', 'Network'],
  ['/work-search', 'Work search'],
  ['/resumes', 'Résumé Studio'],
  ['/resumes?view=parser', 'Turn a résumé into something you can explore'],
  ['/resumes?view=templates', 'Résumé Studio'],
  ['/resume-parser', 'Turn a résumé into something you can explore', '/resumes?view=parser'],
  ['/resume-parser/templates', 'Résumé Studio', '/resumes?view=templates'],
  ['/apply', 'AI Apply', '/apply/ai'],
  ['/apply/ai', 'AI Apply'],
  ['/apply/profile', 'Writing Kit'],
  ['/apply/cover-letters', 'Writing Kit'],
  ['/apply/templates', 'Writing Kit'],
  ['/apply/kits', 'Writing Kit'],
  ['/cover-letters', 'Writing Kit', '/apply/cover-letters'],
  ['/interviews', 'Interviews', '/pipeline/interviews'],
  ['/market', 'Salaries & offers'],
  ['/market/salaries', 'Salaries & offers'],
  ['/settings', 'General settings'],
  ['/settings/all', 'All settings'],
  ['/settings/getting-started', 'Getting started'],
  ['/settings/features', 'Feature configuration'],
  ['/settings/search', 'Search & board'],
  ['/settings/matching', 'Match preferences'],
  ['/settings/pipeline', 'Pipeline & inbox'],
  ['/settings/ai-apply', 'AI Apply'],
  ['/settings/notifications', 'Notifications'],
  ['/settings/connections', 'AI & connections'],
  ['/settings/preferences', 'Display preferences'],
  ['/settings/data', 'Privacy & data'],
  ['/connect', 'Can’t connect this app'],
  ['/private-workspace', 'This page is unavailable'],
  ['/employer', 'Hiring'],
  ['/employer/jobs', 'Hiring'],
  ['/employer/candidates', 'Hiring'],
  ['/employer/inbox', 'Hiring'],
  ['/employer/settings', 'Hiring'],
];
const publicRoutes = [
  ['/overview', 'Apply faster. Approve every step.'],
  ['/legal/browser-extension-privacy', 'Browser extension privacy policy'],
  ['/support/browser-extension', 'Browser extension support'],
];

async function checkRoutes(page, entries) {
  for (const [path, title, target] of entries) {
    await visit(page, path);
    if (target) await expect(page).toHaveURL(web + '/jobs' + target);
    let landmark = heading(page, title);
    if (path === '/private-workspace')
      landmark = page.getByRole('status').getByText(title, { exact: true });
    if (path.startsWith('/employer'))
      landmark = page
        .getByRole('navigation', { name: title, exact: true })
        .or(heading(page, 'Create your company'));
    await expect(landmark).toBeVisible();
    for (const width of [360, 1360]) {
      await page.setViewportSize({ width, height: 820 });
      await expect(landmark).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
        .toBeLessThanOrEqual(1);
    }
    progress('PASS /jobs' + path);
  }
}

async function checkConsole(page) {
  await page.goto(web + '/admin/jobs', { waitUntil: 'domcontentloaded' });
  for (const [tab, content] of [
    ['Overview', /Needs attention/i],
    ['Mail', /Personal forwards/],
    ['Employers', /manual check/],
    ['Extension', /Job Companion connections/],
    ['Settings', /Job Companion extension listings/],
    ['AI Providers', /AI Provider Controls/],
  ]) {
    const control = page.getByRole('tab', { name: tab, exact: true });
    await control.click();
    await expect(control).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toContainText(content);
    progress('PASS Jobs console ' + tab);
  }
}

async function checkResume(page) {
  await visit(page, '/resumes');
  await click(page, 'Use starter for Backend / Systems');
  const name = input(page, 'Edit name');
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/api/resumes/') &&
      response.request().method() === 'PUT' &&
      response.request().postData()?.includes('Riley Example'),
  );
  await name.fill('Riley Example');
  await name.press('Tab');
  assert((await saved).ok(), 'Could not save the résumé edit');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(name).toHaveText('Riley Example');
  await click(page, 'Export');
  await page.getByRole('menuitem', { name: /Word \(DOCX\)/ }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), click(page, 'Export anyway')]);
  assert.match(file.suggestedFilename(), /\.docx$/i);
  assert((await stat(await file.path())).size > 0);
  progress('PASS résumé creation, edit, reload and DOCX export');
}

const role = 'Chrome QA Engineer';
const company = 'Juniper Fixture';
const stage = (page) =>
  page.getByRole('combobox', { name: 'Stage for ' + role + ' at ' + company, exact: true });

async function trackRole(page) {
  await visit(page, '/search');
  await click(page, 'Add a job');
  await click(page, 'Save to Pipeline');
  await expect(page.getByRole('dialog', { name: 'Add a job' })).toBeVisible();
  await input(page, 'Role title *').fill(role);
  await input(page, 'Company *').fill(company);
  await click(page, 'Remote (US)');
  await click(page, 'Save to Pipeline');
  await expect(page.getByText('Saved ' + role + ' at ' + company, { exact: true })).toBeVisible();
  await visit(page, '/pipeline');
  await expect(stage(page)).toHaveValue('saved');
  await stage(page).selectOption('in_progress');
  await expect(stage(page)).toHaveValue('in_progress');
  await expect(button(page, role + ' at ' + company + ', In progress.')).toBeVisible();
  progress('PASS add from search and change stage');
}

async function checkConcurrentSave(page) {
  const other = await page.context().newPage();
  let heldStatus;
  const release = Promise.withResolvers();
  const row = /\/api\/jobs\/applications\/[^/?]+$/;
  const delayPatch = async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const response = await route.fetch();
    heldStatus = response.status();
    await release.promise;
    await route.fulfill({ response });
  };
  try {
    await visit(other, '/pipeline');
    await expect(stage(other)).toHaveValue('in_progress');
    await page.route(row, delayPatch);
    await stage(page).selectOption('saved');
    await expect.poll(() => heldStatus).toBe(200);
    await expect(stage(other)).toHaveValue('saved');
    const remoteRead = page.waitForResponse(async (response) => {
      if (!row.test(response.url()) || response.request().method() !== 'GET' || !response.ok())
        return false;
      return (await response.json()).application?.status === 'applied';
    });
    await stage(other).selectOption('applied');
    await remoteRead;
    release.resolve();
    await expect(stage(page)).toHaveValue('applied');
  } finally {
    release.resolve();
    await page.unroute(row, delayPatch);
    await other.close();
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(stage(page)).toHaveValue('applied');
  progress('PASS delayed save and live update across two Chrome tabs');
}

async function checkDetails(page) {
  await click(page, role + ' at ' + company + ', Applied.');
  await input(page, 'Notes').fill('Confirm team size');
  await click(page, 'Save notes');
  await expect(page.getByText('Confirm team size', { exact: true })).toBeVisible();
  await click(page, 'Add a round');
  await input(page, 'Round name').fill('Phone screen');
  const scheduled = page.getByLabel('Scheduled time', { exact: true });
  await scheduled.fill('2027-03-14T02:30');
  await expect(scheduled).toHaveAttribute('aria-invalid', 'true');
  await scheduled.fill('2027-03-14T03:30');
  await click(page, 'Save round');
  await expect(page.getByText(/Phone screen \(Technical\)/).first()).toBeVisible();
  await input(page, 'Reminder').fill('Check interview timeline');
  const tomorrow = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  await input(page, 'Reminder due date').fill(tomorrow);
  await click(page, 'Remind');
  await expect(page.getByText('Check interview timeline', { exact: true }).first()).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Confirm team size', { exact: true })).toBeVisible();
  await expect(page.getByText(/Phone screen \(Technical\)/).first()).toBeVisible();
  await visit(page, '/pipeline/follow-ups');
  await expect(page.getByText('Check interview timeline', { exact: true }).first()).toBeVisible();
  await visit(page, '/pipeline/network');
  await click(page, 'Add a contact at ' + company);
  await input(page, 'Full name').fill('Casey Example');
  await click(page, 'Next: Reach & Follow-up');
  await click(page, '+3d');
  await click(page, 'Save contact');
  await expect(page.getByRole('dialog', { name: 'Add contact' })).toBeHidden();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Casey Example', { exact: true }).first()).toBeVisible();
  progress('PASS pipeline notes, interview, reminder and network');
}

async function checkWriting(page) {
  await visit(page, '/apply/profile');
  await input(page, 'Full name').fill('Riley Example');
  await input(page, 'Personal email (kept private)').fill('riley@example.test');
  await button(page, 'Save profile').first().click();
  const question = 'How do you test mobile layouts?';
  await input(page, 'Screening question').fill(question);
  await input(page, 'Answer').fill('I test phone and desktop widths.');
  await click(page, 'Add answer');
  await expect(page.getByText(question, { exact: true }).first()).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(input(page, 'Full name')).toHaveValue('Riley Example');
  await expect(page.getByText(question, { exact: true }).first()).toBeVisible();

  await visit(page, '/apply/cover-letters');
  const picker = page.getByRole('combobox', { name: 'Job', exact: true });
  await picker.selectOption({ label: role + ' — ' + company });
  await expect(button(page, 'Generate with AI')).toBeDisabled();
  await input(page, 'Cover letter draft').fill(
    'Dear team, I would welcome a chance to discuss the engineering role.',
  );
  await click(page, 'Save cover letter');
  await expect(page.getByText('Cover letter saved.', { exact: true })).toBeVisible();
  await expect(page.getByText(company + ' — ' + role, { exact: true }).first()).toBeVisible();
  await visit(page, '/apply/templates');
  await click(page, 'New template');
  await input(page, 'Name').fill('Interview follow-up QA');
  await input(page, 'Text').fill(
    'Thank you for the conversation. Can you share the timeline for next steps?',
  );
  await click(page, 'Save template');
  await expect(page.getByText(/Saved .*Interview follow-up QA.* to your templates/)).toBeVisible();
  await visit(page, '/apply/kits');
  await click(page, 'New kit');
  await expect(input(page, 'Job description')).toBeVisible();
  progress('PASS profile, screening answer, cover letter, template and kit form');
}

async function checkOffer(page) {
  const url = api + '/api/jobs/offers';
  const headers = { Origin: web };
  const data = {
    companyName: 'Aurora QA',
    roleTitle: 'Engineer',
    currency: 'USD',
    baseSalary: 150000,
    equityTotal: 100001,
    equityVestYears: 3,
  };
  const response = await page.request.post(url, { headers, data });
  assert(response.ok(), 'Could not seed test offer');
  const { offer } = await response.json();
  await visit(page, '/market');
  await page.getByRole('tab', { name: 'Compare offers' }).click();
  await input(page, 'Aurora QA base salary').fill('155000');
  await click(page, 'Sync & benchmark');
  await expect(page.getByText('Saved 1 offer to your account.')).toBeVisible();
  const saved = await page.request.get(url, { headers });
  const { offers } = await saved.json();
  assert.equal(offers.length, 1);
  expect(offers[0]).toMatchObject({ ...data, id: offer.id, baseSalary: 155000 });
  progress('PASS salary-only edit preserves exact equity and vesting');
}

async function checkSettings(page) {
  await visit(page, '/settings/search');
  const goal = page.getByRole('combobox', { name: 'Weekly application target' });
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/jobs/goal') && r.request().method() === 'PUT',
  );
  await goal.selectOption('15');
  assert((await saved).ok(), 'Could not save the weekly target');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(goal).toHaveValue('15');
  progress('PASS settings reload');
}

async function checkHiring(page) {
  await visit(page, '/employer');
  await input(page, 'Company name').fill('Juniper Recruiting QA');
  await click(page, 'Create employer workspace');
  await expect(page.getByRole('combobox', { name: 'Organization' })).toBeVisible();
  await visit(page, '/employer/jobs');
  await click(page, 'Post a role');
  const title = 'Senior QA Engineer';
  await input(page, 'Job title').fill(title);
  await input(page, 'Description').fill(
    'Join our testing team and build browser coverage for responsive forms. Own the product quality suite, write regression cases for account workflows and collaborate with the team on reliable releases.',
  );
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes('/api/employer/organizations/') &&
      r.request().method() === 'POST' &&
      r.request().postData()?.includes(title),
  );
  await click(page, 'Save draft');
  assert((await saved).ok(), 'Could not save the employer draft');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  progress('PASS employer workspace and unpublished role draft');
}

async function checkWorkSearch(page) {
  await visit(page, '/work-search');
  await click(page, 'Log activity');
  await input(page, 'Employer or organization').fill('Lakeview Fixture');
  await input(page, 'Job title or event').fill('QA Engineer');
  await click(page, 'Save activity');
  await expect(page.getByText(/Lakeview Fixture/).first()).toBeVisible();
  await click(page, 'Export record');
  for (const kind of ['PDF', 'CSV']) {
    if (kind === 'CSV') await page.getByRole('radio', { name: /Spreadsheet/ }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      click(page, 'Download ' + kind),
    ]);
    const content = await readFile(await download.path());
    assert(
      content.includes(kind === 'CSV' ? 'Lakeview Fixture' : '%PDF-'),
      'Invalid work search ' + kind,
    );
  }
  progress('PASS work-search activity and PDF/CSV downloads');
}

async function run(browser) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 820 },
    timezoneId: 'America/Chicago',
    locale: 'en-US',
  });
  context.setDefaultTimeout(timeout);
  const errors = [];
  context.on('page', (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (res) => {
      const { pathname } = new URL(res.url());
      if (res.status() >= 500 && /^\/api\/(jobs|employer)\//.test(pathname))
        errors.push(res.status() + ' ' + pathname);
    });
  });
  const page = await context.newPage();
  if (!values['journey-only']) await checkRoutes(page, publicRoutes);
  await authenticate(context);
  if (!values['journey-only']) {
    await checkRoutes(page, routes);
    await checkConsole(page);
  }
  if (!values['routes-only']) {
    const result = await context.request.get(api + '/api/jobs/applications?limit=1', {
      headers: { Origin: web },
    });
    assert.equal(
      (await result.json()).total,
      0,
      'Use a fresh disposable database for the writing tests.',
    );
    await checkResume(page);
    await trackRole(page);
    await checkConcurrentSave(page);
    await checkDetails(page);
    await checkWriting(page);
    await checkOffer(page);
    await checkSettings(page);
    await checkWorkSearch(page);
    await checkHiring(page);
  }
  assert.deepEqual(errors, [], 'Unexpected Chrome or Jobs API errors');
  await context.close();
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  progress('Google Chrome ' + browser.version());
  await run(browser);
} finally {
  await browser.close();
}
