// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from 'tiptap-markdown';
import { Slice } from '@tiptap/pm/model';
import { AttachmentImage } from './attachment-image';
import {
	AttachmentClipboard,
	chronologSourceOf,
	dataUrlToBlob,
	rewritePastedBlobImages,
	sliceHasAttachmentImage
} from './attachment-clipboard';
import { revokeAllTrackedUrls } from './attachment-resolver';

const ATTACHMENT_URL = 'chronolog://attachment/550e8400-e29b-41d4-a716-446655440000';
const OTHER_ATTACHMENT_URL = 'chronolog://attachment/7df94b7c-40ce-48d5-a9a8-214c31962c33';

function makeEditor(onPasteFiles: ((files: File[]) => void) | null = null) {
	return new Editor({
		extensions: [
			StarterKit,
			Markdown,
			AttachmentImage.configure({ inline: true, allowBase64: false }),
			AttachmentClipboard.configure({ allowedMimeTypes: ['image/png'], onPasteFiles })
		],
		content: `Before ![red.png](${ATTACHMENT_URL}) after`
	});
}

const markdownOf = (editor: Editor) =>
	(editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();

beforeEach(() => {
	// The node view resolves images; jsdom has no server, so every fetch is a quiet 404
	vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	revokeAllTrackedUrls();
});

describe('chronologSourceOf', () => {
	const image = (attributes: Record<string, string>) => {
		const element = document.createElement('img');
		for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
		return element;
	};

	it('prefers data-chronolog-src, then a chronolog:// src', () => {
		expect(chronologSourceOf(image({ src: 'data:image/png;base64,AAAA', 'data-chronolog-src': ATTACHMENT_URL }))).toBe(ATTACHMENT_URL);
		expect(chronologSourceOf(image({ src: ATTACHMENT_URL }))).toBe(ATTACHMENT_URL);
	});

	it('ignores other sources and malformed markers', () => {
		expect(chronologSourceOf(image({ src: 'https://example.com/a.png' }))).toBeNull();
		expect(chronologSourceOf(image({ src: 'blob:http://x/1', 'data-chronolog-src': 'chronolog://attachment/' }))).toBeNull();
	});
});

describe('dataUrlToBlob', () => {
	it('decodes a base64 data URL with its type', async () => {
		const blob = dataUrlToBlob('data:image/png;base64,iVBORw0K');
		expect(blob?.type).toBe('image/png');
		expect(Array.from(new Uint8Array(await blob!.arrayBuffer())).slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
	});

	it('refuses anything else', () => {
		expect(dataUrlToBlob('data:text/plain,hello')).toBeNull();
		expect(dataUrlToBlob('https://example.com')).toBeNull();
	});
});

describe('rewritePastedBlobImages', () => {
	const lookup = (blobUrl: string) => (blobUrl === 'blob:http://app/known' ? ATTACHMENT_URL : null);

	it('maps a known blob image back to its attachment and drops an unknown one', () => {
		const html = `<meta charset="utf-8"><p>Hi <img src="blob:http://app/known" alt="a"><img src="blob:http://app/gone"></p>`;
		const rewritten = rewritePastedBlobImages(html, lookup);
		expect(rewritten).toContain(`src="${ATTACHMENT_URL}"`);
		expect(rewritten).toContain(`data-chronolog-src="${ATTACHMENT_URL}"`);
		expect(rewritten).not.toContain('blob:');
		expect(rewritten).toContain('Hi ');
	});

	it('leaves HTML without blob images untouched', () => {
		const html = '<p data-pm-slice="1 1 []">plain <img src="https://example.com/a.png"></p>';
		expect(rewritePastedBlobImages(html, lookup)).toBe(html);
	});
});

describe('copied attachment images in the editor', () => {
	it('parse back to the attachment from data-chronolog-src, not to the data URL', () => {
		const editor = makeEditor();
		editor.commands.setContent(
			`<p>Copy: <img src="data:image/png;base64,iVBORw0K" data-chronolog-src="${OTHER_ATTACHMENT_URL}" alt="pic.png"></p>`
		);
		expect(markdownOf(editor)).toBe(`Copy: ![pic.png](${OTHER_ATTACHMENT_URL})`);
		editor.destroy();
	});

	it('serialize to the clipboard with their source (and the src as is when not loaded)', () => {
		const editor = makeEditor();
		const { dom } = editor.view.serializeForClipboard(editor.state.doc.slice(0, editor.state.doc.content.size));
		const copied = dom.querySelector('img');
		expect(copied?.getAttribute('data-chronolog-src')).toBe(ATTACHMENT_URL);
		// jsdom never loads the blob, so there is no PNG to inline
		expect(copied?.getAttribute('src')).toBe(ATTACHMENT_URL);
		expect(copied?.getAttribute('alt')).toBe('red.png');
		editor.destroy();
	});

	it('round-trip through the clipboard HTML into another editor', () => {
		const source = makeEditor();
		const { dom } = source.view.serializeForClipboard(source.state.doc.slice(0, source.state.doc.content.size));
		const target = makeEditor();
		target.commands.setContent(dom.innerHTML);
		expect(markdownOf(target)).toBe(`Before ![red.png](${ATTACHMENT_URL}) after`);
		source.destroy();
		target.destroy();
	});
});

describe('sliceHasAttachmentImage', () => {
	it('finds an attachment image in a slice', () => {
		const editor = makeEditor();
		expect(sliceHasAttachmentImage(editor.state.doc.slice(0, editor.state.doc.content.size))).toBe(true);
		expect(sliceHasAttachmentImage(Slice.empty)).toBe(false);
		editor.destroy();
	});
});

describe('pasting files', () => {
	function pasteEvent(files: File[], html: string): ClipboardEvent {
		const clipboardData = {
			files,
			types: html ? ['text/html', 'Files'] : ['Files'],
			getData: (type: string) => (type === 'text/html' ? html : '')
		};
		const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
		Object.defineProperty(event, 'clipboardData', { value: clipboardData });
		return event;
	}
	const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });

	it('a native copy of a note image (file + attachment HTML) pastes the reference and uploads nothing', () => {
		const uploads: File[][] = [];
		const editor = makeEditor((files) => uploads.push(files));
		editor.commands.setContent('<p>Target</p>');
		editor.commands.setTextSelection(editor.state.doc.content.size - 1);
		editor.view.dom.dispatchEvent(pasteEvent([png()], `<img src="${ATTACHMENT_URL}" alt="red.png">`));
		expect(uploads).toHaveLength(0);
		expect(markdownOf(editor)).toContain(`![red.png](${ATTACHMENT_URL})`);
		editor.destroy();
	});

	it('an image file with only an unknown blob image uploads the file once and inserts no dead image', () => {
		const uploads: File[][] = [];
		const editor = makeEditor((files) => uploads.push(files));
		editor.commands.setContent('<p>Target</p>');
		editor.view.dom.dispatchEvent(pasteEvent([png()], '<img src="blob:http://elsewhere/1">'));
		expect(uploads).toHaveLength(1);
		expect(markdownOf(editor)).toBe('Target');
		editor.destroy();
	});

	it('an image file alone is uploaded', () => {
		const uploads: File[][] = [];
		const editor = makeEditor((files) => uploads.push(files));
		editor.view.dom.dispatchEvent(pasteEvent([png()], ''));
		expect(uploads).toHaveLength(1);
		editor.destroy();
	});
});
