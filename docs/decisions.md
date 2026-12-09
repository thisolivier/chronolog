# Decisions log

Short, dated records of decisions the owner has taken. Newest first. Sprint specs and reviews hold
the detail; this file is the index a new session reads first.

## 2026-12-07 — Entry times: a total keeps its start; days order by start

- **A total typed over a range keeps the start** and clears only the end (the range would no
  longer add up). Totals and every sum still use the stored `duration_minutes`.
- **A new total-only entry stores when it was made** as its start: the browser's local clock, or
  for the CLI and import the server's clock read in the caller's `X-Timezone`. Owner: "time when the
  entry was made" is what a total's single time means, backdated entries included.
- **Day order** is start time, falling back to the local clock time of `created_at` for older rows
  with no start; one rule in `src/lib/utils/entry-order.ts`. A card shows the range, or one time.
- **Running is `is_draft`, never "no end time".** A saved entry with a start and no end is not a
  timer anywhere; editing a timer draft's times through the entry routes is refused
  (`entry_is_timer`). No schema migration.

## 2026-11-03 — Production and security posture

- **Hosting:** app + Postgres containerised on the Mac mini (OrbStack). Hetzner/Coolify is dropped.
- **Exposure:** Cloudflare Tunnel on the existing `cloudflared` LaunchDaemon, hostname
  `chronolog.throb.online` → `http://localhost:3123` (confirmed by the owner 2026-11-03). Not Tailscale-only: the owner's VPN and Tailscale conflict
  unpredictably and access to the app wins. Cloudflare Access is **not** used, because a standalone
  Tauri build cannot carry Access credentials cleanly.
- **Gate instead of Access:** a self-managed device access key, following the music gateway's
  `X-API-Key` pattern. Only a hash lives on the box; browsers enter the key once on an unlock page and
  keep it as a long-lived HttpOnly cookie; the CLI and Tauri app send it as a header. Checked in the
  server hooks before login/register. Lockout and logging on failures; Cloudflare rate-limit rules on
  the unlock and login paths.
- **Encryption at rest:** application-level AES-256-GCM on note content and titles, time-entry
  descriptions, contract names and descriptions, client names, attachment bytes. Search and
  autocomplete over encrypted fields run in memory (single user, small data). **Key lives on the box**
  in the env file (owner's call: not concerned about physical theft; FileVault is off because the
  machine auto-logs-in to survive power cuts). Protects against leaked dumps, stolen backups and
  copied volumes, not against a shell on the box.
- **Binding:** app listens on `127.0.0.1:3123` only; production Postgres publishes no port; dev
  Postgres binds to `127.0.0.1`. Port 3123 is the first entry in `docs/ports.md`.
- **Registration:** closed by default (`ALLOW_REGISTRATION=true` to open for first-account setup).
- **Offline:** PowerSync removed (sprint 021). Long-lived read cache + write outbox with
  last-write-wins per field, a visible "replayed" marker, and a held queue with a prompt when the
  server copy changed meanwhile (built in sprint 045-CL: read cache in IndexedDB, outbox in
  localStorage, SvelteKit service worker for the app shell; no new dependency).
- **Laptop Claude access:** plain REST with a long-lived API token, a small CLI and a project skill.
  MCP deferred until a shell-less client (Claude Desktop, phone) needs it.
- **Backups:** daily `pg_dump -Fc` via launchd to `~/Backups/chronolog`, mirrored to the Rabbit4TB
  volume when mounted; restore tested before go-live.
- **Deferred, needs the owner at the keyboard:** SSH key-only, Screen Sharing restricted to the
  Tailscale interface. Lockout risk means these are done together, not unattended.

## 2026-11-03 — Process

- The Director / Team PM sprint framework is retired. Fable orchestrates directly; Opus agents do
  implementation and review, Haiku agents do mechanical work. Sprint specs remain as plain docs.
- Stabilise, do not rebuild (three reviews in `docs/review/`).


## 2026-11-04 — Cloudflare hostname live; no WAF rate-limit rule

`chronolog.throb.online` → `http://localhost:3123` is published through the dashboard-managed tunnel and
verified with curl from the laptop. The Cloudflare plan has no WAF rate limiting, so the documented rule
is not applied; the app's own limiters (Better Auth auth-path limit, device-gate lockout, token failure
limiter) are the protection. Secrets have been moved to the owner's password manager and the secrets
file removed from the box.

## 2026-11-04 — Go-live complete

First account registered with TOTP 2FA, then `ALLOW_REGISTRATION=false` set in `.env.prod` and the stack
redeployed at `9a6e5d8` (sprints 029 and 030 included). Pre-change backup taken. Registration is closed;
reopen only for one account at a time by flipping the flag and redeploying.

## 2026-11-04 — Archived contracts stay writable; bare integers are minutes

Archived clients and contracts are not read-only: notes and entries can still be created and edited on
them (033 follow-up closed). A bare integer duration stays minutes (`8` is 8 minutes; 025 follow-up
closed).

## 2026-11-04 — No timer pause; iOS build

The timer will not get pause back (025 follow-up closed). An iOS build is next: a Tauri 2 iOS shell
loading production like the macOS menu-bar app, shipped to TestFlight with the release lane from
`~/sites/timeConvertor` (xcodegen, `ExportOptions.plist`, altool upload, shared signing in
`~/sites/navidromClient/spike/.signing`). iOS bundle id `dev.thisolivier.chronolog` via
`tauri.ios.conf.json`; the desktop app keeps `com.chronolog.app` so its stored data and device key stay put.
Preceded by a UI pass at iPhone sizes.

## 2026-11-04 — PWA alongside the iOS shell

The web app is now a proper installable PWA: `static/manifest.webmanifest` (standalone, Chronolog
blue `#2563eb`), Apple home-screen tags and icons cut from the iOS app icon (the old `pwa-*.png` were
placeholders). The owner runs it side by side with the Tauri iOS shell as an experiment; whichever
wins decides whether the TestFlight lane is kept.

## 2026-11-07 — Design overhaul r1: four decisions before stage 2

The engineering spec pack (`docs/design/r1/`, revision 1 of 7 Nov 2026) left thirteen open items. The
owner settled the four that blocked the token and identity work:

- **Contract identity marks (O02 / DS-07): keep it minimal for now.** Ship the earth-tone reskin with
  solid colour marks (client colour plus contract initials) rather than procedural or hand-drawn
  pattern tiles. The DS-04 pattern placements (timer header repeat, selected-contract repeat, notes
  list and editor header repeats) are deferred to a later sprint; the layout must leave room for them.
- **Typography (O01): system sans stack.** `-apple-system`/SF Pro on Mac and iOS, Segoe/Roboto
  elsewhere. No bundled font. Hierarchy comes from weight, size and colour.
- **Branch strategy: integration branch `design-r1`, merged to main at coherent checkpoints.** Each
  stage runs in its own worktree and merges into `design-r1`; `design-r1` merges to main (and
  deploys) only when the result looks consistent: first tokens + shell + sidebar + notes headers,
  then capture/split, then review, then search. Production never shows a half-styled mix.
- **Week numbering (O05 / TR-07): Week 1 is the Monday-start week that contains 1 January.** 29 Dec
  2025 to 4 Jan 2026 is 2026 Week 1. Replaces ISO numbering in the label; the storage and URL keys
  are decided in the time-review stage.

## 2026-11-07 — Week keys: the Monday is the identity, `YYYY-Www` keys use the new numbering (057-DR)

The owner's rule (Week 1 contains 1 January) needed a storage and URL key. Chosen, with no schema
migration: a week is identified by its **Monday date** everywhere (`weekly_statuses.week_start`, which
every row already stored); statuses are looked up by it. `/time/YYYY-Www`, `GET /api/me` (`week`, with
`isoWeek` kept as an alias of the same value) and the CLI keep the `YYYY-Www` form, numbered by the new
rule. Why: the two numberings agree for every week of 2024–2026, so existing bookmarks and stored rows
mean the same week; the first difference is 28 Dec 2026 (ISO 2026-W53, now 2027 Week 1). The only ISO
key that no longer exists, a week 53 in a 52-week year, still opens the same Monday's week.
`year`/`week_number` stay as stored labels; a status write renumbers any ISO-numbered row first so the
unique key cannot collide. Rejected: `/time/<monday-date>` URLs (every bookmark and the CLI's `2026-W45`
arguments would change for no gain while the numberings agree). See `docs/sprints/sprint-057-DR.md`.

## 2026-11-07 — Week numbering: ISO 8601 after all (061-DR)

Supersedes the two entries above on week numbering (O05 / TR-07, "Week 1 is the Monday-start week
that contains 1 January", and its 057-DR key decision as far as numbering goes). After discussing what
ISO weeks are, the owner chose **ISO 8601** for every label, `/time/YYYY-Www` URL, `GET /api/me`
(`week` and `isoWeek`, both ISO, same value), the weekly-status API and the CLI: weeks start Monday
and week 1 contains the year's first Thursday, so 28 Dec 2026 – 3 Jan 2027 is 2026-W53 and 2027-W01
starts 4 Jan 2027. ISO is what clients, payroll, calendars and `date +%V` use, so a submitted week's
number matches theirs. The Monday date stays the week's identity.

**Storage unchanged, no migration.** Statuses are looked up by `weekly_statuses.week_start`. The
calendar-year rule (v1.5.0, live for one evening) agrees with ISO for every week up to 21 Dec 2026, so
every stored row's `year`/`week_number` is already its ISO number; a row a v1.5.0 client might still
write for a later week is renumbered to ISO by the existing step before the next status write (it
reads the user's rows once and writes only rows that differ; a no-op today). `calendar-week.ts` and
the legacy-URL redirect are deleted: ISO keys are canonical again, and v1.5.0's URLs equal ISO's
through 2026. The "update every CLI before 28 Dec" warning is withdrawn: an older (pre-1.5.0) CLI is
ISO already. See `docs/sprints/sprint-061-DR.md`.

## 2026-11-07 — Home button and history buttons

"Chronolog" is ever present at the top left of the app bar and acts as the home button, on desktop,
tablet and phone. The back and forward history buttons sit immediately to its right. The phone's
"← Back" / "← Chronolog" top-left label, which hid the home affordance behind history navigation, is
replaced by this layout (sprint 062-DR). The owner also dropped the phone timesheet's Start timer and
Add Entry buttons as nice-to-haves that cost space (sprint 060-DR); the header pill and the home
screen widget give timer access on the phone.

## 2026-11-08 — Contract pattern tiles un-deferred (063-DR)

The owner: "Generate some tiles and finish off the contract tile UI elements. I'll replace them
eventually, but we're looking at one-colour cutouts." This lifts the 2026-11-07 deferral of DS-03 /
DS-04 / DS-07 for a placeholder set; the minimal-mark decision above is superseded as far as the
mark's content goes (colour still names the client).

- **Procedural one-colour cutouts, no new dependency.** 32 square motifs authored as plain SVG
  shapes in `src/lib/components/identity/tile-library.ts`, each checked at the 16 px mark size on a
  contact sheet. Drawn as a CSS mask over the client colour, so one source square serves the mark
  and every repeat (edge to edge, clipped, never stretched).
- **Deterministic allocation, no migration.** A contract's motif is FNV-1a (32-bit) of its id modulo
  the library size, computed wherever a mark is drawn. Nothing is stored and no payload gained a
  new field from the database. Two contracts, even of the same client, can share a motif; accepted
  for now.
- **Persisted assignment later.** A stored `contracts.pattern_index` with sibling-collision
  avoidance and a reassignment control in Settings (O13) is on the backlog; it needs a migration and
  so the owner's approval first. Changing the library's order or size reshuffles every contract
  until then.
- **Placements (DS-04):** the timer header's 1.5-tile region, the selected sidebar row's quiet
  repeat, the notes list header (one contract's list only) and the note editor header (not in the
  single-column phone layout). No repeats on time-entry rows, search rows or note bodies. See
  `docs/sprints/sprint-063-DR.md`.

## 2026-11-08 — Owner polish round after v1.6.0 (064-DR)

Seven small changes, with "feel free to carry these over to the non-noted platform where it makes
sense". Recorded here because three of them retire earlier design decisions:

- **No running light.** The pulsing green dot (TC-02, O03 pulse timing, "RECORDING text removed;
  running dot pulses") is withdrawn: "the clock ticking is enough feedback." `TimerPulseDot` is
  deleted. On review the owner removed the split-time overlay's static dot too, and with it
  `--color-running`: no running colour anywhere.
- **The timer heading is the contract picker.** The running panel's "Contract" field is gone.
  With no contract the header shows no tile region, "No contract yet" and a "Select" link; with
  one, the tile, names and "Change". Either link opens a dropdown of contracts at that spot;
  clicking away, Escape or collapsing cancels. The chevron still never chooses (053-DR).
- **Headers lose what the sidebar already says.** When the sidebar names the contract, the notes
  list header is one row: sort toggle, the contract's repeat, a borderless New note icon (kept
  the primary green on review). The
  editor header's repeat fills its row (the 063-DR ten-tile cap is lifted). Linked time has no
  heading; a clock glyph marks each row and unlinking asks inline first.
- **Timesheet bars edge to edge**, text where it was; entry times end on the day total. On the
  phone the row's icons moved before the time rather than insetting the total (see the sprint doc).

Details, measurements and screenshots: `docs/sprints/sprint-064-DR.md`.

## 2026-12-07 — Contract icons stored per contract (contract-icons)

The owner approved the migration for a stored tile and asked for five more motifs and a way to set
a contract's icon (first use: Hungryroot → cross-hatch).

- **`contracts.pattern_index`, backfilled with the old hash.** Migration 0012 adds the nullable
  column and fills it in SQL with FNV-1a 32-bit of the id modulo 32 (the library size until now),
  so no contract changed tile when the library grew to 37. Null draws the hash motif modulo the
  current size (only the system Deleted Contract and seed rows).
- **Allocation on create avoids siblings.** The hash motif, or the next one along the library that
  no other contract of the same client draws (kept as is when all are taken).
- **One source on the client.** Marks take `patternIndex` where the payload already carries the
  contract row, otherwise the contract directory's copy (loaded with the sidebar), so notes, time
  entries, search hits and the timer payloads gained no field.
- **Setting it:** Settings → the contract → Edit Contract (icon picker in the client colour),
  `PATCH /api/contracts/:id` (`patternIndex` 0–36 or `pattern` motif id, 400 otherwise),
  `chronolog contract edit <contract> --icon <motif id>`.
- **Library order frozen for good.** Stored indexes point into `TILE_MOTIFS`: append only, never
  reorder or remove. New motifs: `square-punched-triangle`, `slice-sides` (full-bleed square with
  the top and bottom wedges cut, so it does not read as the inset `bowtie`), `frame-x`, `star`,
  `crosshatch` (four thick bars at 45°). Contact sheet: `docs/review/screenshots/contract-icons/`.

## 2026-12-07 — A saved entry can be split (owner request)

"Once a time entry is stopped it can't be split, why? Can we enable this please." This lifts the
design r1 rule "never split a saved entry" (SP-01, O13), which the timer split still follows on its
own endpoint. A saved entry now has Split time on its row in the time review (desktop, beside the
duration), opening the same two cards as the timer split. Readings taken:

- **One request, both parts.** The entry is already logged, so there is no "left first": one Save
  writes both parts in a transaction (`POST /api/time-entries/[id]/split`). The entry keeps its id
  as the first part; the second is a new entry. Note links follow each part's description.
- **The second card starts with the entry's contract, deliverable and work type** (description
  blank), not blank as in the timer split: both parts are saved at once and each needs a contract,
  and "same work, two descriptions" is the common case. Flip still swaps whole packages.
- **The total does not move.** With the outer From / To untouched, the second part gets the entry's
  minutes less the first's (separate rounding could add a minute).
- **Not offline, not with queued changes.** Like the timer split, it is online only; an entry whose
  changes wait in the outbox is refused until they are sent.
- **Only entries with a From and To**: a duration-only entry has no moment to cut at (its Split is
  disabled with the reason). Not on the phone layout, as the timer split.

Details: `docs/sprints/sprint-SS-split-saved-entry.md`.

## 2026-12-08 — Dependency security audit (deps-audit)

`npm audit` found 51 advisories (3 critical, 28 high); after this pass 5 remain (1 high, 4 low),
all from SvelteKit 2. `cargo audit` on `src-tauri`: no vulnerabilities (4 "unmaintained" notices
with no upgrade: chrono and Linux-only zbus crates).

- **Lockfile refresh** (`npm audit fix`) plus `tsx` 4.23, `typescript-eslint` 8.75 and every
  `@tiptap/*` aligned on 3.35 (core needs ≥ 3.30.5; mixed 3.19 / 3.35 packages were left behind).
- **`overrides`** for transitive dev/build-only packages: esbuild ^0.25.12 under drizzle-kit's
  `@esbuild-kit/core-utils`, cookie ^0.7.2 under SvelteKit, glob ^14.0.6 under `workbox-build`.
- **better-auth 1.4 → 1.7** (both criticals and most highs). 1.7 refuses to read sessions until
  `two_factor` has `verified`, `failed_verification_count`, `locked_until`: migration 0013 adds them
  (owner approved). The 2FA page narrows the enable answer by method (TOTP carries backup codes).
- **TipTap list Backspace kept as it was.** TipTap 3.2x lifts a list item out of its list on
  Backspace at its start; `extensions/list-keymap.ts` restores the 3.19 join-with-the-item-above.
- **SvelteKit stays on 2.x.** Its remaining advisories are fixed only in Kit 3 (needs Vite 8,
  vite-plugin-svelte 7, TypeScript 6, new adapter majors, `@vite-pwa/sveltekit` 2): a framework
  migration for its own sprint. Both are rated low upstream: the prerender cache-control XSS does
  not apply (nothing is prerendered); the enhanced-form open redirect is mitigated by the documented
  workaround, `hooks.server.ts` answering 404 to any path starting with `//`.
- **Node 22.23.5** (security release) in `Dockerfile`; `Dockerfile.dev` moved off end-of-life Node 20.

## 2026-12-09 — SvelteKit 3 migration (067-SK)

Clears the five advisories the 2026-12-08 audit left (all fixed only in SvelteKit 3): `npm audit`
5 (1 high, 4 low) → 0. Sprint doc: `docs/sprints/sprint-067-SK.md`.

- **Versions**: `@sveltejs/kit` 2.70 → 3.5, Vite 7.3 → 8.4 (Rolldown), vite-plugin-svelte 6 → 7,
  adapter-node 5 → 6, TypeScript 5.9 → 6.0 (not 7: svelte-check and typescript-eslint stop at 6),
  Svelte 5.49 → 5.60, svelte-check 4.7, eslint-plugin-svelte 3.24, Tailwind 4.3. Kit 3 needs Node
  ≥ 22.17 (the image runs 22.23.5). Lockfile: rebuilt from the previous one with only the changed
  packages re-resolved; a full regeneration also moved prosemirror-markdown 1.13 → 1.14 and
  prosemirror-schema-list 1.5 → 1.6, which changed the editor's Markdown output and list keys
  (16 unit tests), so it was not used. TipTap / ProseMirror versions are unchanged.
- **`@vite-pwa/sveltekit` removed, not upgraded.** Since 045-CL it only emitted a manifest, and
  `static/manifest.webmanifest` (kept current since design r1) is the same file; v2 is a rewrite
  (`withPwa` wrapping `sveltekit()`, workbox 8) for features we do not use. The whole workbox and
  Babel tree went with it. `adapter-auto` and `adapter-static` removed (never imported).
- **Service worker**: `src/service-worker/index.ts` with its own `tsconfig.json` (`npm run check`
  now type-checks it too). `$service-worker` is gone: `version` from `$app/env`, the precache list
  from `$app/manifest` (paths relative to the worker's location). SvelteKit 3 bundles it as a
  module worker, so our registration is `type: 'module'` everywhere; browsers holding the classic
  registration update it in place. Precache: all 57 immutable build files and 6 static files.
- **Environment**: `src/env.ts` declares the server variables; `$lib/server/env.ts` and
  `/api/me`'s build commit read `$app/env/private` (`$env/dynamic/private` is deprecated and is not
  generated once `src/env.ts` exists). All declared optional; `parseServerEnvironment` still decides
  what is required. `ORIGIN` keeps working (adapter-node 6 reads it while `paths.origin` is unset).
- **`$lib` → `#lib`** (Node subpath imports in `package.json`, with file extensions), by
  `sv migrate sveltekit-3`, which also moved `svelte.config.js` into `vite.config.ts`, merged the
  param matchers into `src/params.ts` and moved `Handle` to `@sveltejs/kit/hooks`.
- **Navigation**: `goto` `{ replaceState, noScroll, keepFocus }` → `{ replace, reset: false }`
  (the search field's `keepFocus` became `reset: false`, which also keeps the scroll position);
  `invalidateAll` → `refreshAll`; `preloadCode` takes route IDs; `delta` read only on `popstate`.
- **Enhanced form actions** now answer with the `fail()` status (400) instead of 200; the admin
  enhancers branch on `result.type`, so nothing changed for them. All enhanced forms post to their
  own page, so Kit 3's "navigate to the action's page" does not apply.
- **Kept**: the `//`-path 404 in `hooks.server.ts` (GHSA-pfhg-q3qv-9q6r). Kit 3.5 fixes the
  advisory; the check stays as cheap defence in depth (no route uses `//`). `json()` / `text()`
  (deprecated, still supported) are left for a later sweep.
- **Overrides**: `cookie` (Kit 3 uses cookie 2) and `glob` (workbox gone) removed; the esbuild
  override under drizzle-kit's `@esbuild-kit/core-utils` stays.
- **Known upstream bug**: Kit 3.5.2's adapter log uses `styleText('grey')`, which Node 25 rejects,
  so `npm run build` fails on Node 25 (Homebrew's current node) at "Using @sveltejs/adapter-node".
  Node 22 (Docker, CI) is fine; on Node 25 use `npx vite build --logLevel warn`. Dev is unaffected.
- **Test notes**: Playwright J2 (Back restores the timesheet's scroll) fails identically on `main`,
  so it is pre-existing, not part of this migration. Under the Vite 8 dev server, WebKit sometimes
  fails a module import on first load and the page reloads (two `notes-followups` tests then lose
  their next `page.goto`); the same specs pass against the production build.
