# `tests/sequences/` — unified harness manifest

The single list of everything the unified test harness can run. `tests/run-unified.mjs`
reads `SEQUENCES` and `PROFILES` from here, runs each chosen sequence through an
adapter, and writes one combined report. CI steps call sequences by name, so this
file is where a test becomes part of a gate.

```mermaid
flowchart LR
  cli["npm run test:unified / node tests/run-unified.mjs"] --> cfg["unified.config.mjs"]
  cfg --> ad["lib/adapters: vitest, playwright, cloud-audit"]
  ad --> agg["lib/reporting: rollup"]
  agg --> out["test-artifacts/unified: report.html + report.json"]
  out --> dash["lib/dashboard"]
```

## What's here

| Path | What it is |
| --- | --- |
| [`unified.config.mjs`](unified.config.mjs) | `SEQUENCES`: each entry names an adapter, a title, its inputs (Playwright arguments or a package folder) and whether it is `blocking`. `PROFILES`: named lists of sequences. `BY_NAME_ONLY`: the sequences no profile runs, each with the reason. |

## Profiles

| Profile | npm script | What it runs |
| --- | --- | --- |
| `smoke` | `npm run test:unified:smoke` | Web unit tests, the smoke gate, passwordless sign-in focus. |
| `pr` | `npm run test:pr` | `smoke` plus the headed new-user acceptance, example-resume, graph, agent, inspector, level-of-detail, wire, large-graph, schematic, layout-recovery, organize-labels, routing, mobile, UI fit, performance-budget, link, link-touch, relationship-edit and zoom-out sequences. All blocking. |
| `full` | `npm run test:unified` | `pr` plus the report-only diagnostics, showcase, matrix, VLM, scale sweep and cloud-audit sequences. |
| `report` | none | Only the report-only capture sequences. |
| `live` | none | The guest journey on the live hosted site (`live-journey`). |
| `journeys` | none | Basic user journeys with success rates ([`e2e/journeys/`](../e2e/journeys/README.md)); `JOURNEY_REPEAT` sets the trials, `JOURNEY_GREP` picks the paths; the time limit is 6 minutes per repeat (`JOURNEY_TIMEOUT_MINUTES` overrides it). |

`pr` and `full` run every sequence that CI's Smoke Gate runs. A sequence that
is in no profile is listed in `BY_NAME_ONLY` with the stack it needs, and
`tests/lib/runner/unified-cli.test.mjs` checks both:

- `prod-smoke` needs the owned production stack; `scripts/test-production-stack.mjs` starts it and runs this sequence.
- `zoom-out-guest-phone` needs the hosted offline build; CI's "Hosted guest journeys" step builds it and runs this sequence.

## How to use

```bash
TEST_URL=http://localhost:3127 node tests/run-unified.mjs --sequence mobile --out test-artifacts/runs/mobile-check
node tests/run-unified.mjs --profile journeys
JOURNEY_GREP=relationship-edit JOURNEY_REPEAT=20 TEST_URL=http://localhost:3127 node tests/run-unified.mjs --sequence journeys
```

To add a test to a gate, add a sequence entry and list it in the right profile;
blocking sequences belong in `smoke` or `pr`. The harness itself (adapters,
runner, reporting) is described in [`tests/lib/`](../lib/README.md) and the full
guide is [Testing](../../docs/testing/README.md).

Up: [`tests/`](../README.md)
