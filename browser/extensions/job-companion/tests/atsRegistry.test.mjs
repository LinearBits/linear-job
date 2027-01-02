import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAtsAdapter,
  isKnownAtsHost,
  listAtsAdapters,
  registerAtsRegistry,
} from '../ats-registry.js';

test('ats-registry covers all 24 canonical ATS adapters and job boards', () => {
  const adapters = listAtsAdapters();
  assert.equal(adapters.length, 24);

  const expectedHosts = [
    ['boards.greenhouse.io', 'greenhouse'],
    ['jobs.lever.co', 'lever'],
    ['jobs.ashbyhq.com', 'ashby'],
    ['acme.wd5.myworkdayjobs.com', 'workday'],
    ['acme.fa.us2.oraclecloud.com', 'oraclehcm'],
    ['careers.teamtailor.com', 'teamtailor'],
    ['www.comeet.com', 'comeet'],
    ['jobs.applytojob.com', 'jazzhr'],
    ['careers.sapsf.eu', 'successfactors'],
    ['linearbits.com', 'linearbits'],
  ];
  for (const [host, expectedId] of expectedHosts) {
    assert.equal(isKnownAtsHost(host), true, `expected ${host} to be recognized`);
    assert.equal(getAtsAdapter(host)?.id, expectedId, `expected ${host} -> ${expectedId}`);
  }

  assert.equal(isKnownAtsHost('www.indeed.com'), true);
  assert.equal(isKnownAtsHost('www.glassdoor.co.uk'), true);
  assert.equal(isKnownAtsHost('example.com'), false);
  assert.equal(getAtsAdapter('example.com'), null);
});

test('registerAtsRegistry is self-contained when serialized for chrome.scripting.executeScript', () => {
  const fnSource = registerAtsRegistry.toString();
  const sandbox = {};
  const runner = new Function('globalThis', `return (${fnSource})();`);
  const ns = runner(sandbox);
  assert.equal(typeof ns.isKnownAtsHost, 'function');
  assert.equal(typeof ns.getAtsAdapter, 'function');
  assert.equal(ns.isKnownAtsHost('jobs.ashbyhq.com'), true);
  assert.equal(ns.getAtsAdapter('acme.oraclecloud.com')?.id, 'oraclehcm');
});
