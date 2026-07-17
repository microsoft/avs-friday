# FRIDAY — Copilot instructions

FRIDAY tests a Geneva V2 monitor against real data by calling Geneva's **own**
production preview engine and rendering an honest per-resource report.

## The one rule

**Call Geneva. Do not reimplement its evaluation.** FRIDAY has no monitor-math
of its own — no threshold logic, no aggregation, no expression evaluator. The
verdict comes from Geneva's `MonitorPreviewController`. If you find yourself
computing whether a resource fires, stop: read
`alertConditionResult.violated` from Geneva's response instead.

## Trust model (do not weaken)

- `executionStatus` (`complete | partial | failed`) is **separate** from
  `verdict` (`would_fire | would_not_fire | indeterminate`).
- **Never synthesize data.** An auth/network/parse error is a batch error that
  downgrades the status. It must never become a silent zero or a false
  "would_not_fire".
- A `failed` run is always `indeterminate`. A `complete` run is never
  `indeterminate`. These invariants live in `src/report/envelope.ts` and are
  enforced by zod + `assertEnvelopeInvariants`.
- Every firing cites a decision-trace evidence id. Provenance pins the monitor
  content hash + window + tenant.

## Architecture

```
cli.ts → commands/{test,doctor}.ts → geneva/{auth,preview-client,models}
                                    → report/{from-preview,envelope,render-*}
                                    → monitor/loader · util/{result,time}
```

- **Boundaries return `Result<T,E>`** (`util/result.ts`); only `cli.ts` maps a
  `Result` to an exit code / stderr. Do not throw across modules.
- **zod validates all external input** (`geneva/models.ts`,
  `report/envelope.ts`). Response schemas `.passthrough()` unknown fields.
- Keep modules short and single-purpose; no global state; each testable in
  isolation with injected deps.

## Verified Geneva contract

- Scope: `https://microsoftmetrics.com/user_impersonation`.
- Home stamp: `GET global.prod.microsoftmetrics.com/public/monitoringAccount/{account}/homeStamp`.
- Prefix `user-api/` for an `az` user bearer (`api/` is machine-cert only).
- Send `Accept: application/json` or Geneva returns XML.
- `preview/combination` needs the full `monitorConfiguration`;
  `maxCombinationToReturn` is a per-partition series cap.
- Batch `preview/` (≤100 combinations/call) to stay under the cap.

## Workflow

- Gate before merge: `npm run validate` (tsc + vitest + eslint) must pass.
- TDD: a failing test before code. Tests are offline against
  `test/fixtures/`; live calls are gated behind real auth.
- Commits: one sentence, no `Co-authored-by` trailers.
- Never commit secrets (`.geneva-cookies.json`, tokens) or generated reports.
