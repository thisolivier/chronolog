// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { inlineBlobImages, printNoteInSystemBrowser } from './note-print-desktop';

type TauriWindow = Window & { __TAURI__?: { core: { invoke: ReturnType<typeof vi.fn> } } };

afterEach(() => {
	delete (window as TauriWindow).__TAURI__;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function stubBlobFetch() {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) =>
			url === 'blob:http://app/ok'
				? new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } })
				: new Response(null, { status: 404 })
		)
	);
}

function editorRoot(html: string): HTMLElement {
	const root = document.createElement('div');
	root.className = 'tiptap';
	root.innerHTML = html;
	return root;
}

describe('inlineBlobImages', () => {
	it('turns readable blob images into data URLs and drops unreadable ones', async () => {
		stubBlobFetch();
		const root = editorRoot('<p><img src="blob:http://app/ok" alt="a"><img src="blob:http://app/gone"><img src="https://example.com/x.png"></p>');
		await inlineBlobImages(root);
		const sources = Array.from(root.querySelectorAll('img')).map((image) => image.getAttribute('src'));
		expect(sources).toEqual(['data:image/png;base64,AQID', 'https://example.com/x.png']);
	});
});

describe('printNoteInSystemBrowser', () => {
	it('does nothing outside the desktop shell', async () => {
		expect(await printNoteInSystemBrowser({ title: 'T', noteId: 'N1', editorRoot: editorRoot('<p>x</p>') })).toBe(false);
	});

	it('hands the shell a standalone page with the images inlined', async () => {
		stubBlobFetch();
		const invoke = vi.fn().mockResolvedValue(undefined);
		(window as TauriWindow).__TAURI__ = { core: { invoke } };
		const root = editorRoot('<p contenteditable="true">Hello <img src="blob:http://app/ok"></p>');
		expect(await printNoteInSystemBrowser({ title: 'Weekly: review', noteId: 'N1', editorRoot: root })).toBe(true);
		const [command, payload] = invoke.mock.calls[0];
		expect(command).toBe('open_print_page');
		expect(payload.fileName).toBe('Weekly- review');
		expect(payload.html).toContain('<title>Weekly: review</title>');
		expect(payload.html).toContain('src="data:image/png;base64,AQID"');
		expect(payload.html).toContain('window.print()');
		expect(payload.html).not.toContain('blob:');
		expect(payload.html).not.toContain('contenteditable');
		// The editor itself is untouched
		expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:http://app/ok');
	});

	it('resolves false when the shell refuses, so the page prints instead', async () => {
		const invoke = vi.fn().mockRejectedValue('not allowed');
		(window as TauriWindow).__TAURI__ = { core: { invoke } };
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		expect(await printNoteInSystemBrowser({ title: 'T', noteId: 'N1', editorRoot: editorRoot('<p>x</p>') })).toBe(false);
	});
});
