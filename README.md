# omp-usage-quota

OMP extension: a compact subscription-quota strip under the composer, plus a `/quota` detail panel with reset countdowns. Data comes from OMP's own usage cache — the extension makes no network calls of its own.

```
GO 5h 13%  7d 58%  mo 83%  | CX n/a  -
```

Each window is a 5-cell bar filled by usage, with the percentage inside. Providers are separated by ` | `; a provider with stored credentials but no report (e.g. HTTP 403) shows as `n/a` instead of disappearing. Narrow windows collapse to `+N`.

## Install

```bash
cp index.ts render.mjs "$HOME/.omp/agent/extensions/usage-stats-quota-bars/"
```

Restart OMP. Named profiles install under `$HOME/.omp/profiles/<name>/agent/extensions/`.

## Usage

- `/quota` — opens the detail panel (every window with percent and time to reset).
- `d` — toggles reset times in the strip; `Esc` or `q` closes the panel.
- The strip refreshes from cache every 30 s; upstream polls follow OMP's `usage.refreshInterval`.

## Development

```bash
node --test render.test.mjs
```

No build step and no dependencies. OMP runs `index.ts` with Bun; tests run `render.mjs` under plain Node. Keep `render.mjs` dependency-free and synced with the installed copy (`index.ts` + `render.mjs`).

## License

MIT — see `LICENSE`.
