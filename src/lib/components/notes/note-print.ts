/**
 * PDF export: print the note on its own from a hidden same-origin iframe.
 *
 * Printing the app page itself drags the layout along: chrome has to be hidden with print
 * CSS, and a print width under the mobile breakpoint remounts the editor so the PDF read
 * "Loading note…". Instead the rendered note HTML (titles and images already resolved) is
 * copied into a standalone document with its own print styles, images are awaited, and
 * only that iframe is printed.
 */

const PRINT_FRAME_ATTRIBUTE = 'data-note-print-frame';
const IMAGE_WAIT_TIMEOUT_MS = 5000;
const FRAME_CLEANUP_DELAY_MS = 60_000;

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

const PRINT_STYLES = `
	@page { size: A4; margin: 2cm; }
	html, body { margin: 0; padding: 0; background: white; }
	body { font-family: Georgia, 'Times New Roman', serif; font-size: 12pt; line-height: 1.6; color: black; }
	header.note-print-header { font-family: system-ui, sans-serif; font-size: 8pt; color: #666; margin-bottom: 1.5em; border-bottom: 1px solid #ccc; padding-bottom: 0.4em; }
	h1 { font-size: 20pt; line-height: 1.25; margin: 0 0 0.5em; page-break-after: avoid; }
	h2 { font-size: 16pt; line-height: 1.3; margin: 1em 0 0.4em; page-break-after: avoid; }
	h3 { font-size: 13pt; margin: 1em 0 0.4em; page-break-after: avoid; }
	p { margin: 0.4em 0; orphans: 3; widows: 3; }
	ul, ol { padding-left: 1.5em; margin: 0.4em 0; }
	ul { list-style-type: disc; }
	ul ul { list-style-type: circle; }
	ol { list-style-type: decimal; }
	ol ol { list-style-type: lower-alpha; }
	li > p { margin: 0; }
	pre { background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 0.75em 1em; font-size: 9pt; white-space: pre-wrap; word-wrap: break-word; page-break-inside: avoid; }
	code { font-family: 'SFMono-Regular', Consolas, Menlo, monospace; font-size: 0.9em; }
	pre code { font-size: 9pt; }
	blockquote { border-left: 3px solid #ccc; margin-left: 0; padding-left: 1em; color: #333; }
	img { max-width: 100%; height: auto; page-break-inside: avoid; }
	img.attachment-missing { display: none; }
	a { color: black; text-decoration: underline; }
	a[href^="http"]::after { content: ' (' attr(href) ')'; font-size: 0.8em; color: #666; }
	.wiki-link { color: black; font-weight: 600; }
	.attachment-name { font-style: italic; }
	.attachment-name::after { content: ' (attached file)'; font-size: 0.8em; color: #666; font-style: normal; }
	ul[data-type="taskList"] { list-style: none; padding-left: 0.2em; }
	ul[data-type="taskList"] ul[data-type="taskList"] { padding-left: 1.5em; }
	ul[data-type="taskList"] > li { display: flex; align-items: baseline; gap: 0.4em; }
	ul[data-type="taskList"] > li > div { flex: 1 1 auto; }
	ul[data-type="taskList"] > li > div > p { margin: 0.1em 0; }
	ul[data-type="taskList"] > li > div > ul { margin: 0; }
	.task-box { font-family: 'Segoe UI Symbol', 'Apple Symbols', system-ui, sans-serif; font-size: 1.2em; line-height: 1; flex: 0 0 auto; }
	hr { border: none; border-top: 1px solid #ccc; margin: 1.5em 0; }
	.hljs-comment { color: #6a737d; font-style: italic; }
	.hljs-keyword, .hljs-type { color: #d73a49; }
	.hljs-string { color: #032f62; }
	.hljs-number, .hljs-literal, .hljs-attr { color: #005cc5; }
	.hljs-title, .hljs-function { color: #6f42c1; }
`;

/**
 * A page opened on its own in a browser (the desktop app's PDF export): readable on screen, a
 * button to print, and the print dialog opened once it has loaded.
 */
const STANDALONE_STYLES = `
	@media screen { body { max-width: 46rem; margin: 2rem auto; padding: 0 1rem; } }
	@media print { .note-print-actions { display: none; } }
	.note-print-actions { font-family: system-ui, sans-serif; margin-bottom: 1.5em; }
	.note-print-actions button { font: inherit; padding: 0.4em 0.9em; border: 1px solid #999; border-radius: 6px; background: #f6f6f6; cursor: pointer; }
`;
const STANDALONE_ACTIONS = `<div class="note-print-actions"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
<script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 300); });</script>`;

/** Build the standalone HTML document that gets printed. Pure, for tests. */
export function buildPrintDocument(options: {
	title: string;
	noteId: string;
	bodyHtml: string;
	/** Opened in a browser on its own (desktop app): adds a Print button and prints on load */
	standalone?: boolean;
}): string {
	const documentTitle = escapeHtml(options.title || options.noteId);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${documentTitle}</title>
<style>${PRINT_STYLES}${options.standalone ? STANDALONE_STYLES : ''}</style>
</head>
<body>
${options.standalone ? STANDALONE_ACTIONS : ''}
<header class="note-print-header">${escapeHtml(options.noteId)}</header>
<main class="note-print-body">${options.bodyHtml}</main>
</body>
</html>`;
}

/**
 * An attached file (`chronolog://attachment/<id>` link, e.g. a PDF) cannot be opened from a printed
 * page, so it prints as its filename marked "attached" instead of a dead link.
 */
export function printAttachmentLinksAsNames(root: ParentNode): void {
	root.querySelectorAll('a[href^="chronolog://attachment/"]').forEach((anchor) => {
		const label = anchor.ownerDocument.createElement('span');
		label.className = 'attachment-name';
		label.textContent = anchor.textContent ?? '';
		anchor.replaceWith(label);
	});
}

/**
 * A task item's checkbox is an `<input>` whose state lives in a DOM property that a copy of the
 * HTML loses, so each one prints as a box character from the item's `data-checked` (sprint 040-CL).
 */
export function printTaskItemsAsBoxes(root: ParentNode): void {
	root.querySelectorAll('ul[data-type="taskList"] > li').forEach((item) => {
		const checkboxLabel = Array.from(item.children).find((child) => child.tagName === 'LABEL');
		const box = item.ownerDocument.createElement('span');
		box.className = 'task-box';
		box.textContent = item.getAttribute('data-checked') === 'true' ? '☑' : '☐';
		if (checkboxLabel) checkboxLabel.replaceWith(box);
		else item.prepend(box);
	});
}

/** A copy of the editor DOM without editor-only attributes, ready to print. */
export function cleanEditorCopy(editorRoot: HTMLElement): HTMLElement {
	const copy = editorRoot.cloneNode(true) as HTMLElement;
	printAttachmentLinksAsNames(copy);
	printTaskItemsAsBoxes(copy);
	copy.querySelectorAll('[contenteditable]').forEach((element) => element.removeAttribute('contenteditable'));
	copy.querySelectorAll('.ProseMirror-trailingBreak, .ProseMirror-separator').forEach((element) => element.remove());
	copy.querySelectorAll('p.is-editor-empty').forEach((element) => element.remove());
	return copy;
}

/** Strip editor-only attributes from a copy of the editor DOM. */
export function cleanEditorHtml(editorRoot: HTMLElement): string {
	return cleanEditorCopy(editorRoot).innerHTML;
}

function waitForImages(frameDocument: Document): Promise<void> {
	const pendingImages = Array.from(frameDocument.images).filter((image) => !image.complete);
	if (pendingImages.length === 0) return Promise.resolve();
	const allLoaded = Promise.all(
		pendingImages.map(
			(image) =>
				new Promise<void>((resolve) => {
					image.addEventListener('load', () => resolve(), { once: true });
					image.addEventListener('error', () => resolve(), { once: true });
				})
		)
	).then(() => undefined);
	const timeout = new Promise<void>((resolve) => setTimeout(resolve, IMAGE_WAIT_TIMEOUT_MS));
	return Promise.race([allLoaded, timeout]);
}

/**
 * Print the rendered note in `editorRoot` (the TipTap `.tiptap` element).
 * Resolves once the print dialog has been opened.
 */
export async function printNote(options: { title: string; noteId: string; editorRoot: HTMLElement }): Promise<void> {
	document.querySelectorAll(`iframe[${PRINT_FRAME_ATTRIBUTE}]`).forEach((frame) => frame.remove());

	const frame = document.createElement('iframe');
	frame.setAttribute(PRINT_FRAME_ATTRIBUTE, '');
	frame.setAttribute('aria-hidden', 'true');
	frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
	document.body.appendChild(frame);

	const frameDocument = frame.contentDocument;
	const frameWindow = frame.contentWindow;
	if (!frameDocument || !frameWindow) throw new Error('Could not open the print frame');

	frameDocument.open();
	frameDocument.write(
		buildPrintDocument({
			title: options.title,
			noteId: options.noteId,
			bodyHtml: cleanEditorHtml(options.editorRoot)
		})
	);
	frameDocument.close();

	await waitForImages(frameDocument);

	frameWindow.focus();
	frameWindow.print();
	setTimeout(() => frame.remove(), FRAME_CLEANUP_DELAY_MS);
}
