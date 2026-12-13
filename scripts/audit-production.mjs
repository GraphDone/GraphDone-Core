#!/usr/bin/env node
// Production dependency gate for CI. Pure functions are exported for tests.
//
//   node scripts/audit-production.mjs
//
// Runs `npm audit --omit=dev --json` and fails on any high or critical
// advisory. Output that cannot be read fails. There is no allowance: the old
// tar allowance (#332) ended when the root package.json pinned tar 8 and
// node-gyp 13 under sqlite3.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const BLOCKING = new Set(['high', 'critical']);
const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];

function parse(text, label) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { problem: `${label} output is not JSON` };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { problem: `${label} output is not a JSON object` };
  if (value.error) return { problem: `${label} reported an error: ${value.error.summary || value.error.code || JSON.stringify(value.error)}` };
  return { value };
}

const advisoryId = via => /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/.exec(via?.url ?? '')?.[0];

export function evaluateAudit({ auditText }) {
  const result = { ok: false, counts: {}, failures: [] };
  const audit = parse(auditText, 'npm audit');
  if (audit.problem) return { ...result, failures: [audit.problem] };
  const { vulnerabilities, metadata } = audit.value;
  if (!vulnerabilities || typeof vulnerabilities !== 'object' || typeof metadata?.vulnerabilities !== 'object') {
    return { ...result, failures: ['npm audit output has no vulnerabilities report'] };
  }
  for (const severity of SEVERITIES) result.counts[severity] = Number(metadata.vulnerabilities[severity] ?? 0);

  for (const [name, entry] of Object.entries(vulnerabilities)) {
    if (!SEVERITIES.includes(entry?.severity)) {
      result.failures.push(`${name}: unknown severity ${JSON.stringify(entry?.severity)}`);
      continue;
    }
    if (!BLOCKING.has(entry.severity)) continue;
    const ids = (entry.via ?? []).map(via => (typeof via === 'object' ? advisoryId(via) ?? via.url : `via ${via}`));
    result.failures.push(`${name} (${entry.severity}): ${ids.join(', ')}`);
  }
  result.ok = result.failures.length === 0;
  return result;
}

export function formatReport(result) {
  const lines = [];
  const counts = SEVERITIES.map(severity => `${result.counts[severity] ?? '?'} ${severity}`).join(', ');
  lines.push(`Production dependency advisories: ${counts}`);
  if (result.failures.length) {
    lines.push(`Failed: ${result.failures.length} problem(s):`);
    for (const failure of result.failures) lines.push(`  - ${failure}`);
  } else {
    lines.push('Passed: no high or critical production advisories.');
  }
  return lines.join('\n');
}

function npm(args) {
  const run = spawnSync('npm', args, { encoding: 'utf8', env: process.env, maxBuffer: 64 * 1024 * 1024 });
  if (run.error) return `{"error":{"summary":${JSON.stringify(`npm ${args[0]} could not run: ${run.error.message}`)}}}`;
  return run.stdout;
}

function main() {
  const result = evaluateAudit({ auditText: npm(['audit', '--omit=dev', '--json']) });
  console.log(formatReport(result));
  for (const failure of result.failures) console.log(`::error::${failure}`);
  process.exit(result.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
