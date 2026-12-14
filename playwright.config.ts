import { defineConfig, devices } from '@playwright/test';
import { uiFitProjects } from './tests/lib/ui-fit/devices.mjs';

/**
 * @see https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  testDir: './tests/e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [['html', { outputFolder: 'test-artifacts/reports/playwright-report' }]],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: process.env.TEST_URL || 'https://localhost:3128',

    /* Stream isolated headed QC through scripts/headed-viewer.mjs while using
     * the installed Chrome build instead of requiring a bundled browser. */
    ...(process.env.QC_BROWSER_PORT
      ? { channel: 'chrome', launchOptions: { args: [`--remote-debugging-port=${process.env.QC_BROWSER_PORT}`] } }
      : {}),

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
    
    /* Screenshot options */
    screenshot: { mode: 'only-on-failure', fullPage: true },
    
    /* Ignore HTTPS errors for self-signed certificates in development */
    ignoreHTTPSErrors: true,
  },

  /* Where Playwright writes per-test artifacts (videos, screenshots, traces).
   * The showcase report generator reads from here. */
  outputDir: 'test-artifacts/playwright-output',

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'GraphDone-Core/dev-neo4j/chromium',
      // Capture-heavy, report-only specs live under tests/e2e/reports/ and run in
      // their own projects below; keep that whole folder out of the default (fast)
      // project so the smoke gate stays quick.
      testIgnore: ['**/reports/**', '**/journeys/**'],
      use: { ...devices['Desktop Chrome'] },
    },

    /* Basic user journeys: every way to do each basic thing, from the real landing
     * page, repeated (--repeat-each) so the unified report gives a success rate per
     * path. JOURNEY_BACKEND=selfhost|hosted-guest picks how to enter and where the
     * saved truth is read. Run: node tests/run-unified.mjs --sequence journeys */
    {
      name: 'journeys',
      testMatch: /journeys\/.*\.spec\.ts/,
      testIgnore: /zoom-out-guest-phone\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
    },
    {
      name: 'journeys-ipad',
      testMatch: /journeys\/.*\.spec\.ts/,
      testIgnore: /zoom-out-guest-phone\.spec\.ts/,
      // Chromium with the device's screen, touch and user agent: WebKit cannot pinch,
      // and zooming is how a touch user reaches the + and gear controls.
      use: { ...devices['iPad Pro 11'], browserName: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
    },
    {
      name: 'journeys-iphone',
      testMatch: /journeys\/.*\.spec\.ts/,
      testIgnore: /zoom-out-guest-phone\.spec\.ts/,
      use: { ...devices['iPhone 13'], browserName: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
    },
    ...(process.env.JOURNEY_BACKEND === 'hosted-guest' ? [{
      name: 'journeys-guest-iphone',
      testMatch: /zoom-out-guest-phone\.spec\.ts/,
      use: { ...devices['iPhone 13'], browserName: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
    }] : []),

    /* The massive resolution × feature report: every screen + key feature,
     * screenshotted + audited at every viewport, into the Playwright HTML report.
     * Local + heavy; run via `npm run report:matrix`. One shared login (the
     * matrix-setup dependency) feeds storageState so the ~100 cells don't re-login. */
    {
      name: 'matrix-setup',
      testMatch: /matrix\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'matrix',
      testMatch: /feature-matrix\.spec\.ts/,
      dependencies: ['matrix-setup'],
      use: { ...devices['Desktop Chrome'], storageState: 'test-artifacts/matrix-auth.json', screenshot: 'on' },
    },

    /* Showcase: records web-friendly .webm video + full-page screenshots of
     * every mode of operation, across the responsive viewport matrix. Run via
     * `npm run report:showcase`. Heavy by design — not part of the smoke gate. */
    {
      name: 'showcase',
      testMatch: /showcase\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        video: 'on',
        screenshot: 'on',
        trace: 'retain-on-failure',
      },
    },

    /* LIVE Cloudflare user journey: drives the real production SPA as a guest on
     * desktop + phone, recording .webm video + a labelled screenshot per step.
     * Run via the unified harness:
     *   TEST_URL=https://graphdone.com node tests/run-unified.mjs --profile live --out ...
     * Heavy + network-bound; report-only, never part of the smoke gate. */
    {
      name: 'live-journey',
      testMatch: /live-cloud-journey\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        video: 'on',
        screenshot: 'on',
        trace: 'retain-on-failure',
        ignoreHTTPSErrors: true,
      },
    },

    /* Performance budgets (ADAPT-8). Lives in tests/perf, run via
     * `npm run test:perf`. Reads window.__graphPerf / API latency and asserts
     * budgets. Kept separate from the smoke gate so it can have its own
     * thresholds and run cadence. */
    {
      name: 'perf',
      testDir: './tests/perf',
      // The large-scale sweep is heavy and report-only; it has its own project
      // so `test:perf` (the budget gate) stays fast.
      testIgnore: /scale-sweep\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },

    /* Large-scale graph creation + performance metric sweep. Seeds graphs of
     * increasing size and records window.__graphPerf across them. Heavy +
     * report-only; run via `npm run test:perf:scale`. */
    {
      name: 'perf-scale',
      testDir: './tests/perf',
      testMatch: /scale-sweep\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },

    /* Local-VLM visual evaluation across personas. Skips unless VLM_ENDPOINTS
     * is set in .env.test.local. Run via `npm run test:vlm`. */
    {
      name: 'vlm',
      testDir: './tests/e2e',
      testMatch: /vlm-evaluation\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], screenshot: 'on' },
    },

    /* Graph-geometry diagnostics: measures node/edge/label geometry from the
     * rendered DOM (edge attachment, label fit, overlaps) to SEE layout issues
     * before/after a fix. Report-only. Run via `npm run test:geometry`. */
    {
      name: 'geometry-setup',
      testDir: './tests/diagnostics',
      testMatch: /hierarchy-demo\.setup\.ts/,
    },
    {
      name: 'geometry',
      testDir: './tests/diagnostics',
      dependencies: ['geometry-setup'],
      use: { ...devices['Desktop Chrome'], screenshot: 'on' },
    },

    /* UI fit gate: every screen in tests/devices/screens.ts on iPhone, iPad and
     * desktop Chrome/Safari (WebKit for Apple devices), checking every control's
     * name, size, centring and fit. Run via `npm run test:devices`. */
    ...uiFitProjects(),

    // Commented out until browsers installed with system dependencies
    // {
    //   name: 'GraphDone-Core/dev-neo4j/firefox',
    //   use: { ...devices['Desktop Firefox'] },
    // },

    // {
    //   name: 'GraphDone-Core/dev-neo4j/webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Auto-start a dev server ONLY for bare local runs. When TEST_URL is set
   * (run-pr-tests, CI, ./start test) the stack is externally managed —
   * webServer must stay off, or CI=true makes Playwright refuse the already
   * -running server ("port is already used") and every suite dies at
   * collection. That one interaction silently killed the whole E2E gate. */
  ...(process.env.TEST_URL
    ? {}
    : {
        webServer: {
          command: 'npm run dev',
          url: 'http://localhost:3127',
          reuseExistingServer: !process.env.CI,
        },
      }),
});
