# `packages/core/src/` — core library source

The source of `@graphdone/core`: small contracts that the server and web app
share. Start at [`index.ts`](index.ts), which lists every export.

```mermaid
flowchart LR
  agent["agent-contract.ts, agent-prompt.ts"] --> apiAgent["server /api/agent, web agent dialog"]
  task["taskAssignment.ts"] --> offline["web offline link"]
  ops["operations.ts"] -->|"dist/operations.js"| apiOps["server /api/ops"]
```

## What's here

| Path | What it is |
| --- | --- |
| [`index.ts`](index.ts) | Public exports. Everything below except `operations.ts`. |
| [`agent-contract.ts`](agent-contract.ts) | `agentDiscovery`: the machine-readable agent API description (routes, limits, recovery rules), shared by hosted and self-hosted builds. `agentLimits` turns usage into remaining allowance (not imported in this repo). |
| [`agent-prompt.ts`](agent-prompt.ts) | `buildAgentPrompt`: the text the UI copies so an agent can connect to one project. |
| [`taskAssignment.ts`](taskAssignment.ts) | `taskAssignee`: reads the display assignee from item metadata. Display only, never an access grant. |
| [`operations.ts`](operations.ts) | `OperationsService` and `OPS_SCHEMA`: user feedback, operator review, scoped operator tokens and a public announcement, over a small SQL database. Not re-exported from `index.ts`; the server imports `dist/operations.js` directly. |

Next: the tests for these contracts are in [`../tests/`](../tests/README.md).

Up: [`packages/core/`](../README.md)
