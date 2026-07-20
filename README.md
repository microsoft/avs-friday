# FRIDAY

Test a Geneva V2 monitor against **real data** and get an honest, per-resource
report — in one command.

FRIDAY is a thin, trustworthy client over Geneva's **own production monitor
preview engine**. It does not reimplement Geneva's evaluation logic, so there is
nothing to drift and nothing to keep in sync. The numbers in the report are the
numbers Geneva itself computes.

> Named in the Iron Man line: FRIDAY succeeds JARVIS. This tool leans on
> Geneva's Jarvis-era preview engine to rehearse a monitor before it goes live.

## Why

The verdict is the whole product, so honesty comes first:

- **Execution status is separate from the verdict.** A run that couldn't get
  data reports `indeterminate` / `partial` / `failed` — never a false
  "would not fire."
- **We never synthesize data.** An auth or network error is an error, not a
  quiet zero.
- **Exact fidelity.** Evaluation is Geneva's, not ours.

## Install

Node ≥ 20. From the internal ADO Artifacts feed:

```
npm i -g @avs/friday
```

## Use

```
friday test <monitor> [options]     # monitor = path | guid | name
friday serve [--port 7071]          # local web UI: pick monitor + branch, run, compare
friday doctor [--json]              # check auth, Geneva reachability, repo
```

### Simulate UI (`friday serve`)

`friday serve` launches a local web app (binds `127.0.0.1` only) that mirrors the
old Spire simulate page on the new preview backend:

- **Searchable monitor picker** — every monitor in the repo, filter as you type.
- **Searchable branch selector** — the monitor repo's own git branches.
- **Single mode** — run one monitor at one branch → per-resource grid grouped by dimension.
- **Compare mode** — base branch vs change branch → per-resource diff (new firing,
  resolved, severity up/down, indeterminate) with base/change tabs.

It needs two env vars (same names Spire uses):

It needs one env var pointing at a **clone of the monitor repo**
(`Azure-Dedicated-AVS-Geneva-SkyLinkPROD`) — that clone has both the git branches
and the `MonitorsV2/*.json` files:

- `GENEVA_REPO_PATH` — the monitor repo clone. This one variable is all you need.
- `GENEVA_GIT_REPO_PATH` — optional override, only if your git clone lives in a
  different folder than the JSON files. Defaults to `GENEVA_REPO_PATH` when unset.

Secrets never reach the browser: auth stays server-side; the page only receives
simulation envelopes.

Examples:

```
friday test ./MonitorsV2/<monitor-guid>.json --time-range 6h
friday test <monitor-guid> --start 2026-07-17T00:00:00Z --end 2026-07-17T06:00:00Z
friday test "Example Monitor" --format md --no-open
```

`<monitor>` resolves in order: an existing **path**, then a **guid** under
`${GENEVA_REPO_PATH}/MonitorsV2/<guid>.json`, then a **name** matched against the
`name` field of the JSONs in that folder.

### Options

| Flag | Meaning |
|------|---------|
| `--time-range 1h\|6h\|12h\|24h` | window ending now (default `6h`) |
| `--start <iso> --end <iso>` | absolute UTC window (excludes `--time-range`) |
| `--tenant <name>` | override the monitor's own tenant |
| `--report <path>` | report output path |
| `--no-open` | do not auto-open the HTML report |
| `--fail-on-fire` | exit `1` when the monitor would fire |
| `--format html\|md\|json` | report format (default `html`) |

HTML is written and auto-opened by default; a JSON envelope is always written
alongside it.

### Exit codes

| Code | Meaning |
|------|---------|
| 0 | ran cleanly; not a gating firing |
| 1 | `would_fire` and `--fail-on-fire` set |
| 2 | execution failed — no trustworthy verdict (auth/network/no data) |
| 3 | indeterminate — partial data |
| 64 | usage error |

## Auth

Priority **bearer → cookie**:

- **Bearer (headless, preferred):** `az account get-access-token` for
  `https://microsoftmetrics.com/user_impersonation`. Just `az login` first.
- **Cookie (fallback):** `.geneva-cookies.json` in the working directory.
- CI overrides: `MDM_BEARER_TOKEN`, `MDM_HOME_STAMP`.

Run `friday doctor` to check all prerequisites before a real run.

## How it works

1. Load the monitor's V2 JSON (path / guid / name).
2. Resolve the account **home stamp** for the monitor's tenant.
3. `POST …/preview/combination` → the resources to evaluate.
4. `POST …/preview/` in batches → Geneva's per-resource evaluation.
5. Map the result into `SimulationEnvelopeV1` (fail-closed) and render.

A firing is any resource whose `alertConditionResult.violated` is true; each
firing carries a decision-trace evidence id, the condition, the timestamp, and
Geneva's own summary.

## Develop

```
npm install
npm run validate     # tsc --noEmit + vitest + eslint
npm run build        # esbuild bundle → dist/cli.js
node bin/friday.mjs doctor
```

Tests run offline against recorded preview fixtures under `test/fixtures/`. A
live smoke run needs `az login`.
