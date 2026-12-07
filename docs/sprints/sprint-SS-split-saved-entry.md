# Sprint SS — Split a saved entry

**Status:** ready for review
**Branch:** `split-stopped` (from `main` at `6d3ec37`) · **Worktree:** `.claude/worktrees/split-stopped` · **Port:** 5193
**Owner request:** "Once a time entry is stopped it can't be split, why? Can we enable this please."
**Why it could not:** the split (sprint 056-DR) works only on the timer's draft row: `POST /api/timer/split` answers 409 `not_a_draft` for anything else, and Split time appears only on the running timer and its completion form (`hasServerDraft`). Design r1 said so on purpose (SP-01, O13: "never split a saved entry"). The owner now wants it; decision logged in `docs/decisions.md` (2026-12-07).

## What was built

- **Entry point.** `weekly/SplitEntryButton.svelte` on every `TimeEntryCard`, left of the duration (the durations still end under the day total, and the row keeps its height). It is the timer's `SplitTimeButton` (new `testId` and `revealOnHover` props): shown on the row's hover or focus, desktop only, disabled offline, and disabled with a tooltip for a duration-only entry ("Give this entry a From and To time to split it"), one under 2 minutes, or one whose changes wait in the offline outbox.
- **Overlay.** `timer/SplitEntryOverlay.svelte`: the timer split's layout and parts (label, floating Cancel, Flip, `SplitTimesFields` and `SplitContentFields` per card, `overlay-portal.ts` now shared with `SplitTimeOverlay`). The left card holds the entry; the right starts with its contract, deliverable and work type and no description. The boundary starts halfway on a whole minute; left To / right From are one boundary; outer From and To stay editable; typed durations and ranges use the same parser. One "Save both parts" under the cards. Escape / backdrop cancel while nothing is saving; a failed save keeps everything and offers Retry with the same `clientRequestId` (a changed request gets a new one).
- **Rules.** `timer/entry-split.ts` (pure, tested): interval (an end before the start is the next day), blocked reason, initial times and content, the cards' minutes, the request body.
- **API.** `POST /api/time-entries/[id]/split`, body `{ clientRequestId, expectedStartedAt, expectedEndedAt, start?, boundary, end?, first: { contractId, deliverableId?, workTypeId?, description? }, second: { … } }`, 200 `{ replayed, first, second }`. One transaction (`queries/time-entry-split.ts`): lock the row; replay if an entry already carries the `clientRequestId` (it goes on the second part); refuse a draft (409 `is_draft`), a duration-only entry (400 `no_time_range`), stale From / To (409 `entry_changed`), a boundary not strictly inside or a part ≥ 24 h (400 `boundary_outside` / `interval_too_long`), a part without a contract (400 `contract_required`) and the usual reference errors (403 / 400); then the row becomes the first part (same id, links reconciled to its description) and a new entry the second (links from its description). A unique-index race reruns and replays. No migration.
- **Totals.** With the outer From / To untouched, the second part is the entry's minutes less the first's (`entrySplitMinutes`, server and client alike), so a split never adds a rounded minute and a typed duration that differs from its range is kept as the total. Moved outer times are measured as a timer is (seconds rounded up, at least 1).
- **Client service.** `DataService.splitTimeEntry(entryId, input)`: fetch, delegating and offline services. Offline it is online only (`runOnlineOnly`: "Splitting an entry is not available offline…"); an entry with a queued or held outbox item, or made offline and not sent yet, is refused (`QUEUED_ENTRY_SPLIT_MESSAGE`) so the split never races its own queued edit.

## Decisions

- The entry keeps its id as the **first** part (whatever Flip did to the content): anything holding the id stays valid, and note links follow the descriptions, as every entry write does.
- The second card is pre-classified (not blank as in the timer split): both parts save at once, each needs a contract.
- No CLI command: the CLI has no `timer split` either; `chronolog entry split` would map straight onto the endpoint (follow-up).
- A 502 / no answer marks the app offline (existing connectivity rule), so Retry then waits for the connection; a retry with the same id is replayed by the server, never doubled.

## Tests

- Unit: `entry-split-request.test.ts` (24: body reader, interval rules, total-keeping minutes incl. midnight), `entry-split.test.ts` (14), `fetch-data-service.test.ts` (+1 and the method lists), `api-hardening.test.ts` (malformed JSON on the new route; a stranger's entry is 404, a stranger's contract 403).
- API e2e `src/e2e/entry-split.e2e.test.ts` (5): split with the note link moving to the second part and the day total unchanged; identical retry replays; stale 409; moved outer From / To; concurrent duplicate made once; refusals write nothing; the timer draft is `is_draft`.
- Playwright `e2e-playwright/split-entry.spec.ts` (6): **the owner's journey** (timer started, Stop and Save in the sidebar widget, Split on the saved row, boundary 30 min after the start, second part on another contract with its own description, Save: two rows with the right ranges and contracts, week and day totals unchanged); Flip / Cancel / Escape write nothing; a 500 after the server committed, then Retry with the same request id → exactly two entries, 60 min; disabled for a duration-only entry and offline; none on a phone layout.

Results (2026-12-07, dev server on 5193 against the dev Postgres):
- `npm run check`: `svelte-check found 0 errors and 0 warnings`; `npm run lint`: exit 0
- `npm test`: `Test Files 151 passed (151)`, `Tests 1482 passed (1482)`
- `npm run test:e2e`: `Test Files 25 passed (25)`, `Tests 157 passed (157)`
- Playwright chromium, whole suite: `178 passed`, `28 skipped`, `1 flaky` (`search.spec.ts:55`, passed on retry, untouched), `1 failed`: `contract-tiles.spec.ts:41` expects more than 5 entry rows from a seed that writes entries only up to today; today is a Monday, so it sees 5 (date-dependent, not this change).
- Playwright webkit, `split-entry.spec.ts` + `split-time.spec.ts`: `18 passed` (the timer split still works after the shared portal refactor).

Screenshots: `docs/review/screenshots/split-stopped/01-split-entry-overlay.png` (the two cards over the time review), `02-after-split.png` (two rows, totals unchanged).

## Follow-ups

1. `chronolog entry split <id> --at HH:MM` in the CLI (and the secretary skill), if wanted.
2. A duration-only entry could be split by durations alone (no From / To); not built.
3. Phone: no split on either surface (design r1 desktop-only rule); a phone layout for it would need its own design.
