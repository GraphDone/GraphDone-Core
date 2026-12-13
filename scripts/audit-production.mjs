#!/usr/bin/env node
// Production dependency gate for CI. Pure functions are exported for tests.
//
//   node scripts/audit-production.mjs
//
// Runs `npm audit --omit=dev --json` and `npm ls tar --omit=dev --all --json`
// and fails on any high or critical advisory, except one that matches the
// dated ALLOWANCE below in every respect. Output that cannot be read fails.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const ALLOWANCE = Object.freeze({
  package: 'tar',
  parents: Object.freeze(['sqlite3', 'node-gyp']),
  advisories: Object.freeze([
    'GHSA-25mm-r35j-6hgm', 'GHSA-mhqm-9wj8-w7r4', 'GHSA-jmj2-9c5q-vw73', 'GHSA-hqgx-p3r3-2cfg',
    'GHSA-gvrf-jx37-rjv5', 'GHSA-6wwr-g865-f46r', 'GHSA-4pf9-5fpx-xmr6', 'GHSA-3wwj-8j6r-q339',
    'GHSA-98v3-7xjr-fg83', 'GHSA-wpwg-r92p-fjjh', 'GHSA-rgjp-p5j7-w36x', 'GHSA-qv2w-fc3h-pm27',
    'GHSA-p96f-8xj2-g85p', 'GHSA-mpg7-vg3p-wc3m', 'GHSA-ffhw-4r4q-5cwv', 'GHSA-7c32-79xj-j3jp',
    'GHSA-72fp-85cc-g945', 'GHSA-ph3c-p786-j4rp', 'GHSA-xm6h-2993-3ch9', 'GHSA-9hmx-4f52-v64x',
    'GHSA-9239-v992-p74f', 'GHSA-5qxq-cgm8-6j7r', 'GHSA-343g-5v7x-x325',
  ]),
  expires: '2027-03-01',
  reason: 'tar 7 has no fixed release. tar 8 breaks node-gyp 12 (#332), the only node-gyp sqlite3 6.0.1 declares; node-gyp 13.2.0 accepts tar 8 but needs Node ^22.22.2, above the 22.18.0 floor. Only used when building native modules from source.',
});

const BLOCKING = new Set(['high', 'critical']);
const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];
const DAY = 24 * 60 * 60 * 1000;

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

export function directParents(tree, name) {
  const parents = [];
  const walk = (node, parent) => {
    for (const [child, sub] of Object.entries(node?.dependencies ?? {})) {
      if (child === name) parents.push(parent);
      walk(sub, child);
    }
  };
  walk(tree, tree?.name ?? '(root)');
  return parents;
}

// The allowance is valid through its expiry date (UTC) and stops at the start
// of the next day.
export function allowanceEnd(allowance = ALLOWANCE) {
  return Date.parse(`${allowance.expires}T00:00:00Z`) + DAY;
}

function allowanceProblems(entry, tree, now, allowance) {
  const problems = [];
  if (now.getTime() >= allowanceEnd(allowance)) {
    problems.push(`the ${allowance.package} allowance expired after ${allowance.expires} (UTC)`);
  }
  if (entry.severity !== 'high') problems.push(`severity is ${entry.severity}; the allowance covers high only`);
  const listed = new Set(allowance.advisories);
  for (const via of entry.via ?? []) {
    if (typeof via !== 'object' || via === null) {
      problems.push(`flagged through another package (${via}), not only its own advisories`);
      continue;
    }
    const id = advisoryId(via);
    if (via.name !== allowance.package || !id || !listed.has(id)) {
      problems.push(`advisory ${id ?? via.url ?? via.title} is not in the allowed set`);
    }
  }
  if (!(entry.via ?? []).length) problems.push('no advisories listed');
  const parents = directParents(tree, allowance.package);
  if (!parents.length) problems.push(`${allowance.package} does not appear in the production dependency tree`);
  const others = [...new Set(parents.filter(parent => !allowance.parents.includes(parent)))];
  if (others.length) problems.push(`reached through ${others.join(', ')}, not only ${allowance.parents.join(' or ')}`);
  return problems;
}

export function evaluateAudit({ auditText, treeText, now = new Date(), allowance = ALLOWANCE }) {
  const result = { ok: false, counts: {}, failures: [], allowed: [], notes: [] };
  const audit = parse(auditText, 'npm audit');
  if (audit.problem) return { ...result, failures: [audit.problem] };
  const { vulnerabilities, metadata } = audit.value;
  if (!vulnerabilities || typeof vulnerabilities !== 'object' || typeof metadata?.vulnerabilities !== 'object') {
    return { ...result, failures: ['npm audit output has no vulnerabilities report'] };
  }
  for (const severity of SEVERITIES) result.counts[severity] = Number(metadata.vulnerabilities[severity] ?? 0);

  const tree = parse(treeText, 'npm ls');
  if (tree.problem) result.failures.push(tree.problem);

  for (const [name, entry] of Object.entries(vulnerabilities)) {
    if (!SEVERITIES.includes(entry?.severity)) {
      result.failures.push(`${name}: unknown severity ${JSON.stringify(entry?.severity)}`);
      continue;
    }
    if (!BLOCKING.has(entry.severity)) continue;
    const ids = (entry.via ?? []).map(via => (typeof via === 'object' ? advisoryId(via) ?? via.url : `via ${via}`));
    if (name === allowance.package && !tree.problem) {
      const problems = allowanceProblems(entry, tree.value, now, allowance);
      if (!problems.length) {
        result.allowed.push({
          package: name,
          severity: entry.severity,
          advisories: ids,
          parents: [...new Set(directParents(tree.value, name))],
          expires: allowance.expires,
          daysRemaining: Math.floor((allowanceEnd(allowance) - now.getTime()) / DAY),
          reason: allowance.reason,
        });
        continue;
      }
      result.failures.push(`${name} (${entry.severity}): ${ids.join(', ')}; not allowed: ${problems.join('; ')}`);
      continue;
    }
    result.failures.push(`${name} (${entry.severity}): ${ids.join(', ')}`);
  }

  if (!vulnerabilities[allowance.package] || !BLOCKING.has(vulnerabilities[allowance.package].severity)) {
    result.notes.push(`${allowance.package} has no high advisory any more: delete ALLOWANCE from scripts/audit-production.mjs.`);
  }
  result.ok = result.failures.length === 0;
  return result;
}

export function formatReport(result) {
  const lines = [];
  const counts = SEVERITIES.map(severity => `${result.counts[severity] ?? '?'} ${severity}`).join(', ');
  lines.push(`Production dependency advisories: ${counts}`);
  for (const entry of result.allowed) {
    lines.push(
      `Allowed until ${entry.expires} (UTC), ${entry.daysRemaining} day(s) left: ${entry.package} (${entry.severity}) via ${entry.parents.join(', ')}`,
      `  ${entry.reason}`,
      `  ${entry.advisories.join(' ')}`,
    );
  }
  for (const note of result.notes) lines.push(`Note: ${note}`);
  if (result.failures.length) {
    lines.push(`Failed: ${result.failures.length} problem(s):`);
    for (const failure of result.failures) lines.push(`  - ${failure}`);
  } else {
    lines.push('Passed: no high or critical production advisories outside the allowance.');
  }
  return lines.join('\n');
}

function npm(args) {
  const run = spawnSync('npm', args, { encoding: 'utf8', env: process.env, maxBuffer: 64 * 1024 * 1024 });
  if (run.error) return `{"error":{"summary":${JSON.stringify(`npm ${args[0]} could not run: ${run.error.message}`)}}}`;
  return run.stdout;
}

function main() {
  const result = evaluateAudit({
    auditText: npm(['audit', '--omit=dev', '--json']),
    treeText: npm(['ls', ALLOWANCE.package, '--omit=dev', '--all', '--json']),
  });
  console.log(formatReport(result));
  for (const failure of result.failures) console.log(`::error::${failure}`);
  process.exit(result.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
