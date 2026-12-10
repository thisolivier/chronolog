# TipTap Extensions

Custom TipTap extensions for the Chronolog notes editor.

## Extensions

### anchored-heading.ts

Extends the built-in Heading node to auto-generate URL-friendly slug IDs from heading text content. This enables `[[NOTE#heading-slug]]` wiki-link syntax to target specific sections within a note.

When using this extension, disable the default Heading from StarterKit:

```ts
StarterKit.configure({ heading: false }),
AnchoredHeading,
```

Also exports `generateSlug(text)` for reuse elsewhere (e.g., resolving wiki-link anchors).

### wiki-link.ts

WikiLink inline node extension that renders `[[note-links]]` in the editor. Supports the full wiki-link syntax:

- `[[NOTE_ID]]` -- plain link
- `[[NOTE_ID|label]]` -- link with display text
- `[[NOTE_ID#heading]]` -- link to heading
- `[[NOTE_ID#heading|label]]` -- heading link with display text

Integrates TipTap's Suggestion utility (triggered by `[[`) to provide autocomplete when typing wiki-links. Since 059-DR the plugin's own `items` is empty and the popup (`wiki-link-picker.svelte.ts`) queries for itself through the shared picker in `src/lib/components/search/` (`/api/notes/search`, the shared matcher of 058-DR; an empty query lists recent notes of every contract, `recent=1`). Link targets are notes only. The note being edited is excluded through `editor.storage.wikiLink.getCurrentNoteId`. A dismissed token (Escape, outside press, blur) is recorded in `editor.storage.wikiLink.dismissedFrom` and the suggestion's `allow` keeps it closed while typing on; `onTransaction` forgets it once that `[[` is gone. Inserted links carry no label, so the chip keeps showing the target's live title; insertion replaces only the `[[query` range with the node plus a space, in one transaction (one undo).

**Node view.** The node renders the linked note's title from the shared title cache (`../note-titles.svelte.ts`), with the note ID as a tooltip. The document still stores only the ID, so markdown stays `[[id]]`.

**Markdown round-trip.** The node contributes a tiptap-markdown spec via `addStorage().markdown`:

- `serialize(state, node)` writes `[[ID]]`, `[[ID|label]]`, `[[ID#heading]]` or `[[ID#heading|label]]` (label omitted when it equals the note ID), so `getMarkdown()` never falls back to the HTML `<span data-wiki-link>` form and the server's `updateNoteLinks()` can extract backlinks.
- `parse.setup(markdownit)` registers a markdown-it inline rule (before the built-in `link` rule) that turns `[[...]]` into a `wiki_link` token rendered as `<span data-wiki-link data-note-id data-label [data-heading-anchor]>`, which the node's `parseHTML` then picks up. This covers `setContent(markdown)` (raw-mode toggle) and the initial markdown content fallback. Registration is idempotent because tiptap-markdown calls `setup` on every parse.

Also exports `parseWikiLinkText(raw)` for parsing the interior of `[[...]]` tokens and `formatWikiLinkText(noteId, headingAnchor, label)` for the inverse. Tests live in `wiki-link.test.ts` (jsdom).

### wiki-link-picker.svelte.ts (sprint 059-DR)

The suggestion `render` for `[[` (replaces the vanilla `SuggestionDropdown.ts`). Mounts the shared `LinkPicker.svelte` in a `position: fixed` layer on `<body>` (`[data-link-picker-layer]`), feeds each query to `createLinkPickerSearch` (150 ms debounce, stale replies ignored, loading / no matches / failure), and places it with `placeLinkPicker` against `window.visualViewport` (anchored to the token on desktop, flipped and clamped at the edges; full width above the software keyboard on a phone). Focus stays in the editor: arrows move the active row, Enter / click / tap inserts (the panel prevents `mousedown`, so a tap neither blurs the editor nor drops the phone keyboard). Escape, a press outside the editor and the list, or the editor's blur close it for good and unmount it.

### markdown-text.ts

Replaces StarterKit's `text` node. Its markdown serializer escapes `<` only where it could open a tag, comment or autolink, so `->` stays `->` in saved markdown, raw mode and the Markdown export (the default serializer wrote `-&gt;`). `escapeTagOpeners` is exported for tests.

### task-list.ts, task-list-dom.ts (sprint 040-CL)

Checkbox task lists, `- [ ] open` / `- [x] done`, nestable. `TaskListExtensions` registers:

- `ChronologTaskList`: the official `TaskList` (from `@tiptap/extension-list`, the TipTap version installed) with a `tight` attribute so prosemirror-markdown writes one item per line, and a serializer that uses `*` instead of `-` when a bullet list is a direct neighbour (`taskListMarker`). Otherwise markdown-it would read `- a` then `- [ ] b` back as one list.
- `ChronologTaskItem`: the official `TaskItem` (`nested: true`). An extra input rule turns a bullet or numbered list item into a task item when `[ ] `, `[] ` or `[x] ` is typed at its start (the list is split around it, and it joins a task list right before or after it); anywhere else the stock rule starts a new task list. A capture-phase `mousedown` listener focuses the editor before a checkbox click: the stock handler's `focus()` otherwise focused the DOM inside its own command chain in Safari and the tick was lost ("Applying a mismatched transaction").
- `TaskListMarkdownNormaliser`: a markdown parse hook (`splitMixedTaskLists` in `task-list-dom.ts`) that splits a list mixing plain and task items into consecutive bullet and task lists.
- `ChronologListKeymap` (`list-keymap.ts`, notes-polish): Backspace / Delete in lists, replacing StarterKit's ListKeymap, so StarterKit is configured with `listKeymap: false` (it warns if both are registered). The stock keymap ran its helpers for every list type, so in a todo nested under a bullet or numbered item the bullet helper also fired and lifted the surrounding items out of their list (they lost their bullet or number). Here only the innermost list item's helpers run (the stock `listHelpers`). On top: Backspace or Delete in an empty todo nested directly under a bullet or numbered item removes it (and its task list when it was the last one; caret to the line before, or after for Delete), and deleting a selection covering whole todo lines (todo start to the next line's start, as a triple-click selects) removes those todos instead of merging the next line into them. Top-level and todo-in-todo lists keep the stock behaviour. Tests: `task-list-delete.test.ts`.

Parsing is tiptap-markdown's own task-list spec (markdown-it-task-lists). Tests: `task-list.test.ts`, `task-list-delete.test.ts` (Backspace / Delete in nested todos) (round-trips: plain, nested, beside bullet lists, mixed, with wiki-links and code blocks; typing the markers) and `../note-print-tasks.test.ts`. Task items in markdown are read on the server by `#lib/utils/task-items.ts`.

### attachment-image.ts

`AttachmentImage` extends the Image node. The document keeps the `chronolog://attachment/{id}` src (so saved markdown and JSON never contain blob URLs), while a node view shows a blob URL resolved by `attachment-resolver.ts`. When parsing HTML, `data-chronolog-src` wins over `src` (copied images carry a `data:` PNG, see `attachment-clipboard.ts`).

### attachment-clipboard.ts (copy fix, 2026-12)

`AttachmentClipboard` handles copying and pasting attachment images. FileHandler now handles drops only; pasted files go through this extension (`onPasteFiles`).

- **Copy.** A `clipboardSerializer` writes each attachment image as `<img src="data:image/png…" data-chronolog-src="chronolog://attachment/<id>">`. The PNG is drawn from the loaded `<img>` through a canvas, synchronously; an image that has not loaded, or one over 25 MP, keeps its `chronolog://` src. Mail, Pages or Docs get the picture, and a paste into a note gets the same attachment back, because `AttachmentImage` parses `data-chronolog-src` before `src`. Cmd/Ctrl+C on a single selected image (`copySelectedImageAsPng`) instead writes `image/png` plus that HTML through the async Clipboard API, for apps that only take image files (Slack, Messages, Preview). It runs from the keydown and skips the native copy: Safari and WKWebView refuse the Clipboard API inside a copy event, and they drop a write that a native copy overtakes.
- **Paste.** `transformPastedHTML` (`rewritePastedBlobImages`) maps a `blob:` image that this page made back to its `chronolog://` source (`chronologUrlForBlobUrl` in the resolver) and removes any other `blob:` image. Before this, a native "Copy Image" pasted a second, dead `blob:` image and saved it into the markdown. When files come with HTML that already holds an attachment image (`sliceHasAttachmentImage`), the files are not uploaded again. Other files are uploaded; HTML that carries only pictures is then not pasted as well, while pasted text, such as spreadsheet cells that come with a picture, is still pasted.
- Tests: `attachment-clipboard.test.ts` (jsdom) and `e2e-playwright/copy-images.spec.ts`.

### attachment-link.ts

A PDF (any non-image attachment) sits in a note as an ordinary link, `[report.pdf](chronolog://attachment/{id})` (sprint 036). The Link mark keeps only hrefs whose scheme it knows, so `NoteEditor` passes `ATTACHMENT_LINK_PROTOCOLS` (`chronolog`) to StarterKit's `link` options; without it the href is dropped on parse. `attachmentHrefFromTarget(target)` finds such a link from a click, and `openAttachment(url)` opens a tab inside the click (so popup blockers allow it), then points it at the resolver's blob URL (closing it if the fetch fails). `AttachmentList` opens files the same way. SVG (and other active content) is never opened as a page, since a blob URL carries the app origin. The editor CSS gives these links a document icon; printing (`note-print.ts`) replaces them with the filename marked "(attached file)".

### attachment-availability.ts (sprint 043-CL)

Which attachment links point at a deleted file. `checkAttachment(url)` asks `HEAD /api/attachments/<id>` once per attachment (`cache: 'no-store'`; only a 404 counts as missing, so offline leaves it unknown) and remembers the answer; `note-attachments-changed` forgets the answers. The `AttachmentLinkStatus` extension draws an inline decoration (`attachment-link-missing`: dashed, struck through, "(deleted)", like a missing image) over links to a missing file; only plugin meta is dispatched, so the document never changes and nothing autosaves. `openAttachment` returns early for a known-missing file instead of opening a tab that closes again (and checks after a failed open).

### attachment-resolver.ts

Resolves `chronolog://attachment/{uuid}` URLs to displayable blob URLs. Images and PDFs embedded in notes use this custom URL scheme. The resolver fetches binary data from `/api/attachments/{id}`, creates blob URLs via `URL.createObjectURL()`, and caches results to avoid re-fetching. `AttachmentImage` uses it, and the blob URLs are revoked on teardown.

Exports:
- `parseChronologUrl(url)` -- extract attachment ID from a chronolog:// URL
- `buildChronologUrl(attachmentId)` -- build a chronolog:// URL from an ID
- `resolveAttachmentUrl(chronologUrl)` -- fetch and create a blob URL (async, cached)
- `revokeAttachmentUrl(blobUrl)` -- clean up a single blob URL
- `revokeAllTrackedUrls()` -- clean up all tracked blob URLs (for component teardown)
- `chronologUrlForBlobUrl(blobUrl)` -- the `chronolog://` URL a live blob URL stands for (pasted native "Copy Image")
- `resolveAllChronologImages(container)` -- scan a DOM element for `<img>` tags with `chronolog://` src and replace with blob URLs
