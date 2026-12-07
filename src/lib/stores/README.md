# Stores

Application-wide state management modules using Svelte 5 runes.

## Architecture

State modules use Svelte 5's runes (`$state`, `$derived`) with a context-based pattern for sharing state across the component tree. Each module creates reactive state, exposes it through a clean interface, and provides `setContext()`/`getContext()` helpers.

## Working Pattern

```typescript
// In root layout (+layout.svelte), signed in or not (044-CL: a client-side move from /login or
// /register into the app finds the context). Simplified: the real layout passes the document load
// type on first load (see src/routes/+layout.svelte).
import { afterNavigate, goto } from '$app/navigation';
import { page } from '$app/state';
import { createNavigationState, setNavigationContext } from '$lib/stores/navigation.svelte';

const navigationState = createNavigationState({
	initialUrl: page.url,
	adapter: {
		navigate: (path, { replace }) => goto(path, { replaceState: replace, noScroll: true, keepFocus: true }),
		back: () => history.back(),
		forward: () => history.forward()
	},
	sessionStorage: window.sessionStorage,
	localStorage: window.localStorage
});
setNavigationContext(navigationState);
afterNavigate((navigation) => {
	if (navigation.to) void navigationState.syncFromUrl(navigation.to.url, navigation.type, navigation.delta);
});

// In any component:
import { getNavigationContext } from '$lib/stores/navigation.svelte';
const navigation = getNavigationContext();
navigation.selectTimeEntries();
```

## Modules

### navigation.svelte.ts

The URL is the state. `createNavigationState` parses the URL it is given, and `syncFromUrl` re-reads it after every navigation, so Back, Forward and plain links all land in the same place. Actions change the state at once, so a component that reads the store right after an action sees the new value; the action then writes the new URL through the adapter (`goto`). Several actions in one tick become one navigation.

Each action is a URL write. Every navigation is a step (sprint 050-UI): mode, contract, client and note changes and each week paged (`selectWeek`) or jumped to (`showTimeEntryDay` on another week) push a history entry. Closing a note, a draft turning into a saved note, a note getting its real ID (`selectNote(…, { replace: true })`), moving a note and URL corrections replace the current entry. Typing never navigates. The rules are listed in `docs/ux/09-navigation-state.md`.

`mobileNavigationLevel` is not stored. It is derived from the route (`mobileLevelFor` in `navigation-routes.ts`): home is 0, the timesheet or a note list (a contract's, a client's or all notes) is 1, and a note or a draft is 2.

The client view (sprint 039-CL): `selectClient(clientId)` opens one client's notes across its contracts; `listClientId` names that client (null otherwise) and `selectedClientId` returns it. Inside it, `selectNote(noteId, contractId)` and `openDraft(contractId)` take the note's contract (it is in the URL, so the editor's "note under its own contract" rule still holds), and `openNote` keeps the client view when the note belongs to the viewed client (a link to another client's note leaves it). Closing a note returns to the client list.

All notes (sprint 051-UI): `selectAllNotes()` pushes `/notes/all`, every note of every contract (the sidebar's "Notes" heading); `isAllNotesView` is true there. It works like the client view without a client: `/notes/all/<contract>/<note|new>` opens a note or draft with all notes as the list, `selectNote` / `openDraft` take the contract, `openNote` stays in the view for any note, and closing a note returns to `/notes/all`. Labelled "All notes" for Back / Forward and the phone title (`navigation-labels.ts`).

Back and Forward (sprint 050-UI): `canGoBack` / `canGoForward` say whether an in-app entry is behind or ahead, `previousPath` / `nextPath` name it (the buttons build their labels from these), and `goBack()` / `goForward()` call the adapter's `back` / `forward` only then, so they never leave the app. Each call is counted as a pending move until it lands, so quick repeated presses stop at the ends too.

Phone Back (`goBackMobile`) uses the in-app history mirror (`navigation-history.ts`). If the previous entry is inside the app it calls `history.back()`; otherwise it moves one level up with a replace. `backTarget` gives that path and whether it is a history entry, which the phone ‹'s accessible name is built from (062-DR: an icon right of the "Chronolog" home button). `goHome` (062-DR) is the home button's action: a pushed step to `/`, from the workspace, settings, search or the trash.

A fresh deep link (a URL opened directly, not by reload or Back) gets `/` put under it, so Back goes up into the app instead of out of it.

`workspaceHref` is the URL of the workspace place. On settings and admin pages the route keeps the last workspace place shown in this tab (sessionStorage), which is where "Back to app" goes.

Persistence: the sidebar-collapsed preference is in localStorage (`chronolog:sidebar-collapsed`), as is the sidebar's Archived item being expanded (`chronolog:sidebar-archived-expanded`, kept by `ContractsSidebar`, not this store). Timesheet scroll positions per week are in sessionStorage (`chronolog:timesheet-scroll`), as is the in-app history (`chronolog:in-app-history`). `showTimeEntryDay(date)` sets the week to show and the day to scroll to; `takeFocusDay()` hands that day out once and then forgets it. `openNote(…, { focusEditor: true })` (a followed wiki-link) marks the note so `takeEditorFocus(noteId)` returns true once; NoteEditorPanel then focuses the editor at the top (not on touch screens). `focusEditor: 'new-note'` (a note just made by Attach note, 049-UI) is returned as `'new-note'` and focuses the editor on touch screens too.

Actions: `selectTimeEntries`, `selectContract`, `selectClient`, `selectWeek`, `selectNote`, `openNote`, `openDraft`, `clearSelectedNote`, `showTimeEntryDay`, `toggleSidebar`, `navigateMobile`, `goBackMobile`, `goHome`, `goBack`, `goForward`, and the timesheet scroll helpers.

Tests: `navigation.test.ts` (one group per rule), `navigation-steps.test.ts` (push/replace rules and Back/Forward, 050-UI), sharing the fake adapter in `navigation-test-setup.ts`.

### navigation-routes.ts

Pure functions that map workspace URLs to routes and back. No Svelte.

| URL | Route | Meaning |
|---|---|---|
| `/` | `home` | Phone: the sidebar. Wider screens: this week's timesheet. |
| `/time/YYYY-Www` | `time` | The timesheet for that ISO 8601 week (`iso-week.ts`); W53 only in 53-week years (`2026-W53` yes, `2025-W53` is a 404) |
| `/notes/<contractId>` | `notes` | A contract's note list |
| `/notes/<contractId>/<noteId>` | `notes` | A note open under its contract |
| `/notes/<contractId>/new` | `notes`, `draft` | An unsaved new-note draft for that contract |
| `/notes/client/<clientId>` | `client` | One client's notes across its contracts (sprint 039-CL) |
| `/notes/client/<clientId>/<contractId>/<noteId>` | `client` | A note open with the client view as the list |
| `/notes/client/<clientId>/<contractId>/new` | `client`, `draft` | A draft for that contract inside the client view |

`parseWorkspacePath` returns null for any other page (settings, admin, login), which is how the store knows to keep the last workspace place.

### navigation-history.ts

`InAppHistory` mirrors the browser history entries this tab visited inside Chronolog, because a page cannot read its own history. Every navigation (push, replace, or Back/Forward by a delta) is recorded. If the recorded stack no longer matches what the browser did, it starts over from the current URL. The stack is kept in sessionStorage and capped at 200 entries; a reload restores it when it still points at the current URL, entries ahead included. `previous` / `next` and `canGoBack` / `canGoForward` count from where the tab is going: `expectMove(±1)` records a Back/Forward the app asked for until it lands. SvelteKit reports only the last of several quick moves, so a landing is matched to the entry the pending moves lead to, then to `delta`, then to the nearest entry with that path. The phone's Back button and the top bar's ‹ › read it.

### connectivity.svelte.ts

App-wide connectivity. Offline means the browser reports it (`navigator.onLine`) or the last API request failed at the network level. `fetch-helpers.ts` reports request outcomes; `ConnectionStatus` renders the banner, including a short "Back online" notice after reconnecting.

### contract-directory.svelte.ts

The user's contracts, archived ones included, filled by the sidebar when it loads them (`GET /api/contracts-by-client?includeArchived=true`). `labels` holds each contract's name, client name and client ID; other parts of the shell read them without another request: the page `<title>`, the phone title bar, the note list and editor headers, and the timesheet's card links (so a note on an archived contract still opens under it). `contextLabel(contractId)` returns "Client · Contract", or null while the sidebar has not loaded that contract. The navigation store takes `selectedClientId` from the client ID here. The store decides what is active (sprint 033-CL): `sections` (from `$lib/utils/sidebar-sections.ts`) splits the list into the active client groups and the Archived section, and `isArchived(contractId)` answers for one contract. Contract icons: `patternIndexOf(contractId)` gives a contract's stored pattern tile (`contracts.pattern_index`), which `ContractMark` and `ContractTileRepeat` use when their caller passes only the id; `setPatternIndex` applies a tile saved in Settings at once.

### timer-state.svelte.ts

Shared timer display state for cross-component communication. `TimerWidget` (in the sidebar) writes to it with `update(partial)` / `reset()`; `TimerIndicator` (in the AppShell top bar) reads from it. Reactive fields: `status` (`'idle' | 'running' | 'paused' | 'stopped'`), `elapsedSeconds` (frozen while stopped), `description`, `contractName` ("Client / Contract"), `clientColorIndex`, `contractShortCode` (client short code), and since 053-DR the capture's own identity `contractTitle` and `clientName`, since 063-DR its `contractId` (the pill's pattern tile; also set by `timer-reflection.ts`), plus the running `startTime` / `startDate`, so the header ticks with no widget mounted.

### capture-draft.svelte.ts / capture-draft.ts

The one unfinished capture's completion fields (sprint 053-DR, IN-03 / TC-06): contract, deliverable, work type, description, time text and the measured text. The frozen interval is not stored: the server row (or the pending timer) is its only source. `captureDraft.open(captureKey, intervalKey, initial)` (TimerWidget, on Stop or when it finds a stopped draft) resumes held fields for the same capture (`captureKey`: draft id or pending start) or starts from `initial`; when the interval changed since the time text was measured (`intervalKey`: date, start, end, minutes; a split, resume or move keeps the id) the time text and measured text come from `initial` and the other fields are kept; `contractFor(captureKey)` gives the header the form's chosen contract; `TimerCompletionForm` binds to `captureDraft.fields` and calls `persist()`; Save and Discard call `clear()`. Persisted in localStorage per user (`chronolog:capture-draft:<userId>`, configured by the root layout). Not a queue and not a second timer model: the server row (or the pending timer) stays the capture. Tested in `capture-draft.test.ts`. Inside the desktop app it also pushes the timer to the menu bar through `$lib/desktop/bridge`. Provided with `setTimerStateContext(createTimerState())` and read with `getTimerStateContext()`.
