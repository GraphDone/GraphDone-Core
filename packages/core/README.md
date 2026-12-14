# `packages/core/` — shared library (`@graphdone/core`)

Plain TypeScript that more than one package needs, kept here so the server and
the browser follow the same rules. It has no UI and no HTTP code.

Today the other packages import four things from it:

| Used by | Import | Why |
| --- | --- | --- |
| [`server/src/agent-api.ts`](../server/src/agent-api.ts) | `agentDiscovery` | The `/api/agent/discovery` document agents read first. |
| [`server/src/operations-api.ts`](../server/src/operations-api.ts) | `OperationsService`, `OPS_SCHEMA` (from `dist/operations.js`) | Feedback and operator review stored in SQLite. |
| [`web/src/components/AgentConnection.tsx`](../web/src/components/AgentConnection.tsx) | `buildAgentPrompt` | The prompt a user copies to connect an agent. |
| [`web/src/lib/offline/link.ts`](../web/src/lib/offline/link.ts) | `taskAssignee` | Reads an item's display assignee in the browser-local workspace. |

It also exports `agentLimits`, which turns usage into remaining allowance and is
not imported in this repo. The graph itself lives elsewhere: the server's GraphQL
schema reads and writes Neo4j through `@neo4j/graphql`, and the MCP server's
`GraphService` computes priority in Cypher.

```mermaid
flowchart LR
  src["src/"] -->|"tsc (npm run build)"| dist["dist/"]
  dist -->|"workspace import"| server["server"]
  src -->|"Vite alias, no build"| web["web"]
  tests["tests/"] -->|vitest| src
```

## What's here

| Path | What it is |
| --- | --- |
| [`src/`](src/README.md) | Library source; [`src/index.ts`](src/index.ts) is the public entry point. |
| [`tests/`](tests/README.md) | Vitest unit tests for the exported contracts. |
| [`package.json`](package.json) | Builds `src/` to `dist/` with `tsc`; no runtime dependencies. |
| [`vitest.config.ts`](vitest.config.ts), `tsconfig.json`, `eslint.config.js` | Test, compiler and lint settings. |

`dist/` is build output and is git-ignored. Because the server loads `dist/`,
build `core` before running the server (Turbo does this for `npm run build`).

## How to run / use

```bash
npm run build -w @graphdone/core       # tsc -> dist/
npm run test -w @graphdone/core        # vitest --run
npm run typecheck -w @graphdone/core
```

Next: read [`src/`](src/README.md) for what each file does.

Up: [`packages/`](../README.md)
