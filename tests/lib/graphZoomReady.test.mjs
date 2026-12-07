import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUNNER_REFERENCE_MS,
  ZOOM_BUDGET_MS,
  zoomBudget,
} from './graphZoomReady.ts';

test('a zoom gets 5 s on a runner at or faster than the reference', () => {
  assert.equal(ZOOM_BUDGET_MS, 5000);
  assert.equal(RUNNER_REFERENCE_MS, 255);
  assert.equal(zoomBudget(98).budgetMs, 5000);
  assert.equal(zoomBudget(RUNNER_REFERENCE_MS).budgetMs, 5000);
});

test('a slower runner gets a proportionally larger budget', () => {
  assert.equal(zoomBudget(RUNNER_REFERENCE_MS * 1.5).budgetMs, 7500);
});

test('the budget never exceeds twice the reference budget', () => {
  assert.equal(zoomBudget(RUNNER_REFERENCE_MS * 2).budgetMs, 10000);
  assert.equal(zoomBudget(RUNNER_REFERENCE_MS * 3).budgetMs, 10000);
});

test('the message names the budget, the measured workload and the reference', () => {
  const budget = zoomBudget(382.6);
  assert.equal(budget.calibrationMs, 382.6);
  assert.equal(budget.referenceMs, 255);
  assert.match(
    budget.describe('Zoom'),
    /^Zoom must finish within 5 s on a reference-speed runner \(7502 ms here: workload 383 ms vs reference 255 ms\)$/
  );
});

test('an unusable calibration fails instead of granting a budget', () => {
  for (const bad of [Number.NaN, 0, -1, Infinity, undefined])
    assert.throws(() => zoomBudget(bad), /calibration/);
});
