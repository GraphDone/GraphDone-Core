import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as gate from '../../../scripts/audit-production.mjs';

const { evaluateAudit, formatReport } = gate;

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

test('there is no allowance any more', () => {
  assert.equal(gate.ALLOWANCE, undefined);
});

test('nothing vulnerable passes', () => {
  const result = evaluateAudit({ auditText: auditOf({}) });
  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
  assert.match(formatReport(result), /Passed: no high or critical production advisories\./);
});

test('a high advisory on tar fails like any other package', () => {
  const result = evaluateAudit({
    auditText: auditOf({ tar: vulnerable('tar', [advisory('tar', 'GHSA-5qxq-cgm8-6j7r')]) }),
  });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /tar \(high\): GHSA-5qxq-cgm8-6j7r/);
});

test('any other high advisory fails', () => {
  const result = evaluateAudit({ auditText: auditOf({ ws: vulnerable('ws', [advisory('ws', 'GHSA-37g9-w4hg-h9qr')]) }) });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /ws.*GHSA-37g9-w4hg-h9qr/);
});

test('a high package flagged only through another package fails and names it', () => {
  const result = evaluateAudit({ auditText: auditOf({ sqlite3: vulnerable('sqlite3', ['tar']) }) });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /sqlite3 \(high\): via tar/);
});

test('critical fails', () => {
  const result = evaluateAudit({
    auditText: auditOf({ 'cross-spawn': vulnerable('cross-spawn', [advisory('cross-spawn', 'GHSA-w3gc-668g-rf8f', 'critical')], 'critical') }),
  });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /critical/);
  assert.match(formatReport(result), /Failed: 1 problem/);
});

test('moderate and low advisories do not fail the gate', () => {
  const result = evaluateAudit({
    auditText: auditOf({ hono: vulnerable('hono', [advisory('hono', 'GHSA-4m76-xfj5-7975', 'moderate')], 'moderate') }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.counts.moderate, 1);
});

test('an unknown severity fails', () => {
  const result = evaluateAudit({ auditText: JSON.stringify({ vulnerabilities: { odd: { ...vulnerable('odd', []), severity: 'severe' } }, metadata: { vulnerabilities: {} } }) });
  assert.match(result.failures.join('\n'), /unknown severity "severe"/);
  assert.equal(result.ok, false);
});

test('unparseable or error output fails closed', () => {
  for (const auditText of ['', 'not json', '{"error":{"code":"ENOAUDIT","summary":"audit endpoint returned an error"}}', '{"auditReportVersion":2}', '[]']) {
    const result = evaluateAudit({ auditText });
    assert.equal(result.ok, false, `audit output ${JSON.stringify(auditText)} must fail`);
  }
});
