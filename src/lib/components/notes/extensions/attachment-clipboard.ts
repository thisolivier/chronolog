import { Extension } from '@tiptap/core';
import { DOMSerializer, type Node as ProseMirrorNode, type Slice } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { chronologUrlForBlobUrl, parseChronologUrl } from './attachment-resolver.js';

/**
 * Copying and pasting attachment images (images whose document `src` is
 * `chronolog://attachment/<id>`, shown through a `blob:` URL by `AttachmentImage`).
 *
 * - Copy: the clipboard HTML carries each image as a PNG `data:` URL (so Mail, Pages, Docs and the
 *   like receive the picture) plus `data-chronolog-src`, which `AttachmentImage` parses back, so a
 *   paste into another note refers to the same attachment. Cmd/Ctrl+C on a single selected image
 *   writes `image/png` (with that HTML) through the Clipboard API instead, for apps that only take
 *   image files (Slack, Messages, Preview).
 * - Paste: a native "Copy Image" of a note image brings the PNG file and `<img src="blob:…">`. The
 *   blob URL is mapped back to its `chronolog://` source (an unknown `blob:` image is dropped: it
 *   dies with the page that made it), and the file is not uploaded again when the HTML already
 *   holds an attachment image. Other pasted files are uploaded through `onPasteFiles`, as the
 *   FileHandler extension did.
 */

export interface AttachmentClipboardOptions {
	allowedMimeTypes: string[];
	onPasteFiles: ((files: File[]) => void) | null;
}

/** Larger images are copied by reference only (encoding them would stall the copy) */
const MAX_CLIPBOARD_IMAGE_PIXELS = 25_000_000;

/** The attachment source of a pasted or rendered `<img>`: `data-chronolog-src`, else a `chronolog://` src */
export function chronologSourceOf(element: Element): string | null {
	const marked = element.getAttribute('data-chronolog-src');
	if (marked && parseChronologUrl(marked)) return marked;
	const source = element.getAttribute('src');
	return source && parseChronologUrl(source) ? source : null;
}

/** A loaded image drawn to a PNG `data:` URL, or null (not loaded, too large, or tainted) */
export function imageElementToPngDataUrl(image: HTMLImageElement): string | null {
	const width = image.naturalWidth;
	const height = image.naturalHeight;
	if (!image.complete || !width || !height || width * height > MAX_CLIPBOARD_IMAGE_PIXELS) return null;
	try {
		const canvas = image.ownerDocument.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext('2d');
		if (!context) return null;
		context.drawImage(image, 0, 0);
		const dataUrl = canvas.toDataURL('image/png');
		return dataUrl.startsWith('data:image/png') ? dataUrl : null;
	} catch {
		return null;
	}
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
	const match = /^data:([^;,]+);base64,(.*)$/.exec(dataUrl);
	if (!match) return null;
	const binary = atob(match[2]);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return new Blob([bytes], { type: match[1] });
}

/**
 * Pasted HTML with `blob:` images: a blob URL this page made for an attachment becomes its
 * `chronolog://` source; any other `blob:` image is removed (it cannot outlive its page).
 */
export function rewritePastedBlobImages(
	html: string,
	lookupChronologUrl: (blobUrl: string) => string | null = chronologUrlForBlobUrl
): string {
	if (!html.includes('blob:')) return html;
	const parsed = new DOMParser().parseFromString(html, 'text/html');
	let changed = false;
	parsed.querySelectorAll('img[src^="blob:"]').forEach((image) => {
		changed = true;
		const chronologUrl = lookupChronologUrl(image.getAttribute('src') ?? '');
		if (chronologUrl) {
			image.setAttribute('src', chronologUrl);
			image.setAttribute('data-chronolog-src', chronologUrl);
		} else {
			image.remove();
		}
	});
	return changed ? parsed.body.innerHTML : html;
}

/** Whether a slice holds an image node whose src is an attachment */
export function sliceHasAttachmentImage(slice: Slice): boolean {
	let found = false;
	slice.content.descendants((node) => {
		if (found) return false;
		if (node.type.name === 'image' && parseChronologUrl(node.attrs.src ?? '')) found = true;
		return !found;
	});
	return found;
}

function renderedImageFor(view: EditorView, chronologUrl: string): HTMLImageElement | null {
	for (const image of view.dom.querySelectorAll<HTMLImageElement>('img[data-chronolog-src]')) {
		if (image.getAttribute('data-chronolog-src') === chronologUrl && image.complete && image.naturalWidth) return image;
	}
	return null;
}

/** The clipboard's serializer: attachment images carry a PNG `data:` URL and their source */
function createClipboardSerializer(view: () => EditorView, baseSerializer: DOMSerializer): DOMSerializer {
	const baseImage = baseSerializer.nodes.image;
	return new DOMSerializer(
		{
			...baseSerializer.nodes,
			image: (node: ProseMirrorNode) => {
				const { src, alt, title } = node.attrs as { src: string | null; alt: string | null; title: string | null };
				if (!src || !parseChronologUrl(src)) return baseImage(node);
				const rendered = renderedImageFor(view(), src);
				const dataUrl = rendered ? imageElementToPngDataUrl(rendered) : null;
				const attributes: Record<string, string> = { src: dataUrl ?? src, 'data-chronolog-src': src };
				if (alt) attributes.alt = alt;
				if (title) attributes.title = title;
				return ['img', attributes];
			}
		},
		baseSerializer.marks
	);
}

/**
 * Cmd/Ctrl+C with one attachment image selected: write it as `image/png` plus the clipboard HTML
 * through the Clipboard API, in place of the native copy. Returns false (and the native copy runs)
 * when there is no PNG to write or no Clipboard API.
 */
export function copySelectedImageAsPng(view: EditorView): boolean {
	const { selection } = view.state;
	if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'image') return false;
	const src = selection.node.attrs.src as string | null;
	if (!src || !parseChronologUrl(src)) return false;
	if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
	const rendered = renderedImageFor(view, src);
	const dataUrl = rendered ? imageElementToPngDataUrl(rendered) : null;
	const pngBlob = dataUrl ? dataUrlToBlob(dataUrl) : null;
	if (!pngBlob) return false;
	const { dom } = view.serializeForClipboard(selection.content());
	const htmlBlob = new Blob([dom.innerHTML], { type: 'text/html' });
	navigator.clipboard
		.write([new ClipboardItem({ 'image/png': pngBlob, 'text/html': htmlBlob })])
		.catch((error) => console.warn('Could not copy the image', error));
	return true;
}

export const AttachmentClipboard = Extension.create<AttachmentClipboardOptions>({
	name: 'attachmentClipboard',

	addOptions() {
		return { allowedMimeTypes: [], onPasteFiles: null };
	},

	addProseMirrorPlugins() {
		const editor = this.editor;
		const options = this.options;
		const clipboardSerializer = createClipboardSerializer(
			() => editor.view,
			DOMSerializer.fromSchema(editor.schema)
		);

		return [
			new Plugin({
				key: new PluginKey('attachmentClipboard'),
				props: {
					clipboardSerializer,
					transformPastedHTML: (html) => rewritePastedBlobImages(html),
					// One selected image: Cmd/Ctrl+C writes a PNG with the HTML, from the keydown. Not from
					// the copy event: Safari (and the desktop app's WKWebView) refuses the Clipboard API
					// there, and drops a write that a native copy overtakes, so the native copy is skipped.
					handleKeyDown: (view, event) => {
						const isCopyShortcut =
							(event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c';
						if (!isCopyShortcut || !copySelectedImageAsPng(view)) return false;
						event.preventDefault();
						return true;
					},
					handlePaste: (_view, event, slice) => {
						const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
							options.allowedMimeTypes.includes(file.type)
						);
						if (files.length === 0 || !options.onPasteFiles) return false;
						// The picture of an image copied from a note: paste the reference, not a new upload
						if (sliceHasAttachmentImage(slice)) return false;
						event.preventDefault();
						options.onPasteFiles(files);
						// Keep pasted text that came with the file (e.g. cells copied from a spreadsheet);
						// an HTML copy of the same picture would only paste it twice
						const pastedText = slice.content.textBetween(0, slice.content.size, ' ').trim();
						return pastedText.length === 0;
					}
				}
			})
		];
	}
});
