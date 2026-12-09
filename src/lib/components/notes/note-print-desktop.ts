/**
 * PDF export in the desktop app. WKWebView ignores `window.print()`, so the note's print document
 * is handed to the shell, which opens it in the default browser; the page prints itself there.
 * The browser has no Chronolog session, so the document carries everything: images are inlined
 * as `data:` URLs (in the app they are `blob:` URLs, which only this page can read).
 */
import { isDesktopShell, openPrintPageInSystemBrowser } from '#lib/desktop/bridge.ts';
import { buildPrintDocument, cleanEditorCopy } from './note-print';
import { sanitizeFilename } from './note-export';

function blobToDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

/** Replace `blob:` image sources under `root` with `data:` URLs; an image that cannot be read is removed */
export async function inlineBlobImages(root: ParentNode): Promise<void> {
	const images = Array.from(root.querySelectorAll<HTMLImageElement>('img[src^="blob:"]'));
	await Promise.all(
		images.map(async (image) => {
			try {
				const response = await fetch(image.getAttribute('src') as string);
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				image.setAttribute('src', await blobToDataUrl(await response.blob()));
			} catch {
				image.remove();
			}
		})
	);
}

/**
 * Inside the desktop shell, open the note's print page in the default browser. Resolves false
 * outside the shell or when the shell cannot (an older app build): print in the page instead.
 */
export async function printNoteInSystemBrowser(options: {
	title: string;
	noteId: string;
	editorRoot: HTMLElement;
}): Promise<boolean> {
	if (!isDesktopShell()) return false;
	const copy = cleanEditorCopy(options.editorRoot);
	await inlineBlobImages(copy);
	const html = buildPrintDocument({ title: options.title, noteId: options.noteId, bodyHtml: copy.innerHTML, standalone: true });
	return openPrintPageInSystemBrowser(sanitizeFilename(options.title || options.noteId), html);
}
