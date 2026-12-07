# identity

Client and contract identity marks (design r1, spec `docs/design/r1/specs/01-design-system.md`).

Colour identifies the client (one of eight earth-tone slots in `src/lib/utils/client-colors.ts`,
keyed by `clients.color_index`); the pattern tile identifies the contract (DS-02, sprint 063-DR).
Tiles are procedural one-colour cutouts, a placeholder set the owner may replace later.

## Components

| File | Purpose |
| --- | --- |
| `tile-library.ts` | The motif library (37 square motifs on a 24-unit viewBox, plain rect / circle / polygon / path shapes; 32–36 `square-punched-triangle`, `slice-sides`, `frame-x`, `star`, `crosshatch` were appended for contract icons), `tileMaskStyle()` (data-URI SVG as `mask-image` plus the `-webkit-` properties, one tile size, `no-repeat` / `repeat-x`), `fnv1a32()`, `tileIndexForContract()` (FNV-1a 32-bit of the contract id modulo the library size: the fallback), `tileIndexForMotifId()` and `LEGACY_TILE_COUNT` (32, the size the stored indexes were backfilled with). Tested in `tile-library.test.ts`. |
| `tile-allocation.ts` | Stored tiles (`contracts.pattern_index`): `effectiveTileIndex()` (the stored index, else the hash), `allocateTileIndex()` (on create: the hash motif, or the next one no sibling contract of the client draws), `parseTileChoice()` (an index or motif id from the picker, the API or the CLI's `--icon`), `isValidTileIndex()`, `effectiveMotifId()`. Shared by server and client. Tested in `tile-allocation.test.ts`; the backfill and allocation against Postgres in `server/db/queries/contract-pattern-backfill.test.ts`. |
| `TilePicker.svelte` | The Settings icon picker: every motif as a native radio in the client colour (`name="pattern_index"`, arrow keys move the choice), the choice ringed. Used in the contract page's Edit Contract form. |
| `ContractMark.svelte` | The contract's tile cut out of the client colour. Props: `contractName`, `contractId` (picks the tile; without it the mark falls back to the 052-DR solid square with initials), `patternIndex` (the stored tile; omitted, the contract directory's copy, then the hash), `colorIndex`, `size` (`sm` / `md` / `lg` from `--size-mark-*`), `shape` (`wide`: the timer header's large tile cropped at 1.5 tile widths), `label` (accessible name; omit when visible text already names the contract, and the mark is then `aria-hidden`), `selected` (pine ring), `muted` (quieter). `data-tile` names the motif. |
| `ContractTileRepeat.svelte` | The quiet repeat: the same tile at `--size-tile-repeat`, `--opacity-tile-repeat`, edge to edge along x and clipped, as a `flex-1 basis-0 min-w-0` item that takes only the row's free space; `absorbGap` makes it swallow one row gap so a squeezed repeat leaves one gap, not two. `aria-hidden`, no text, `forced-color-adjust: none` (as on the mark's masked span). `data-testid="contract-tile-repeat"`. Takes `patternIndex` like the mark. |
| `contract-initials.ts` | Pure initials derivation for the fallback mark (contracts have no short code, so the name is used; filler words skipped, short upper-case codes kept whole). Tested in `contract-initials.test.ts`. |

## Working patterns

- Tinting: the motif is a CSS mask over an element whose background is the client colour
  (`getClientDotClass`), so one source square serves every colour and both the mark and the repeats
  (DS-03: edge to edge, zero gap, no stretch). The mark's outer span carries the size, rounding,
  ring and muting and the inner span the mask, because a mask would also clip the ring.
- Allocation is stored (contract-icons): `contracts.pattern_index` holds each contract's library
  index. Migration 0012 backfilled every existing contract with `fnv1a32(id) % 32` (its tile before
  the column), so nothing changed on screen. `createContract` stores the hash motif, stepping past
  motifs a sibling contract of the same client already draws. The owner changes it in Settings →
  the contract → Edit Contract (the picker), `PATCH /api/contracts/:id` (`patternIndex` or `pattern`,
  validated 0 … 36 / a motif id) or `chronolog contract edit <contract> --icon <motif id>`.
- Every surface draws the same tile (DS-07): a mark uses its `patternIndex` prop when the caller's
  payload has it (sidebar rows, Total time's contract list, the Settings page), otherwise the
  contract directory's copy (`contractDirectory.patternIndexOf`, loaded from
  `/api/contracts-by-client?includeArchived=true`), so notes, time entries, search hits and the
  timer need no new field. A contract with no stored index (the system Deleted Contract, a seed
  row) draws its hash motif modulo the current library size.
- `TILE_MOTIFS` order is frozen: stored indexes point into it. Only append; never reorder or remove
  (a removed motif would leave stored indexes pointing at the wrong shape).
- New motifs are checked on the contact sheet at 16 px beside their neighbours
  (`e2e-playwright/contract-icons.spec.ts`, `docs/review/screenshots/contract-icons/`). `slice-sides`
  keeps the square's edges whole and cuts the top and bottom wedges, so it does not read as the
  inset `bowtie`; `crosshatch` is four thick bars at 45°, unlike the single `saltire`.
- Put the mark beside its label with the `gap-mark-gap` spacing token (`--spacing-mark-gap`).
- Placements: the sidebar rows (`layout/SidebarClientGroup.svelte`, the selected row adds the quiet
  repeat), the timer identity header (`timer/TimerIdentityHeader.svelte`: wide region expanded,
  small mark compact) and the header pill (`weekly/TimerIndicator.svelte`), the notes list header
  and rows (`layout/NoteListPanel.svelte` with the repeat on one contract's list, `NoteListRow.svelte`),
  the note editor header (`notes/NoteEditorHeader.svelte`, repeat on desktop/tablet only), linked
  time entries (`notes/LinkedTimeEntries.svelte`), time-entry rows (`weekly/TimeEntryCard.svelte`),
  search hits (`search/SearchHitRow.svelte`), the link picker (`search/LinkPicker.svelte`) and the
  Total time modal's breakdown and contract rows (`weekly/TotalTimeResult.svelte`,
  `weekly/TotalTimeContractList.svelte`, sprint 066-TR) and the Settings contract page
  (`routes/admin/clients/[clientId]/contracts/[contractId]`, with the picker). No
  repeats on time-entry rows, search rows or note bodies (DS-04).
