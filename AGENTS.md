# AGENTS.md

This file provides guidance to the AI agent when working with code in this repository.

JOJO is a standalone terminal org-mode editor: TypeScript + React 19 + Ink, rendered with truecolor half-block pixel art. README and in-code comments/docs are in Chinese — follow that convention.

## Build & Test

- Prefer `make` targets: `make check` (typecheck + all tests), `make build`, `make binary`, `make all`, `make smoke`. Build targets auto-install deps; no need to run `npm install` first.
- Tests: `node --import tsx --test tests/*.test.ts` (node:test, no test framework). Unit tests drive `JojoStore` directly with synthetic `InkKey` objects — see `tests/store.test.ts` for the pattern.
- `make smoke` runs an end-to-end tmux test against `dist/jojo` (set `JOJO_SMOKE_JS=1` to use `dist/jojo.js` instead); requires tmux.
- npm's install-scripts policy may block esbuild's postinstall — fix with `npm rebuild esbuild`.

## Code conventions

- ESM only (`"type": "module"`). Relative imports MUST carry explicit `.ts`/`.tsx` extensions (`allowImportingTsExtensions` is on; tsc never emits — esbuild bundles).
- `dist/jojo.js` is built with esbuild `packages: "external"`, so runtime deps must stay in node_modules; `dist/jojo-standalone.mjs` inlines everything. SEA native binary (`make binary`) needs Node ≥ 25.5; plain build needs Node ≥ 20.
- Architecture: all editor state/logic lives in `src/store.ts` (`JojoStore`); `src/ui/*` is pure rendering (Ink) that reads the store; key routing in `src/input/keys.ts`, mouse in `src/ui/mouse.ts`. Keep new features split the same way (parse/format helpers go in `src/org.ts`, `src/table.ts`, etc.).
- `strict: true` but `noUncheckedIndexedAccess: false`.
- Biome (config at `biome.json`): `npm run lint` (check) / `npm run format` (write). Style: 2-space indent, single quotes, semicolons, lineWidth 120. `noNonNullAssertion` is intentionally off — `!` is common in store code.

## Workflow

- Commit messages: Chinese prose style — "更新 Makefile 和 README.md，优化安装流程说明" (no Conventional `feat:` prefix).
- The version string lives in BOTH `package.json` and `src/index.tsx` (`const VERSION`) — bump them together.

## Runtime quirks

- State file: `$XDG_CONFIG_HOME/jojo/state.json` (default `~/.config/jojo`); default org dir `~/org`, overridable via `JOJO_DIR`. Tests use temp dirs, never the real ones.
- Requires truecolor + mouse-reporting terminal; degrades to 256/16 colors when absent.

## Gotchas

- `scripts/build-binary.mjs` aliases `react-devtools-core` to `scripts/devtools-stub.mjs` during the bundle — keep that alias when touching build scripts.
- Mouse hit-testing: `HitRegion.x/y` in `src/ui/spans.ts` are 0-based cell coordinates, while SGR mouse reports are 1-based — the conversion happens in `src/ui/mouse.ts`.
- Tests need no fixture files — org content is written inline in each test.
