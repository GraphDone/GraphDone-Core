# `packages/core/tests/` — core unit tests

Vitest unit tests for the contracts in [`../src/`](../src/README.md). They run in
Node with no database or browser.

```mermaid
flowchart LR
  turbo["npm run test (root)"] --> vitest["vitest --run (node)"]
  vitest --> tests["contracts.test.ts"]
  tests -->|imports| src["../src/ index"]
```

## What's here

| Path | What it covers |
| --- | --- |
| [`contracts.test.ts`](contracts.test.ts) | `taskAssignee` (object or JSON metadata, bad or oversized input), `buildAgentPrompt` (URL, project, credential, sharing), `agentDiscovery` (hosted-only sharing, enrollment mode) and `agentLimits` (when an agent may work, read or must pause). |

`operations.ts` has no unit tests here. It is exercised end to end through the
API by
[`tests/e2e/quality/operations.spec.ts`](../../../tests/e2e/quality/operations.spec.ts).

## How to run / use

```bash
npm run test -w @graphdone/core           # vitest --run
npm run test:coverage -w @graphdone/core  # v8 coverage of src/
```

Up: [`packages/core/`](../README.md)
