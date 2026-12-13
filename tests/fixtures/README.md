# `tests/fixtures/` — static test data

Fixed data files that tests read instead of building inputs inline: persona
scenarios for the quality runs.

```mermaid
flowchart LR
  personas["quality/personas.json"] --> spec["e2e/quality/persona-lifecycle.spec.ts"]
  spec --> app["web app + API readback"]
```

## What's here

| Path | What it is |
| --- | --- |
| [`quality/`](quality/README.md) | Six persona scenarios (household, student, solo engineer, small/large/research team) that the persona acceptance run executes. |

Data that a test creates at run time (graphs, items) is made through helpers in
[`tests/lib/`](../lib/README.md) and deleted afterwards, not stored here.

Up: [`tests/`](../README.md)
