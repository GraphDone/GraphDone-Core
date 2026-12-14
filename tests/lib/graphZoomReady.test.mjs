import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUNNER_REFERENCE_MS,
  describeMainThread,
  summarizeMainThread,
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

const frame = (startMs, durationMs, scripts = []) => ({
  startMs,
  durationMs,
  blockingMs: Math.max(0, durationMs - 50),
  renderStartMs: -1,
  styleAndLayoutStartMs: -1,
  scripts,
});
const script = (sourceFunctionName, durationMs, sourceCharPosition = 10) => ({
  invoker: 'FrameRequestCallback',
  invokerType: 'user-callback',
  sourceURL: 'http://localhost:3127/assets/index.js',
  sourceFunctionName,
  sourceCharPosition,
  startMs: 0,
  durationMs,
  forcedStyleAndLayoutMs: durationMs / 2,
});

test('no record says so instead of reporting a clean main thread', () => {
  assert.deepEqual(summarizeMainThread(null), { recorded: false });
});

test('a stall is summarized with the scripts that ran in it, longest first', () => {
  const summary = summarizeMainThread({
    supported: { longAnimationFrame: true, longTask: true },
    frames: [
      frame(10, 80, [script('layoutLabels', 60)]),
      frame(200, 9500, [script('repairOverlaps', 9000, 42), script('layoutLabels', 300)]),
    ],
    tasks: [{ startMs: 200, durationMs: 9400 }],
    dropped: 0,
  });
  assert.equal(summary.recorded, true);
  assert.equal(summary.longFrames, 2);
  assert.equal(summary.longFramesMs, 9580);
  assert.equal(summary.longestFrameMs, 9500);
  assert.equal(summary.blockingMs, 30 + 9450);
  assert.equal(summary.longTasks, 1);
  assert.equal(summary.longestTaskMs, 9400);
  assert.deepEqual(summary.topScripts[0], {
    script: 'repairOverlaps FrameRequestCallback http://localhost:3127/assets/index.js:42',
    calls: 1,
    durationMs: 9000,
    forcedStyleAndLayoutMs: 4500,
  });
  assert.deepEqual(summary.topScripts[1], {
    script: 'layoutLabels FrameRequestCallback http://localhost:3127/assets/index.js:10',
    calls: 2,
    durationMs: 360,
    forcedStyleAndLayoutMs: 180,
  });
  assert.equal(summary.longestFrames[0].durationMs, 9500);
});

test('a browser without Long Animation Frames reports that, not zero work', () => {
  const summary = summarizeMainThread({
    supported: { longAnimationFrame: false, longTask: true },
    frames: [],
    tasks: [],
    dropped: 0,
  });
  assert.equal(summary.supported.longAnimationFrame, false);
  assert.equal(summary.longFrames, 0);
});

test('the longest frames are written rounded to a tenth of a millisecond', () => {
  const summary = summarizeMainThread({
    supported: { longAnimationFrame: true, longTask: true },
    frames: [frame(0, 210.20000000001164, [script('zoom', 150.04999999999)])],
    tasks: [],
    dropped: 0,
  });
  assert.equal(summary.longestFrames[0].durationMs, 210.2);
  assert.equal(summary.longestFrames[0].scripts[0].durationMs, 150);
});

test('a failure message names the stall and its scripts without the page origin', () => {
  const summary = summarizeMainThread({
    supported: { longAnimationFrame: true, longTask: true },
    frames: [frame(200, 9500, [script('repairOverlaps', 9000, 42), script('layoutLabels', 300)])],
    tasks: [{ startMs: 200, durationMs: 9400 }],
    dropped: 0,
  });
  assert.equal(describeMainThread(summary),
    'main thread: 1 long frames 9500 ms (longest 9500 ms, blocking 9450 ms); 1 long tasks 9400 ms (longest 9400 ms); ' +
    'top scripts: repairOverlaps FrameRequestCallback /assets/index.js:42 x1 9000 ms (layout 4500 ms); ' +
    'layoutLabels FrameRequestCallback /assets/index.js:10 x1 300 ms (layout 150 ms)');
});

test('a failure message says when nothing was recorded or a browser cannot record', () => {
  assert.equal(describeMainThread(summarizeMainThread(null)), 'main thread: not recorded');
  const quiet = describeMainThread(summarizeMainThread({
    supported: { longAnimationFrame: false, longTask: true }, frames: [], tasks: [], dropped: 2,
  }));
  assert.match(quiet, /2 entries dropped; unsupported: longAnimationFrame; no script over the threshold$/);
});
