---
name: verify
description: Full verification pipeline for JOJO — build, typecheck, unit tests, and tmux smoke test. Use before declaring a change complete or before committing/releasing.
---

Run the full JOJO verification pipeline from the repo root, in order, stopping on first failure:

1. `make all` — build `dist/jojo.js`, the SEA binary, standalone mjs, and release tarball.
2. `make check` — TypeScript typecheck (`tsc --noEmit`) + all unit tests (`node --import tsx --test tests/*.test.ts`).
3. `make smoke` — end-to-end tmux test against the native binary (needs tmux; if the binary is unavailable, `JOJO_SMOKE_JS=1 npm run smoke` runs against `dist/jojo.js` instead).

On failure:
- Typecheck/test: report the exact error lines and the offending file:line.
- Smoke: `scripts/smoke.mjs` throws with a `--- last screen ---` capture; include that screen text verbatim in the report, it usually shows where the UI diverged from expectations.

Finish with a one-line summary: `verify=ok` or `verify=FAIL at <step>` plus the failing output. Do not fix code as part of this skill unless asked — report first.
