# `packages/web/src/graphql/` — graph (project) operations

GraphQL documents for graphs: the projects and sub-graphs a user opens. They
are used by [`../contexts/GraphContext.tsx`](../contexts/GraphContext.tsx).
Queries for work items, edges, users and the rest are in
[`../lib/queries.ts`](../lib/queries.ts).

```mermaid
flowchart LR
  docs["graph.ts"] --> ctx["contexts/GraphContext.tsx"]
  ctx --> apollo["lib/apollo.ts"]
  apollo -->|"online"| server["server /graphql"]
  apollo -->|"offline sync on"| offline["lib/offline/link.ts"]
```

| Path | What it is |
| --- | --- |
| [`graph.ts`](graph.ts) | `GET_GRAPHS_BY_USER` (the graphs list), `CREATE_GRAPH`, `UPDATE_GRAPH`, `DELETE_GRAPH`, `GET_CHILD_GRAPHS`, and the `…STARTER…` operations the example workspace writes with. `GET_GRAPHS` is used only by the browser-local link tests. |

The server-side types they query are in
[`packages/server/src/schema/neo4j-schema.ts`](../../../server/src/schema/neo4j-schema.ts).

Up: [`src/`](../README.md)
