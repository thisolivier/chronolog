# Sprint 067-SK — SvelteKit 3 migration

**Branch:** `sveltekit-3` from `main` at `24fade8` (v1.8.1), worktree `.claude/worktrees/sveltekit-3`.
**Status:** ready for review (not merged, not deployed, version not bumped).

## Goal

Clear the npm advisories left by the 2026-12-08 audit (`docs/decisions.md`), all fixed only in
SvelteKit 3: GHSA-pfhg-q3qv-9q6r (open redirect via enhanced forms, high), GHSA-27mw-82g8-phjj
(prerender cache-control XSS), GHSA-3r8g-jcqq-3p5j, GHSA-6cf5-gc4q-fm3x (remote functions, unused
here), plus the adapters and `@vite-pwa/sveltekit` that depend on Kit 2. Target: `npm audit` 0.

No schema migration, no API change, no visible change. Tauri desktop and iOS shells load the
deployed site (`frontendDist: placeholder`), so they do not build from this repo's web output.

## Target versions (npm, 2026-12-09)

| Package | Before | After |
|---|---|---|
| `@sveltejs/kit` | 2.50 | 3.5 (peers: vite ^8.0.12, svelte ^5.57.1, typescript ^6 \|\| ^7.1, vite-plugin-svelte ^7; Node ≥ 22.17) |
| `vite` | 7.3 | 8.4 (Rolldown) |
| `@sveltejs/vite-plugin-svelte` | 6.2 | 7.3 |
| `@sveltejs/adapter-node` | 5.5 | 6.0 |
| `@sveltejs/adapter-auto`, `adapter-static` | 7.0, 3.0 | removed (unused; neither is imported anywhere) |
| `@vite-pwa/sveltekit` | 1.1 | removed (see below) |
| `typescript` | 5.9 | 6.0 (svelte-check and typescript-eslint do not accept 7 yet) |
| `svelte` | 5.49 | 5.60 |
| `vitest` | 4.1 | 4.1 (already accepts Vite 8) |
| `@tailwindcss/vite`, `tailwindcss` | 4.1 | 4.3 (Vite 8 peer) |
| `svelte-check`, `eslint-plugin-svelte` | 4.3, 3.14 | 4.7, 3.24 |

## Breaking changes that apply here (from the official guide, `migrating-to-sveltekit-3.md`)

1. **`svelte.config.js` is no longer read**: options move into `sveltekit({...})` in `vite.config.ts`
   (`adapter`, `serviceWorker.register: false`, `preprocess`).
2. **`$lib` → `#lib`** subpath import (`package.json` `imports`), with file extensions on imports:
   ~800 import lines (`sv migrate sveltekit-3`, task `lib-alias`).
3. **`tsconfig.json`** extends `$app/tsconfig` with explicit `include`/`exclude`; the service worker
   is its own TS project (`src/service-worker/tsconfig.json` extending `$app/tsconfig/service-worker`).
4. **`$service-worker` removed**: `src/service-worker.ts` moves to `src/service-worker/index.ts` and
   takes `version` from `$app/env`, `immutable`/`assets` from `$app/manifest` (relative paths, made
   absolute with `resolve` from `$app/paths`). Kit now builds and registers it as a **module** worker,
   so our own registration (`service-worker-updates.ts`) must use `type: 'module'` in production too.
5. **`$app/environment` → `$app/env`** (`hooks.server.ts`, `lib/server/env.ts`, root layout).
   **`$env/dynamic/private` deprecated** (still works until Kit 4) in favour of `$app/env/private` plus
   a declared `src/env.ts`; migrated if the `environment` task does it cleanly.
6. **Param matchers**: `src/params/uuid.ts`, `week.ts` become one `src/params.ts` with `defineParams`.
7. **Moved types**: `Handle` → `@sveltejs/kit/hooks`, `ParamMatcher` → `@sveltejs/kit/params`.
8. **`goto` options**: `replaceState` → `replace`; `keepFocus`/`noScroll` → `reset: false`;
   `invalidateAll` → `refreshAll` (root layout's navigate adapter, search field, register page,
   client admin page).
9. **`json()`/`text()` deprecated** (still work) — ~100 call sites; left as is unless the migration
   rewrites them (deprecation only).
10. **Error handling**: `handleError` now receives expected errors too; `App.Error` gains `status`;
    `error(status, string)` only. We have no `handleError` hook; check `error()` call shapes.
11. **Enhanced form actions return the `fail()` status** instead of 200: check `use:enhance` callbacks
    that read `result.status` and the settings / admin tests.
12. **204 responses carry no body**: check routes that return 204 and clients that read them.
13. **Cookies**: `cookie` v2 (drops our `overrides.@sveltejs/kit.cookie`); path defaults to `/`.
14. **`version.pollInterval` defaults to one hour**: `updated.current` now flips by itself; unused here.
15. **adapter-node 6**: Rolldown bundle; static assets served from the build-time list (nothing writes
    into `build/client` at runtime: attachments live in the database / upload volume).
16. **Links to the current page refresh** (`refreshAll`) instead of doing nothing.

## `@vite-pwa/sveltekit` decision

Since sprint 045-CL the plugin only emits `manifest.webmanifest` (`injectManifest.injectionPoint:
undefined`, `injectRegister: false`); SvelteKit builds and registers the worker. v2 is a rewrite
(`withPwa` wrapping `sveltekit()`, unplugin-pwa, workbox 8) for features we do not use. Replace it
with a static `static/manifest.webmanifest` (same content): one dependency and the whole workbox tree
gone, nothing generated at build time.

## Kept

- `hooks.server.ts` `//`-path 404: kept as defence in depth (cheap, no route uses `//`).

## What changed (beyond the plan)

- `sv migrate sveltekit-3` did items 1, 2, 3 (root), 5, 6, 7 and rewrote `$lib` in the module
  readmes. Its `environment` task left `$lib/server/env.ts` broken (it removed the import it still
  used); that file was migrated by hand with every variable declared in `src/env.ts`. Its
  rewrites of historical sprint / review docs were reverted.
- `preloadCode` now takes route IDs: the root layout preloads `/(workspace)`,
  `/(workspace)/time/[[week=week]]`, `/(workspace)/notes/[contractId=uuid]` and `.../[note]`.
- `npm run check` also type-checks the service worker project (`tsc -p src/service-worker`).
- `e2e-playwright/pwa.spec.ts` tests the served manifest, its icons and `/service-worker.js`
  (it used to grep `vite.config.ts` for the plugin's manifest).
- `docker-compose.yml` no longer mounts `svelte.config.js`.
- Lockfile rebuilt from the previous one with only the upgraded packages re-resolved (a full
  regeneration also moved prosemirror-markdown / prosemirror-schema-list and broke 16 editor tests).

## Results (2026-12-09)

| Check | Result |
|---|---|
| `npm audit` | 5 (1 high, 4 low) → **0** |
| `npm run check` | 0 errors, 0 warnings (2108 files) + service worker project clean |
| `npm run lint` | clean |
| `npm test` | 158 files, 1551 tests passed (same as before) |
| `npm run build` | OK on Node 22.23.5; service worker precaches all 57 immutable files + 6 static files (manifest included); `manifest.webmanifest` emitted |
| `docker build -f Dockerfile .` | OK (not deployed) |
| API e2e (dev, 5197) | 26 files, 162 tests passed |
| Playwright chromium (dev) | 189 passed, 1 flaky (search.spec, known), 28 skipped, 3 failed: 2 were the old `pwa.spec.ts` (rewritten: 3/3 pass), 1 `navigation-journeys` J2 (Back restores the timesheet scroll) **fails identically on `main`** (Kit 2), so pre-existing |
| Playwright webkit, notes / timer / total time | against the production build: 51 passed, 0 failed. Against the Vite 8 dev server, 2 `notes-followups` tests fail: WebKit's module imports from the dev server fail on first load and the page reloads, interrupting the test's next `page.goto`; not reproducible against `node build` |
| Production smoke (`node build`, Node 22, device gate on) | 10/10: gate 303 → `/unlock` and API 401; manifest, worker, icons exempt; `//` path 404; wrong / right key at `/unlock`; register; service worker activated (module) with 63 precached entries; `use:enhance` create 200 and duplicate → 400 `fail()` with the error banner, no reload; enable TOTP, sign out, password + code → app; no page errors |
| Tauri shells | not rebuilt: both load the deployed site (`frontendDist: placeholder`) and `@tauri-apps/cli` is unchanged |
