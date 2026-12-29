import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startWorker } from './worker.mjs';

const email = 'fixture@example.invalid';
const password = 'LocalFixturePassword!23';
const code = '734890';
const resume = Buffer.from('%PDF-1.4\nApproved résumé revision 7\n%%EOF\n');
const answer = 'I build reliable backend systems.';
const question = 'Why do you want to work at Acme?';
const paths = {
  workday: '/en-US/External/job/Remote/Engineer_R123',
  greenhouse: '/acme/jobs/4012345',
  lever: '/acme/7f3c2a10-1b2c-4d5e-8f90-123456789abc',
};

async function listen(server, protocol) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `${protocol}://127.0.0.1:${server.address().port}`;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function applicationForm(platform, path) {
  const fields = {
    workday: `<div data-automation-id="applyFlowPage">
      <h2>My Experience</h2>
      <label>First Name <input name="first_name" data-automation-id="legalNameSection_firstName" required></label>
      <label>Last Name <input name="last_name" data-automation-id="legalNameSection_lastName" required></label>
      <label>Email <input type="email" name="email" required></label>
      <div data-automation-id="formField-resume"><label>Resume/CV* <input type="file" name="resume" data-automation-id="file-upload-input-ref" required></label></div>
    </div>`,
    greenhouse: `<div class="field"><label for="first_name">First Name *</label><input id="first_name" name="first_name" required></div>
      <div class="field"><label for="last_name">Last Name *</label><input id="last_name" name="last_name" required></div>
      <div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
      <div class="field"><label for="resume">Resume/CV *</label><input id="resume" name="resume" type="file" required></div>`,
    lever: `<ul>
      <li class="application-question"><label><div class="application-label">Resume/CV ✱</div><div class="application-field"><input type="file" name="resume" id="resume-upload-input" required></div></label></li>
      <li class="application-question"><label><div class="application-label">Full name ✱</div><div class="application-field"><input type="text" name="name" required></div></label></li>
      <li class="application-question"><label><div class="application-label">Email ✱</div><div class="application-field"><input type="email" name="email" required></div></label></li>
    </ul>`,
  };
  return `<h1>Application for Platform Engineer</h1>
    <form id="application-form" action="${path}/submit" method="post" enctype="multipart/form-data">
      ${fields[platform]}
      <label for="why">${question}</label><textarea id="why" name="why" required></textarea>
      <button type="submit" class="template-btn-submit">Submit Application</button>
    </form>`;
}

function accountForm(path, returning) {
  const action = returning ? 'signin' : 'signup';
  const label = returning ? 'Sign In' : 'Create Account';
  return `<main><h1>${label} to apply</h1>
    <form action="${path}/${action}" method="post">
      <label>Email Address <input type="email" name="email" required></label>
      <label>Password <input type="password" name="password" required></label>
      ${returning ? '' : '<label>Verify New Password <input type="password" name="verifyPassword" required></label>'}
      <button type="submit">${label}</button>
    </form></main>`;
}

function employerHandler(platform, state) {
  const path = paths[platform];
  return async (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const html = (body) => res.end(`<!doctype html><html lang="en"><title>Acme Careers</title><body>${body}</body></html>`);
    if (req.url === path && platform === 'workday') {
      return html(`<h1>Platform Engineer</h1>
        <button type="button" data-automation-id="adventureButton" onclick="document.querySelector('dialog').showModal()">Apply</button>
        <dialog data-automation-id="applyModal"><h2>Start Your Application</h2>
          <a data-automation-id="applyManually" href="${path}/apply/applyManually">Apply Manually</a>
        </dialog>`);
    }
    if (req.url === path) {
      return html(`<h1>Platform Engineer</h1><a class="postings-btn template-btn-submit" href="${path}/apply">Apply for this job</a>`);
    }
    if (req.url === `${path}/apply` || req.url === `${path}/apply/applyManually`) {
      return html(accountForm(path, state.verified));
    }
    const bytes = await readBody(req);
    const form = new URLSearchParams(bytes.toString());
    const validLogin = form.get('email') === email && form.get('password') === password;
    if (req.url === `${path}/signup` && validLogin && form.get('verifyPassword') === password) {
      state.signups++;
      return html(`<h1>Verify Your Account</h1><p>We sent a verification code to your email address.</p>
        <form action="${path}/verify" method="post">
          <label>Verification Code <input name="code" data-automation-id="verificationCode" required></label>
          <button type="submit">Verify</button>
        </form>`);
    }
    if (req.url === `${path}/verify` && state.signups === 1 && form.get('code') === code) {
      state.verified = true;
      return html(applicationForm(platform, path));
    }
    if (req.url === `${path}/signin` && state.verified && validLogin) {
      state.signins++;
      return html(applicationForm(platform, path));
    }
    if (req.url === `${path}/submit` && req.method === 'POST') {
      state.submissions.push(bytes);
      return html('<h1>Thank you for applying</h1><p>Your application has been submitted.</p>');
    }
    res.writeHead(400);
    res.end('Unexpected fixture request');
  };
}

function apiHandler(platform, applyUrl, state) {
  const runId = `fixture-${platform}`;
  return async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = await readBody(req);
    const send = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== 'Bearer ljx_fixture') return send({}, 401);
    if (url.pathname.endsWith('/status')) {
      return send({ enabled: true, entitled: true, queued: state.queued ? 1 : 0 });
    }
    if (url.pathname.endsWith('/claim') && state.queued) {
      state.queued = false;
      state.runner = JSON.parse(body).runnerId;
      return send({
        run: { id: runId, applyUrl, atsProvider: platform, attempts: state.finishes.length + 1 },
        packet: {
          job: { title: 'Platform Engineer', company: 'Acme', applyUrl },
          profile: { fullName: 'Sam Rivera', email },
          resume: { available: true, filename: 'approved.pdf', contentType: 'application/pdf' },
          account: {
            siteKey: `${platform}:127.0.0.1${platform === 'workday' ? '' : '/acme'}`,
            siteLabel: 'Acme', username: email, email, password, passwordRef: 'fixture-ref',
            exists: state.verified,
          },
          policy: { maxPages: 8, acceptRequiredConsents: false },
        },
      });
    }
    const data = req.headers['content-type'] === 'application/json' ? JSON.parse(body) : {};
    const runner = data.runnerId || req.headers['x-ai-apply-runner-id'];
    if (!url.pathname.includes(`/runs/${runId}/`) || runner !== state.runner) {
      return send({}, 409);
    }
    if (url.pathname.endsWith('/resume')) {
      state.downloads++;
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="approved.pdf"' });
      return res.end(resume);
    }
    if (url.pathname.endsWith('/verification')) {
      state.verifications++;
      return send({ found: true, code, from: 'no-reply@acme.invalid', receivedAt: new Date().toISOString() });
    }
    if (url.pathname.endsWith('/proof')) return send({});
    if (url.pathname.endsWith('/account')) return send({ account: { status: data.status } });
    if (url.pathname.endsWith('/answers')) {
      state.questions.push(...data.questions.map((item) => item.label));
      return send({ answers: data.questions.map((item) => ({
        key: item.key, answer, source: state.approved ? 'library' : 'ai',
      })) });
    }
    if (url.pathname.endsWith('/events')) {
      state.events.push(data.step);
      if (data.step === 'submit' && !state.approved) return send({ code: 'review_required' }, 409);
      return send({ leaseExpiresAt: new Date(Date.now() + 600_000).toISOString() });
    }
    if (url.pathname.endsWith('/finish')) {
      state.finishes.push(data);
      return send({ run: { id: runId, status: data.outcome } });
    }
    return send({}, 404);
  };
}

for (const platform of Object.keys(paths)) {
  test(`Chromium worker on ${platform}: verify, hold for approval, sign back in and submit the approved résumé`, { timeout: 90_000 }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'apply-worker-platform-'));
    let worker;
    let api;
    let employer;
    t.after(async () => {
      await worker?.close();
      for (const server of [api, employer]) {
        if (server?.listening) await new Promise((resolve) => server.close(resolve));
      }
      await rm(dir, { recursive: true, force: true });
    });
    const state = {
      signups: 0, signins: 0, verified: false, submissions: [], queued: true, approved: false,
      verifications: 0, downloads: 0, events: [], questions: [], finishes: [],
    };
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', '/CN=localhost', '-days', '1'], { stdio: 'ignore' });
    employer = createHttpsServer({ key: await readFile(key), cert: await readFile(cert) }, employerHandler(platform, state));
    const employerBase = await listen(employer, 'https');
    api = createServer(apiHandler(platform, employerBase + paths[platform], state));
    const apiBase = await listen(api, 'http');
    const tokenFile = join(dir, 'token');
    await writeFile(tokenFile, 'ljx_fixture', { mode: 0o600 });
    const fixtureChromium = {
      async launchPersistentContext(profile, options) {
        const context = await chromium.launchPersistentContext(profile, {
          ...options,
          proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' },
          args: [...options.args, '--ignore-certificate-errors', '--disable-background-networking'],
        });
        await context.route('**/*', (route) => {
          const origin = new URL(route.request().url()).origin;
          return origin === employerBase || origin === apiBase ? route.continue() : route.abort();
        });
        return context;
      },
    };
    worker = await startWorker({
      tokenFile, profileDir: join(dir, 'profile'), apiBase, appBase: apiBase + '/jobs', headed: false,
    }, fixtureChromium);
    const first = await worker.control('tick');
    assert.equal(first.reason, 'review-before-submit', JSON.stringify({ first, state }));
    assert.equal(state.verified, true);
    assert.equal(state.verifications, 1);
    assert.equal(state.signups, 1);
    assert.equal(state.submissions.length, 0);
    assert.equal(state.finishes[0].reason, 'review-before-submit');
    assert.equal(state.events.includes('confirm'), false);
    assert.ok(state.questions.some((label) => label.includes('Acme')));
    state.approved = true;
    state.queued = true;
    const second = await worker.control('resume');
    assert.equal(second.outcome, 'submitted', JSON.stringify({ second, state }));
    assert.equal(state.signins, 1);
    assert.equal(state.signups, 1);
    assert.equal(state.verifications, 1);
    assert.equal(state.submissions.length, 1);
    assert.equal(state.downloads, 2);
    assert.deepEqual(state.finishes.map((finish) => finish.outcome), ['needs_user', 'submitted']);
    assert.equal(state.finishes[1].confirmationUrl, employerBase + paths[platform] + '/submit');
    assert.equal(state.events.filter((step) => step === 'confirm').length, 1);
    const submitted = state.submissions[0];
    assert.ok(submitted.includes(resume));
    assert.ok(submitted.includes('filename="approved.pdf"'));
    assert.ok(submitted.includes(email));
    assert.ok(submitted.includes(answer));
  });
}
