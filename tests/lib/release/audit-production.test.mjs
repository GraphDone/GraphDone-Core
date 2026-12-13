import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAudit, ALLOWANCE } from '../../../scripts/audit-production.mjs';

const BEFORE_EXPIRY = new Date('2026-12-06T12:00:00Z');
const AFTER_EXPIRY = new Date('2027-03-02T00:00:00Z');

const advisory = (name, ghsa, severity = 'high') => ({
  source: 1, name, dependency: name, title: `${name} advisory`, severity,
  url: `https://github.com/advisories/${ghsa}`, range: '<9.0.0',
});

const counts = vulnerabilities => {
  const meta = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  for (const entry of Object.values(vulnerabilities)) { meta[entry.severity] += 1; meta.total += 1; }
  return meta;
};

const auditOf = vulnerabilities => JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities,
  metadata: { vulnerabilities: counts(vulnerabilities), dependencies: { prod: 1, total: 1 } },
});

const vulnerable = (name, via, severity = 'high') => ({
  name, severity, isDirect: false, via, effects: [], range: '<9.0.0', nodes: [`node_modules/${name}`], fixAvailable: false,
});

const tarEntry = (ids = ALLOWANCE.advisories, severity = 'high') =>
  vulnerable('tar', ids.map(id => advisory('tar', id)), severity);

const treeOf = dependencies => JSON.stringify({ name: 'graphdone', version: '0.0.0', dependencies });
const tar = { tar: { version: '7.5.22' } };
const tarViaSqlite = treeOf({
  '@graphdone/server': {
    version: '0.0.0',
    dependencies: { sqlite3: { version: '6.0.1', dependencies: { 'node-gyp': { version: '12.4.0', dependencies: tar }, ...tar } } },
  },
});
const noTar = treeOf({ '@graphdone/server': { version: '0.0.0' } });

test('the allowance is the single, dated tar entry the owner approved', () => {
  assert.equal(ALLOWANCE.package, 'tar');
  assert.deepEqual([...ALLOWANCE.parents].sort(), ['node-gyp', 'sqlite3']);
  assert.equal(ALLOWANCE.expires, '2027-03-01');
  assert.equal(ALLOWANCE.advisories.length, 23);
  assert.equal(new Set(ALLOWANCE.advisories).size, 23);
  for (const id of ['GHSA-5qxq-cgm8-6j7r', 'GHSA-343g-5v7x-x325']) assert.ok(ALLOWANCE.advisories.includes(id), id);
  assert.match(ALLOWANCE.reason, /tar 8 breaks node-gyp 12 \(#332\)/);
});

test('tar reached only through sqlite3 and node-gyp, with only the listed advisories, passes', () => {
  const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry() }), treeText: tarViaSqlite, now: BEFORE_EXPIRY });
  assert.deepEqual(result.failures, []);
  assert.equal(result.ok, true);
  assert.equal(result.allowed.length, 1);
  assert.equal(result.allowed[0].package, 'tar');
  assert.equal(result.allowed[0].advisories.length, 23);
  assert.equal(result.allowed[0].daysRemaining, 85);
  assert.equal(result.notes.length, 0);
});

test('a subset of the listed advisories still passes', () => {
  const result = evaluateAudit({
    auditText: auditOf({ tar: tarEntry(ALLOWANCE.advisories.slice(0, 3)) }), treeText: tarViaSqlite, now: BEFORE_EXPIRY,
  });
  assert.equal(result.ok, true);
});

test('tar reached through any other parent fails', () => {
  const tree = treeOf({
    '@graphdone/server': { version: '0.0.0', dependencies: { sqlite3: { version: '6.0.1', dependencies: tar } } },
    'some-extractor': { version: '1.0.0', dependencies: tar },
  });
  const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry() }), treeText: tree, now: BEFORE_EXPIRY });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /some-extractor/);
});

test('tar as a direct dependency of a workspace fails', () => {
  const tree = treeOf({ '@graphdone/server': { version: '0.0.0', dependencies: tar } });
  const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry() }), treeText: tree, now: BEFORE_EXPIRY });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /@graphdone\/server/);
});

test('tar missing from the dependency tree while audit flags it fails closed', () => {
  const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry() }), treeText: noTar, now: BEFORE_EXPIRY });
  assert.equal(result.ok, false);
});

test('tar with an advisory outside the listed set fails', () => {
  const ids = [...ALLOWANCE.advisories, 'GHSA-aaaa-bbbb-cccc'];
  const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry(ids) }), treeText: tarViaSqlite, now: BEFORE_EXPIRY });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /GHSA-aaaa-bbbb-cccc/);
});

test('tar flagged through another vulnerable package fails', () => {
  const entry = tarEntry();
  entry.via.push('minizlib');
  const result = evaluateAudit({ auditText: auditOf({ tar: entry }), treeText: tarViaSqlite, now: BEFORE_EXPIRY });
  assert.equal(result.ok, false);
});

test('any other high advisory fails', () => {
  const result = evaluateAudit({
    auditText: auditOf({ tar: tarEntry(), ws: vulnerable('ws', [advisory('ws', 'GHSA-37g9-w4hg-h9qr')]) }),
    treeText: tarViaSqlite,
    now: BEFORE_EXPIRY,
  });
  assert.equal(result.ok, false);
  assert.equal(result.allowed.length, 1);
  assert.match(result.failures.join('\n'), /ws.*GHSA-37g9-w4hg-h9qr/);
});

test('a high package flagged only through tar is not covered by the allowance', () => {
  const result = evaluateAudit({
    auditText: auditOf({ tar: tarEntry(), sqlite3: vulnerable('sqlite3', ['tar']) }),
    treeText: tarViaSqlite,
    now: BEFORE_EXPIRY,
  });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /sqlite3/);
});

test('critical fails, including critical on tar', () => {
  const other = evaluateAudit({
    auditText: auditOf({ 'cross-spawn': vulnerable('cross-spawn', [advisory('cross-spawn', 'GHSA-w3gc-668g-rf8f', 'critical')], 'critical') }),
    treeText: noTar,
    now: BEFORE_EXPIRY,
  });
  assert.equal(other.ok, false);
  assert.match(other.failures.join('\n'), /critical/);

  const tarCritical = evaluateAudit({
    auditText: auditOf({ tar: tarEntry(ALLOWANCE.advisories, 'critical') }), treeText: tarViaSqlite, now: BEFORE_EXPIRY,
  });
  assert.equal(tarCritical.ok, false);
});

test('after the expiry date the allowance no longer applies', () => {
  const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry() }), treeText: tarViaSqlite, now: AFTER_EXPIRY });
  assert.equal(result.ok, false);
  assert.equal(result.allowed.length, 0);
  assert.match(result.failures.join('\n'), /expired.*2027-03-01/);
});

test('moderate and low advisories do not fail the gate', () => {
  const result = evaluateAudit({
    auditText: auditOf({ hono: vulnerable('hono', [advisory('hono', 'GHSA-4m76-xfj5-7975', 'moderate')], 'moderate') }),
    treeText: noTar,
    now: BEFORE_EXPIRY,
  });
  assert.equal(result.ok, true);
  assert.equal(result.counts.moderate, 1);
});

test('unparseable or error output fails closed', () => {
  const tree = tarViaSqlite;
  for (const auditText of ['', 'not json', '{"error":{"code":"ENOAUDIT","summary":"audit endpoint returned an error"}}', '{"auditReportVersion":2}', '[]']) {
    const result = evaluateAudit({ auditText, treeText: tree, now: BEFORE_EXPIRY });
    assert.equal(result.ok, false, `audit output ${JSON.stringify(auditText)} must fail`);
  }
  for (const treeText of ['', 'not json', '{"error":{"code":"ELSPROBLEMS","summary":"invalid: tar"}}']) {
    const result = evaluateAudit({ auditText: auditOf({ tar: tarEntry() }), treeText, now: BEFORE_EXPIRY });
    assert.equal(result.ok, false, `ls output ${JSON.stringify(treeText)} must fail`);
  }
});

test('nothing vulnerable passes and says the allowance can be deleted', () => {
  const result = evaluateAudit({ auditText: auditOf({}), treeText: noTar, now: BEFORE_EXPIRY });
  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
  assert.match(result.notes.join('\n'), /delete/i);
  assert.match(result.notes.join('\n'), /tar/);
});
