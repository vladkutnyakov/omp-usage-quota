# Repository Guidelines

## Project Overview

OMP (oh-my-pi) extension that shows subscription quota usage without relying on the narrow status line: one compact row of 5-cell percentage bars under the editor, plus a `/quota` detail panel with reset countdowns. Quota data comes from OMP's own usage cache; the extension does no network calls of its own.

Three files, no package, no build step:

- `index.ts` — extension factory and host integration
- `render.mjs` — pure renderer (no imports, no I/O)
- `render.test.mjs` — `node:test` suite over the renderer

## Architecture & Data Flow

```
OMP host (Bun)
  └─ loads <agentDir>/extensions/usage-stats-quota-bars/index.ts
       ├─ session_start / session_switch → start(ctx)
       │    gate: mode === "tui" && hasUI && agent.kind === "main"
       │    ctx.ui.setWidget(KEY, factory, { placement: "belowEditor" })
       │    run(ctx, signal) → authStorage.usage.reports({ baseUrlResolver, signal })
       │    missingProviders(ctx, reports) → credentials.list() minus reported, filtered by usage.providerFor()
       │    ctx.setInterval(run, 30_000) + AbortController + in-flight guard
       ├─ /quota → ctx.ui.custom(panel) | headless fallback toggles detail
       └─ session_shutdown → stop(): clearTimer, abort, setWidget(undefined), reset state
```

- `index.ts` owns all state and lifecycle. `render.mjs` only turns `UsageReport[]` into strings.
- Status model: `loading | no data | unavailable | stale | undefined`; stale keeps the last row prefixed `~ `.
- A stored provider with a quota endpoint but no report (e.g. `usageAuthRejected: 403`) must stay visible as an `n/a` group, not vanish.
- One row max. Windows are dropped round-robin (first window of every group, then second, …) and replaced by ` +N`; groups are joined by ` | `.

## Key Directories

Flat layout at the project root:

| Path | Purpose |
| --- | --- |
| `index.ts` | Extension entry: lifecycle, polling, widget, `/quota` panel, keys |
| `render.mjs` | `reportGroups`, `renderQuotaRows`, `renderQuotaPanel`, `formatReset` |
| `render.test.mjs` | Tests for `render.mjs` only |

Installed copy (outside the repo): `$HOME/.omp/agent/extensions/usage-stats-quota-bars/` (named profiles: `$HOME/.omp/profiles/<name>/agent/extensions/…`) with `index.ts` + `render.mjs`; the test file is not installed.

## Development Commands

```powershell
# run from the project root
node --test render.test.mjs        # full suite
```

Install / sync after any edit (both runtime files, always together):

```bash
cp index.ts render.mjs "$HOME/.omp/agent/extensions/usage-stats-quota-bars/"
cmp index.ts "$HOME/.omp/agent/extensions/usage-stats-quota-bars/index.ts"
cmp render.mjs "$HOME/.omp/agent/extensions/usage-stats-quota-bars/render.mjs"
```

PowerShell equivalent: `Copy-Item index.ts,render.mjs "$HOME/.omp/agent/extensions/usage-stats-quota-bars/"; (Get-FileHash index.ts).Hash -eq (Get-FileHash "$HOME/.omp/agent/extensions/usage-stats-quota-bars/index.ts").Hash`.

Restart OMP (or let extension reload) to pick up the installed copy. There is no build, lint, typecheck, or package manager config.

## Code Conventions & Common Patterns

- Tabs, double quotes, semicolons in both `.ts` and `.mjs`.
- Host access is typed through small structural interfaces (`QuotaContext`, `QuotaUi`, `QuotaPanel`); import only types from `@oh-my-pi/pi-coding-agent`. No `any`, no deep host paths.
- `index.ts` must stay loadable if optional host methods are missing (`ui.custom?`, `usage.providerFor?`, `credentials.list?` → feature degrades, never throws).
- Runtime checks for external shapes: `providerOf()` narrows with `"provider" in obj` + `typeof`; never inline-cast.
- Use `ctx.setInterval` / `ctx.clearTimer`, never raw timers — raw timer throws escape handler isolation and can kill the session.
- Renderer invariants:
  - Bar is exactly 5 cells: percent centered, first `round(clamp(used)*5)` cells filled `#245ca6`, rest `#424751`, white text, SGR reset after every cell.
  - Unknown usage renders `-` with an empty bar; values >100% keep their text (e.g. `125%`) but fill fully.
  - Group label is bold (`\x1b[1m…\x1b[22m`), provider label map covers every OMP quota provider (`CX`, `CL`, `GO`, `ZN`, `KM`, `GH`, `CU`, `ZA`, `KI`, `AL`, …); unknown ids fall back to a sanitized ASCII id ≤6 chars.
  - External labels: printable ASCII only, window labels trimmed to 8 chars with `~`.
  - Width is measured on SGR-stripped text; never slice raw SGR strings.
  - Pass `now` explicitly in tests; never read `Date.now()` inside test-facing helpers when a clock argument exists.
- Panel keys: `d` toggles strip details, `Esc`/`q`/`Q`/`Ctrl-C` (`\x1b`, `\x03`) close. Hint line stays `d  strip details: on|off   Esc/q  close`.
- Do not print account ids or emails; only provider labels, percentages, reset times.

## Important Files

- `index.ts` — `KEY = "usage-stats-quota-bars"`, `REFRESH_MS = 30_000`, `missingProviders`, `run`, `start`/`stop`, `registerCommand("quota")`, event wiring.
- `render.mjs` — `reportGroups(reports, unavailable)`, `formatReset`, `renderQuotaRows(groups, width, status, detail, now)`, `renderQuotaPanel(...)`; constants `BAR`, `PROVIDER_LABELS`, SGR colors.
- `render.test.mjs` — exact-string fixtures pin widths 47/42/34/26/13/12/1, SGR cells, grouping, `n/a`, detail mode, placeholders.

## Runtime/Tooling Preferences

- Plugin runtime: OMP host, Bun transpiles `.ts` at import; no Node APIs in `index.ts`.
- Tests: plain Node ESM (`node:test`, `node:assert/strict`), Node 20+ recommended; no dependencies, no install.
- No `package.json`: adding one changes OMP discovery (it would look for `omp.extensions`) — only do it with a manifest entry, or keep the flat convention.
- Discovery: a directory under `extensions/` with `index.ts`; `render.mjs` is not an entry, it is imported relatively from `index.ts`.
- Do not change the widget `KEY` casually: it is the widget slot id and matches the installed directory name.

## Testing & QA

- `node --test render.test.mjs` — 10 tests, all over pure renderer output; they pin exact row strings, widths, SGR bytes, `+N` dropping, `n/a` groups, stale prefix, account numbering, panel hint.
- No coverage config; the bar/label edits intentionally break exact-string tests — update fixtures when the contract changes.
- `index.ts` is not unit-tested. Manual QA via OMP: run the TUI, check the strip under the composer, `/quota` opens the panel, `d` toggles resets, `Esc`/`q` close, and `/new` leaves a single widget.
- Keep `render.mjs` dependency-free so the suite runs without OMP installed.
