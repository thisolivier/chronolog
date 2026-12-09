# Playwright E2E Tests

Automated UI tests for Chronolog using Playwright. These tests exercise the full web UI layer
against the running SvelteKit dev server.

## Quick Start

```bash
# Ensure the Docker stack is running (Postgres, etc.)
docker compose up -d

# Ensure the dev server is running
npm run dev

# Run all Playwright tests (chromium + webkit)
npm run test:playwright

# Run only chromium tests (faster)
npm run test:playwright:chromium

# Open the interactive Playwright UI
npm run test:playwright:ui
```

## Prerequisites

- **Docker stack running** — the app needs Postgres and the auth backend
- **Dev server running** at `http://127.0.0.1:5173` (or it will be started automatically)
- **Playwright browsers installed** — run `npx playwright install` after first checkout

> Use `127.0.0.1` not `localhost` — there is an IPv6 Docker routing issue on macOS.

## Architecture

### Test Files

| File | Description |
|---|---|
| `auth.setup.ts` | Registers a test user and saves authenticated storage state |
| `smoke.spec.ts` | Basic app rendering, login page, navigation between sections |
| `pwa.spec.ts` | PWA: the served manifest (fields, icons served) and `/service-worker.js` |
| `crud.spec.ts` | Full note CRUD through the UI (create, read, edit, delete) |
| `offline-behavior.spec.ts` | Service worker and offline navigation behaviour |
| `offline-outbox.spec.ts` | Sprint 045-CL (own `qa-045` user per test, `serviceWorkers: 'allow'` in Chromium): a note edit and a new time entry made offline are counted in the banner, survive a reload with no server (Chromium: offline, page from the service worker; WebKit: API refused, since Playwright's WebKit cannot load any page while emulated offline), replay on reconnect with a "replayed" marker; a note changed meanwhile from a second browser context is held and "Keep mine" resolves it; a note created offline gets its real ID (URL follows) and the editor keeps saving with no conflict; an entry conflict is held and "Keep the server's" drops mine; an entry whose create answer was lost (route fetches then aborts) is made once and keeps the edit made afterwards. Screenshots `sprint-045`. |
| `navigation-journeys.spec.ts` | Sprint 027-CL journeys 1, 2, 7, 8 and 10 of `docs/review/2026-11-03-ux-journeys.md`: URL state, reload, Back and the sidebar/list/editor agreeing on client and contract. Its tests run in order in one worker (`test.describe.configure({ mode: 'default' })` opts the file out of `fullyParallel`), because parallel API note creates under one user can collide on note IDs. |
| `history-buttons.spec.ts` | Sprint 050-UI: Back / Forward through the journey (timesheet → week back ×2 → note → contract → client) with the top bar's ‹ ›, Cmd/Ctrl+[ ] and Alt+arrows on desktop 1280, and "← Back" plus › on a 390 / 320 px phone; typing in a note or the search field adds no step; a reload keeps both directions; search submit is a step. Each test signs up its own user. Screenshots in `docs/review/screenshots/sprint-050/` with `UPDATE_SPRINT_SCREENSHOTS=1`. |
| `home-button.spec.ts` | Sprint 062-DR: "Chronolog" home button then ‹ › on the desktop bar, Settings and the trash (home is a step Back undoes); phone 390 and 320: notes list, editor, timesheet with the running pill, /search, nothing covering the group, home keeps the capture running (`@iphone`). Screenshots to `docs/review/screenshots/sprint-062/` with `UPDATE_SPRINT_SCREENSHOTS=1`. |
| `cli-admin-objects.spec.ts` | Sprint 031-CL: the `chronolog` CLI (child process, token created in the page) builds client → contract → deliverable → work type; clicking Settings → Clients → client → contract shows them, and Back to app shows the contract in the sidebar, with no full page reload. |
| `timer-start-today.spec.ts` | Sprint 041-CL: editing a running timer's start (elapsed clock follows, overlap "Save anyway", future refused, Escape restores, the saved entry measures from the new start; a no-contract timer's start in localStorage then on the server; `qa-041-pw-*` user per timer test), the week header's Today button, and Archive / Activate rows in Settings. Screenshots to `docs/review/screenshots/sprint-041/` (chromium). |
| `timesheet-polish.spec.ts` | Sprint 030-CL: a contract change clears deliverable and work type visibly and saves the same (P-05); focus after saving an entry, cancelling the new-entry row and following a card's wiki-link (A-11, asserted on `document.activeElement`); the timer and week header agree on "today" for a Europe/London browser at 23:30 GMT and 00:30 BST (fake clock, a `qa-030-tz-*` user per test because the timer is per user). |
| `sidebar-archive-collapse.spec.ts` | Sprint 033-CL: single-contract clients are one row and expand back to heading plus children with a second contract; archiving and restoring a client and a contract in Settings moves them in and out of the sidebar's Archived item with no reload; landing on a single-contract note by URL and following a timesheet wiki-link to a note on an archived contract highlight the right row (Archived expands); the Archived toggle's `aria-expanded`, keyboard use, remembered state and the 390 px sidebar. Runs in order in one worker. |
| `task-lists.spec.ts` | Sprint 040-CL: a task list typed in the editor (`[ ] ` in a bullet item, Enter, Tab / Shift-Tab nesting, the toolbar button), two boxes ticked, saved as `- [x]`, still ticked after a reload; the PDF export prints ☐ / ☑ (chromium); unticking saves. A note created by the CLI as markdown opens with checkboxes beside a plain bullet; `chronolog todos` lists its open items and drops one ticked in the browser. Screenshots go to `docs/review/screenshots/sprint-040/`. |
| `task-list-delete.spec.ts` | notes-polish (owner bug), own user per test: a todo nested in a numbered or bulleted list is deleted without touching the list — Backspace in an emptied todo, Cmd/Ctrl + Backspace in the only todo under a bullet (its task list goes too), a triple-clicked todo line deleted with Backspace; the numbers, bullets and saved markdown stay. Waits for the editor's own caret state between native keys. `SCREENSHOT_DIR=<dir>` writes chromium screenshots. Editor-level cases: `src/lib/components/notes/extensions/task-list-delete.test.ts`. |
| `sidebar-client-view.spec.ts` | Sprint 039-CL: pin a note from its row (top of the list, survives a reload, unpin by keyboard); the client view from a client's name (both contracts' notes with contract labels, pinned first, a note opens inside it, reload, Back, Forward, New Note asks for the contract); the chevron collapses a client and the choice survives a reload (single-contract clients have none); Alt+Arrow and drag reorder clients and the order survives a reload. Screenshots go to `docs/review/screenshots/sprint-039/`. |
| `note-trash.spec.ts` | Sprint 037-CL: Delete in the editor moves a note to the trash; the list and the sidebar count drop, the "Moved to trash. Undo" toast restores it (same ID, list and count back); deleted again, a wiki-link to it in another note is muted "deleted" and its inline Restore brings it back and opens it. Screenshots go to `docs/review/screenshots/sprint-037/`. |
| `notes-followups.spec.ts` | Sprint 043-CL: the trash page (sidebar Trash link, `/notes/trash`, days left, reload, Restore then Open); previews and titles show attachment-link filenames and wiki-links as the target's title or label, and a browser save keeps that title; a link to a deleted attachment is styled missing and opens no tab; on a phone the Undo toast works after the editor panel has unmounted; linked time entries stay on one line at 320 px and, in landscape 844×390, the linked panels start collapsed with the editor at least half the height; toolbar Bold disables in a code block and re-enables. Screenshots go to `docs/review/screenshots/sprint-043/`. |
| `search.spec.ts` | Sprint 042-CL: global search from the shell (Cmd/Ctrl+K, Enter to `/search?q=`, one list of hits since 046, arrow keys, a note hit and an entry hit open in the workspace, Back and reload keep the results; the phone header link), and find in page (Cmd/Ctrl+F) in a note (count, Enter/Shift+Enter, Escape clears, note not edited) and on a week (not from the sidebar). Screenshots go to `docs/review/screenshots/sprint-042/`. |
| `search-results-layout.spec.ts` | Sprint 046-CL (rows reworked in 059-DR): `/search` interleaves notes and time entries by shared rank then recency, type icons labelled "Note" / "Time entry", client / contract with the contract mark on every hit, arrow keys walk the list; title first, date at the right on desktop and beneath the excerpt on a phone (320 and 390 px) with no sideways scroll; hits open their note or week. Screenshots go to `docs/review/screenshots/sprint-046/`. |
| `search-and-picker.spec.ts` | Sprint 059-DR: SR-03 examples (client name, contract plus words, note code, picker while timing another contract) give the same notes in the same order on `/search` and in the `[[` picker; the picker's recent notes, keyboard and touch insertion (caret kept, undo), dismissal keeping the text, a delayed older reply never shown; `/search` keeps one large field and no header field in prompt / loading / no matches / failure, with the sidebar, ‹ › and the timer pill; phone search (Back to app and pill only) and the picker above a simulated keyboard (`@iphone`). Own user per test. Screenshots `sprint-059`. |
| `entry-start-order.spec.ts` | Owner request 2026-12-07 (own user): three ranged entries; overriding the middle one with a total keeps its slot and shows one time (`11:00`), also after a reload; a total added in the day's Add entry row shows the time it was made and sorts by it; no timer indicator appears and `GET /api/timer/status` has no timer. Desktop only. |
| `polish-time.spec.ts` | Sprint 064-DR T1 / T2 (own user per test): the day heading bar spans the scroller's inner box (within 1 px) while the date keeps its place over the row inset and today's marker sits at the bar's left edge; every entry's duration and time range end within 1 px of the day total, in the wide card (1280) and the narrow card (520 desktop, and the `@iphone` projects); the narrow card's Delete still asks "Delete?". |
| `timer-contract-picker.spec.ts` | Sprint 064-DR T3 / T4 (own user per test): no running light; no contract yet = no pattern region, "No contract yet", "Select" and no contract field; Select drops the menu from the heading, wholly on screen and unclipped beside the 240 px sidebar; an outside click and Escape close it with nothing changed (focus back on Select); End / Home / ArrowDown / Enter choose, creating the server draft and the tile; "Change" has the current contract checked and moves the same draft; collapsing closes the menu. `@iphone`: the capture screen's header picker, on screen, Escape closes only the menu. Helper `timer-contract-picker.ts` (`chooseTimerContract`) is used by the specs that used to drive `#draft-contract`. |
| `contract-icons.spec.ts` | Contract icons: Settings → contract → Edit Contract shows all 37 motifs in the client colour, the saved one checked; choosing one previews it in the form's mark, Save stores it (API, reload) and the sidebar row draws it; arrow keys move the choice. Contact sheet of every motif with the five new ones flagged (chromium) into `docs/review/screenshots/contract-icons/` with `UPDATE_SPRINT_SCREENSHOTS=1`. `contract-tiles.spec.ts` reads each contract's stored tile from the API. |
| `polish-time-screenshots.spec.ts` | Sprint 064-DR review screenshots (chromium 1280 × 800 and `iphone-15`): timesheet, timer with and without a contract, the contract menu open, the header pill. `SPRINT_064_PHASE=before` names them `*-before.png` (run on the pre-sprint code), otherwise `*-after.png`; `UPDATE_SPRINT_SCREENSHOTS=1` writes them into `docs/review/screenshots/sprint-064-DR/`. |
| `client-colours.spec.ts` | Sprint 044-CL (own user): two active clients sharing a colour show the hint in Settings → Clients; the New client form suggests the first unused colour and the created client has it; the API default is the next unused one; archiving one of the pair removes the hint. Screenshot `sprint-044`. |
| `two-factor-login.spec.ts` | Sprint 044-CL: a fresh user (own context) registers (the client-side move /register → /login → / must not throw "Navigation context not found"), enables TOTP in Settings with a code computed in the test (RFC 6238, HMAC-SHA1 via `node:crypto`; the helper is checked against the RFC test vector), signs out, signs in with the password, a wrong code is refused, a fresh code lands in the app. Screenshots `sprint-044`. |
| `iphone-journeys.spec.ts` | Sprint 047-QA, tagged `@iphone` (desktop projects skip it; own user per test): sign-in and the week (add in the modal, edit, delete with touch-sized × and Yes), timer start/stop/discard, notes (pin, toolbar, wiki-link list and Move menu inside the screen, Find from the title bar, delete and Undo), Settings → Clients stacked with actions in view (Archive / Activate, inline edit), 2FA and token pages, sidebar rows and client view, search from the title bar, the offline banner; landscape (iPhone 15 only): week strip scrolls away, a tall modal scrolls. Every screen: no sideways scroll, no field under 16 px, 44×44 targets. Helpers in `iphone-helpers.ts`. Screenshots `sprint-047`, named after the device project. |
| `work-type-consistency.spec.ts` | Sprint 032-CL: changing the deliverable resets the work type picker to none in the card editor and the add-entry row, and the saved entry matches; an API `work_type_mismatch` message shows in the card's error line. |
| `attach-note-sidebar.spec.ts` | Sprint 049-UI, desktop 1280 and phone 390 (touch) in each browser, own `qa-049` user per test: a card's Attach note (double clicked) makes one note on the entry's contract, the description ends with ` [[NOTE_ID]]`, the note opens with the editor focused and lists the entry under Linked Time Entries, and the card then shows the link under the note's title; with the description editor open the typed text gets the link; the client chevrons sit at the group's right edge (also no sideways scroll at 320 px) and still collapse by keyboard; since 051-UI there is no `+` by the heading. Screenshots `sprint-049`. |
| `notes-headers.spec.ts` | Sprint 054-DR (design r1 stage 3b), desktop 1280 and phone 390 (touch), own `qa-054` user per test: three columns name the contract only in the sidebar (list header one row with Notes + count as screen-reader text since 064-DR, editor shows the mark; both keep screen-reader text) and hiding the sidebar brings client / contract back to the list header; all-notes rows carry contract marks and "Client · Contract", single-contract rows none; linked time names only the other contract; the "Note actions" menu (keyboard focus, Escape) runs Export as Markdown (download), Move (note follows) and Delete (confirm, Undo); Back / Forward to a long note restores its scroll (desktop, phone, and the phone's return from the capture screen with the timer still running); phone toolbar keeps B / I / Text style / lists visible, the rest under "Formatting", Rich opens Rich / Raw. Screenshots `sprint-054`. |
| `notes-polish.spec.ts` | Sprint 064-DR (N1–N3), own `qa-064` user per test (`notes-polish-seed.ts`): desktop 1280 — beside the sidebar the list header is one row (sort, repeat, New note; title and count `sr-only`; the editor header's height), hiding the sidebar restores the title rows with the same sort row below (sort, repeat, New note; notes-polish follow-up, also at tablet 900 with the overlay closed); client and all-notes views keep their titles and the icon-only New note opens its contract menu; the editor header repeat fills to the actions (no ten-tile cap); linked time rows carry a clock glyph and no heading, × asks "Unlink?" (focus on Unlink, Escape / Cancel keep the link and refocus ×, Unlink removes it server-side and focuses the next ×), also inside the short-screen disclosure; `@iphone`: title rows and the sort row, 44 px icon-only New note, no editor repeat, tap to confirm unlinking. |
| `notes-polish-screenshots.spec.ts` | Sprint 064-DR owner screenshots (chromium 1280 × 800 and `iphone-15`): `n1-` / `n2-` / `n3-` images with `-before` / `-after` suffixes (`SPRINT_064_PHASE=before` for a run on the pre-sprint code). Written to `docs/review/screenshots/sprint-064-DR/` with `UPDATE_SPRINT_SCREENSHOTS=1`. |
| `copy-images.spec.ts` | Copy fix (2026-12), own user per test; runs in order because Playwright's WebKit on macOS shares the system pasteboard. A selected note image copied with Cmd/Ctrl+C pastes into another note as the same attachment (no upload), and in Chromium the clipboard holds `image/png` and `text/html`. Text copied with an image pastes both. A simulated native "Copy Image" (the PNG file plus `<img src="blob:…">`) pastes one image, saves no `blob:` URL, uploads nothing, and the image still shows after a reload. |
| `desktop-export.spec.ts` | Export fix (2026-12), own user per test. With a fake `window.__TAURI__` (the desktop shell), Export as PDF sends `open_print_page` a standalone page with the image inlined, prints nothing in the page, and the page opened from a file in a context with no session shows the note and the image. In a plain browser, Export as PDF still prints from the hidden frame and Export as Markdown downloads `<title>.md`. |
| `sidebar-notes-header.spec.ts` | Sprint 051-UI, desktop 1280 and phone 390 (touch, then 320) in each browser, own `qa-051` user per test: the "Notes" heading (no `+`) opens `/notes/all` with every note (archived contract's too) newest first, pins not floated, rows naming client · contract; a note opened from it, reload, Back / Forward labelled "All notes"; the Archived chevron toggles and lines up with the client chevrons; Settings is a row in the scrolling list under Trash (only the timer below the list) and Settings → Clients still adds clients and contracts; the save pill reads Saved / Saving and the header line, pill and note code do not move while typing; Move / Export have no chevrons; clicking the note code copies it (clipboard checked in chromium) with a "Copied" bubble and live announcement. Screenshots `sprint-051`. |

### Project Configuration

The `playwright.config.ts` defines these projects:

1. **auth-setup** — Runs first. Registers a test user via the UI and saves cookies to
   `e2e-playwright/.auth/user.json`.
2. **chromium** — Runs all spec files with authenticated state, using Chromium.
3. **webkit** — Same tests, using WebKit. Catches WebKit-specific CSS/JS issues.
4. **iphone-se**, **iphone-15**, **iphone-15-pro-max** (sprint 047-QA) — WebKit with Playwright's
   `iPhone SE (3rd gen)`, `iPhone 15` and `iPhone 15 Pro Max` descriptors (viewport, touch, mobile
   user agent). They run only tests tagged `@iphone` by default; `PLAYWRIGHT_IPHONE_ALL=1` runs the
   whole suite on them (`PLAYWRIGHT_IPHONE_ALL=1 npx playwright test --project=iphone-15`).
   An `@iphone` test skips itself on desktop projects (`test.skip(({ isMobile }) => !isMobile)`).

Every browser project depends on `auth-setup`, so authentication runs once and is
shared across all browser projects.

### Screenshots for sprint reviews

Specs that take review screenshots get their folder from `sprintScreenshotDirectory('sprint-0NN')`
(`sprint-screenshots.ts`). By default it is `test-results/sprint-screenshots/sprint-0NN/`, so a full
run no longer rewrites every sprint's committed images. To refresh a sprint's images in
`docs/review/screenshots/sprint-0NN/`, run its spec with `UPDATE_SPRINT_SCREENSHOTS=1`:

```bash
UPDATE_SPRINT_SCREENSHOTS=1 npx playwright test e2e-playwright/two-factor-login.spec.ts --project=chromium
```

### Tests that need their own user

Every spec shares one user, and chromium and webkit run at the same time. A test that changes
state the whole user sees (the client order, cards on a given day) can be upset by the same test in
the other browser. Such a test calls `signInAsFreshUser(page, baseURL, label)` (`fresh-user.ts`)
first; it signs the context up as a new user (`$E2E_USER_PREFIX-<label>-…`). Used by the two
client-reorder tests, journey J2 and the client colour test (044-CL), which were flaky in WebKit for this reason and
because they reloaded while a save was still in flight; they now wait for the server state.

### Auth Pattern

The auth setup registers a fresh user with a timestamped email each run, so tests
don't depend on pre-existing database state. The `ensureAppUser` server hook
auto-creates the "Internal" client and "General" contract for new users.

The authenticated storage state (cookies) is saved to `e2e-playwright/.auth/user.json`
and loaded by all test projects automatically.

## Browser Mode vs Tauri Mode

Currently, tests run in **browser mode** — headless Chromium/WebKit against the SvelteKit
dev server. This tests the web UI layer but not the native Tauri shell.

### Future: Tauri Mode

When `tauri-plugin-playwright` is integrated, tests can run against the real WKWebView:

1. Add `tauri-plugin-playwright` to `src-tauri/Cargo.toml` behind `e2e-testing` feature flag
2. Register plugin in `src-tauri/lib.rs` with `#[cfg(feature = "e2e-testing")]`
3. Install `@srsholmes/tauri-playwright` (available on npm as v0.2.2)
4. Add a `tauri` project to `playwright.config.ts`
5. Run: `cargo tauri dev --features e2e-testing` + `npx playwright test --project=tauri`

The socket bridge used by the plugin does NOT require macOS accessibility permissions.
Screen recording permission is only needed for screenshots/video capture.

### WebKit Caveat

Playwright's WebKit build is **not** the same as macOS WKWebView. Tests passing in
Playwright WebKit do not guarantee identical behavior in the real Tauri app. However,
they do catch basic WebKit CSS and JavaScript incompatibilities.

## Debugging

```bash
# Run with visible browser (headed mode)
npx playwright test --headed

# Run a specific test file
npx playwright test smoke.spec.ts

# Run with debug inspector
npx playwright test --debug

# View the HTML test report
npx playwright show-report

# View traces from failed retries
# (traces are saved on first retry — see playwright.config.ts)
```

## Relationship to Other Test Suites

| Suite | Command | What it Tests |
|---|---|---|
| Unit tests | `npm run test` | Vitest unit tests in `src/` |
| API E2E | `npm run test:e2e` | CLI-driven API endpoint tests in `src/e2e/` |
| **Playwright E2E** | `npm run test:playwright` | **UI tests in `e2e-playwright/`** |

All three suites are independent and can run in parallel. None shares test state.
