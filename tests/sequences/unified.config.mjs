/**
 * Declarative manifest for the unified test harness (tests/run-unified.mjs).
 * Each sequence names an adapter + its inputs; PROFILES select which run.
 *
 * Profiles:
 *   smoke  — fast blocking signal (unit + THE GATE + a focused e2e)
 *   pr     — broader blocking set for PRs (adds graph, mobile, perf budgets)
 *   full   — everything incl. the capture-heavy, report-only sequences
 *   report — only the capture-heavy report sequences (video / galleries / metrics)
 *
 * A sequence that is in no profile must be listed in BY_NAME_ONLY with the reason
 * (unified-cli.test.mjs checks it), so leaving one out is always on purpose (#269).
 */
const PW = 'GraphDone-Core/dev-neo4j/chromium';
const JOURNEY_REPEAT = Number(process.env.JOURNEY_REPEAT || 10);
// The link paths that need a keyboard modifier (desktopOnly in tests/lib/journeys/linkPaths.ts).
const LINK_KEYBOARD_ONLY = 'JOURNEY link (shift-click|alt-drag):';

export const SEQUENCES = {
  // Blocking signal
  'unit-web': { adapter: 'vitest', title: 'Web unit tests', cwd: 'packages/web', blocking: true },
  'smoke': { adapter: 'playwright', title: 'Smoke gate (THE GATE)', args: ['tests/e2e/smoke/user-smoke.spec.ts', `--project=${PW}`], blocking: true },
  'prod-smoke': { adapter: 'playwright', title: 'Production stack smoke gate', args: ['tests/e2e/smoke/user-smoke.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure'], blocking: true },
  'new-user': { adapter: 'playwright', title: 'Headed new-user acceptance', args: [
    'tests/e2e/quality/new-user-modes.spec.ts',
    'tests/e2e/quality/button-content.spec.ts',
    'tests/e2e/graph/guest-dialog-layout.spec.ts',
    'tests/e2e/graph/responsive-real-workflows.spec.ts',
    'tests/e2e/graph/overview-board-actions.spec.ts',
    'tests/e2e/graph/recorded-ai-work.spec.ts',
    'tests/e2e/graph/admin-dialog-responsive.spec.ts',
    'tests/e2e/smoke/user-smoke.spec.ts',
    'tests/e2e/quality/persona-lifecycle.spec.ts',
    'tests/e2e/quality/graph-motion.spec.ts',
    'tests/e2e/quality/graph-resize.spec.ts',
    'tests/e2e/quality/graph-details.spec.ts',
    'tests/e2e/graph/quick-edit-write-order.spec.ts',
    'tests/e2e/quality/graph-controls.spec.ts',
    'tests/e2e/quality/visual-style.spec.ts',
    `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'example-resume': { adapter: 'playwright', title: 'Example project finished at the next sign-in', args: [
    'tests/e2e/quality/example-resume.spec.ts', `--project=${PW}`, '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'agent-connection': { adapter: 'playwright', title: 'Agent connection and handoff acceptance', args: [
    'tests/e2e/quality/agent-collaboration.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'inspector-readability': { adapter: 'playwright', title: 'Inspector readability acceptance', args: [
    'tests/e2e/graph/inspector-readability.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'semantic-lod': { adapter: 'playwright', title: 'Semantic LOD acceptance', args: [
    'tests/e2e/graph/semantic-lod.spec.ts', 'tests/e2e/graph/local-item-lod.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'nested-lod': { adapter: 'playwright', title: 'Nested semantic LOD acceptance', args: [
    'tests/e2e/graph/nested-semantic-lod.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'item-wires': { adapter: 'playwright', title: 'Item wire consumer acceptance', args: [
    'tests/e2e/graph/item-wire-consumers.spec.ts', 'tests/e2e/graph/topology-organization.spec.ts', 'tests/e2e/graph/item-symbols.spec.ts', 'tests/e2e/graph/relationship-priority.spec.ts', 'tests/e2e/graph/relationship-arrow-pinch.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'large-symbols': { adapter: 'playwright', title: 'Two thousand item zoom acceptance', args: [
    'tests/e2e/graph/large-graph-symbols.spec.ts', `--project=${PW}`, '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'schematic-visual': { adapter: 'playwright', title: 'Schematic fixture visual acceptance', args: [
    '--config=tests/visual/playwright.schematic.config.ts', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'layout-recovery': { adapter: 'playwright', title: 'Durable layout recovery acceptance', args: [
    'tests/e2e/graph/layout-recovery.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'router-navigation': { adapter: 'playwright', title: 'Route compatibility acceptance', args: [
    'tests/e2e/auth/router-navigation.spec.ts', `--project=${PW}`, '--headed', '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'e2e-auth': { adapter: 'playwright', title: 'Auth e2e — passwordless focus', args: ['tests/e2e/auth/passwordless-focus.spec.ts', `--project=${PW}`], blocking: true },
  'e2e-graph': { adapter: 'playwright', title: 'Graph e2e — camera', args: ['tests/e2e/graph/camera.spec.ts', `--project=${PW}`], blocking: true },
  'mobile': { adapter: 'playwright', title: 'Mobile audit', args: ['--grep', '@mobile|@audit', `--project=${PW}`, '--workers=1', '--retries=0', '--trace=retain-on-failure'], blocking: true },
  'devices': { adapter: 'playwright', title: 'UI fit — every screen on iPhone, iPad and desktop Chrome/Safari', args: ['--project=ui-fit:*', '--workers=4', '--retries=0', '--trace=retain-on-failure'], blocking: true },
  'perf-budgets': { adapter: 'playwright', title: 'Perf budgets (ADAPT-8)', args: ['tests/perf/graph-perf.spec.ts', '--project=perf', '--workers=1', '--retries=0', '--trace=retain-on-failure'], blocking: true },
  // Capture-heavy, report-only (own Playwright projects; specs under tests/e2e/reports/)
  'diagnostics': { adapter: 'playwright', title: 'Graph-geometry diagnostics', args: ['--project=geometry'], blocking: false },
  'showcase': { adapter: 'playwright', title: 'Showcase — video + screenshots', args: ['--project=showcase'], blocking: false },
  'matrix': { adapter: 'playwright', title: 'Feature × resolution matrix', args: ['--project=matrix'], blocking: false },
  'vlm': { adapter: 'playwright', title: 'Local-VLM visual eval (skips w/o endpoints)', args: ['--project=vlm'], blocking: false },
  'perf-scale': { adapter: 'playwright', title: 'Large-scale perf sweep', args: ['--project=perf-scale'], blocking: false },
  // LIVE Cloudflare site, from a guest user's point of view (desktop + phone),
  // recording .webm video + a labelled screenshot per step. Drives the real
  // production SPA — run with TEST_URL=https://graphdone.com.
  'live-journey': { adapter: 'playwright', title: 'Live site user journey (desktop + mobile)', args: ['--project=live-journey'], blocking: false },
  // BASIC JOURNEYS: every way to do each basic thing (link, relationship edit),
  // on desktop, tablet and phone, repeated so the report shows a success rate
  // and its 95% lower bound per path. JOURNEY_BACKEND=hosted-guest with
  // TEST_URL=<hosted site> runs the same journeys as a guest on the hosted
  // build; JOURNEY_GREP=<title pattern> measures only matching paths. The
  // time limit grows with the repeats (JOURNEY_TIMEOUT_MINUTES overrides it):
  // a fixed 15 minutes stopped a 20-repeat run before Playwright wrote any result.
  'journeys': { adapter: 'playwright', title: 'Basic journeys — success rate per path and device', args: [
    '--project=journeys', '--project=journeys-ipad', '--project=journeys-iphone',
    `--repeat-each=${JOURNEY_REPEAT}`, '--workers=4', '--retries=0',
    ...(process.env.JOURNEY_GREP ? [`--grep=${process.env.JOURNEY_GREP}`] : []),
  ], timeoutMs: Number(process.env.JOURNEY_TIMEOUT_MINUTES || JOURNEY_REPEAT * 6) * 60_000, blocking: false },
  // CONNECT TWO ITEMS (#262): every way to connect two items, once each, on
  // desktop, then on iPad and iPhone without the two keyboard gestures (Shift-click,
  // Alt-drag), which touch devices do not have. Two sequences, because a blocking
  // run allows no skips. The repeated measurement is the journeys sequence.
  'link': { adapter: 'playwright', title: 'Connect two items — every path, desktop', args: [
    'tests/e2e/journeys/link.spec.ts', '--project=journeys',
    '--workers=2', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  'link-touch': { adapter: 'playwright', title: 'Connect two items — every touch path, iPad and iPhone', args: [
    'tests/e2e/journeys/link.spec.ts', '--project=journeys-ipad', '--project=journeys-iphone',
    `--grep-invert=${LINK_KEYBOARD_ONLY}`, '--workers=2', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  // ORGANIZE LABELS: after "Organize around connections" every relationship
  // label is readable (not under a card or another label, inside its edge's
  // gap) and no card title splits a word, on desktop and iPhone, for Welcome
  // and a launch checklist; a graph of unplaced items opens no smaller than
  // its titles and labels show.
  'organize-labels': { adapter: 'playwright', title: 'Organize — every relationship label readable', args: [
    'tests/e2e/journeys/organize-labels.spec.ts', '--project=journeys', '--project=journeys-iphone',
    '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  // RELATIONSHIP EDIT (#262): change a relationship's type through every type,
  // flip it, reload, delete it, and see a second tab catch up, once per path on
  // desktop, iPad and iPhone. The repeated measurement is the journeys sequence.
  // A guest's workspace lives in one browser, so with JOURNEY_BACKEND=hosted-guest
  // the second-tab path is left out rather than skipped (a blocking run allows no skips).
  'relationship-edit': { adapter: 'playwright', title: 'Relationship edit — type, flip, reload, delete on every device', args: [
    'tests/e2e/journeys/relationship-edit.spec.ts', '--project=journeys', '--project=journeys-ipad', '--project=journeys-iphone',
    '--workers=2', '--retries=0', '--trace=retain-on-failure',
    ...(process.env.JOURNEY_BACKEND === 'hosted-guest' ? ['--grep-invert=relationship-edit second-tab'] : []),
  ], blocking: true },
  // ZOOM OUT (#277): from the Welcome graph to the projects, every step must show
  // readable text and the levels go items → graph → neighbouring graphs →
  // projects, on desktop, iPad and iPhone. Needs the example project new
  // workspaces get. With it, zoom-over-controls (#349): a wheel or pinch that
  // starts on a floating graph button zooms the graph.
  'zoom-out': { adapter: 'playwright', title: 'Zoom out — every level labelled, items to projects', args: [
    'tests/e2e/journeys/zoom-out.spec.ts', 'tests/e2e/journeys/zoom-over-controls.spec.ts', '--project=journeys', '--project=journeys-ipad', '--project=journeys-iphone',
    '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  // The phone pinch journey needs the browser-local starter workspace that is
  // only present in the hosted offline build. Its dedicated blocking sequence
  // is run by that build's CI step, never collected as a self-hosted skip.
  'zoom-out-guest-phone': { adapter: 'playwright', title: 'Hosted guest phone — pinch into a sibling graph', args: [
    'tests/e2e/journeys/zoom-out-guest-phone.spec.ts', '--project=journeys-guest-iphone',
    '--workers=1', '--retries=0', '--trace=retain-on-failure',
  ], blocking: true },
  // Cross-repo: ingest the newest GraphDone-Cloud live-audit findings.json (sibling
  // repo) into the unified report. Skips cleanly when absent.
  'cloud-audit': { adapter: 'cloud-audit', title: 'Cloud live audit (ingested)', blocking: false },
};

// Sequences no profile runs, and why. Each needs a stack a profile run does not start.
export const BY_NAME_ONLY = {
  'prod-smoke': 'needs the owned production stack; scripts/test-production-stack.mjs starts it and runs this by name',
  'zoom-out-guest-phone': 'needs the hosted offline build; CI\'s "Hosted guest journeys" step builds it and runs this by name',
};

export const PROFILES = {
  smoke: ['unit-web', 'smoke', 'e2e-auth'],
  pr: ['unit-web', 'smoke', 'e2e-auth', 'new-user', 'example-resume', 'e2e-graph', 'agent-connection', 'inspector-readability', 'semantic-lod', 'nested-lod', 'item-wires', 'large-symbols', 'schematic-visual', 'layout-recovery', 'organize-labels', 'router-navigation', 'mobile', 'devices', 'perf-budgets', 'link', 'link-touch', 'relationship-edit', 'zoom-out'],
  full: ['unit-web', 'smoke', 'e2e-auth', 'new-user', 'example-resume', 'e2e-graph', 'agent-connection', 'inspector-readability', 'semantic-lod', 'nested-lod', 'item-wires', 'large-symbols', 'schematic-visual', 'layout-recovery', 'organize-labels', 'router-navigation', 'mobile', 'devices', 'perf-budgets', 'link', 'link-touch', 'relationship-edit', 'zoom-out', 'diagnostics', 'showcase', 'matrix', 'vlm', 'perf-scale', 'cloud-audit'],
  report: ['diagnostics', 'showcase', 'matrix', 'vlm', 'perf-scale', 'cloud-audit'],
  live: ['live-journey'],
  journeys: ['journeys'],
};
