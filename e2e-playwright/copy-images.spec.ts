/**
 * Copying note images (owner report 2026-12: "copying images doesn't work from notes"). Own user per
 * test. A selected image copied with Cmd/Ctrl+C pastes into another note as the same attachment and
 * (Chromium, where the test can read the clipboard) is on the clipboard as a PNG; text with an image
 * copies both; a native "Copy Image" of a note image (the PNG file plus `<img src="blob:…">`) pastes
 * one image that still shows after a reload, with no dead blob URL saved and no second upload.
 */
import { test, expect, type Page } from '@playwright/test';
import { editor } from './notes-helpers';
import { signInAsFreshUser } from './fresh-user';

/** A 2×2 red PNG */
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==';

type Seeded = { contractId: string; sourceId: string; targetId: string; attachmentId: string };

/** A client, a contract, a source note holding an uploaded image, and an empty target note */
async function seedNotes(page: Page, suffix: string): Promise<Seeded> {
	return page.evaluate(
		async ({ suffix, png }) => {
			const post = async (url: string, body: unknown) =>
				(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
			const client = await post('/api/clients', { name: `Copy ${suffix}`, shortCode: `CI${suffix.slice(-2).toUpperCase()}` });
			const contract = await post('/api/contracts', { clientId: client.client.id, name: `Images ${suffix}`, isActive: true });
			const contractId = (contract.contract ?? contract).id as string;
			const sourceId = (await post('/api/notes', { contractId, content: `# Source ${suffix}\n\nPlaceholder` })).note.id as string;
			const form = new FormData();
			form.append('file', new Blob([Uint8Array.from(atob(png), (character) => character.charCodeAt(0))], { type: 'image/png' }), 'red.png');
			const upload = await (await fetch(`/api/notes/${sourceId}/attachments`, { method: 'POST', body: form })).json();
			const attachmentId = upload.attachment.id as string;
			await fetch(`/api/notes/${sourceId}`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content: `# Source ${suffix}\n\nBefore ![red.png](chronolog://attachment/${attachmentId}) after` })
			});
			const targetId = (await post('/api/notes', { contractId, content: `# Target ${suffix}\n\nPaste here:` })).note.id as string;
			return { contractId, sourceId, targetId, attachmentId };
		},
		{ suffix, png: PNG_BASE64 }
	);
}

const savedContent = (page: Page, noteId: string) =>
	page.evaluate(async (id) => (await (await fetch(`/api/notes/${id}`)).json()).note.content as string, noteId);

const attachmentCount = (page: Page, noteId: string) =>
	page.evaluate(async (id) => {
		const body = await (await fetch(`/api/notes/${id}/attachments`)).json();
		return (Array.isArray(body) ? body : body.attachments).length as number;
	}, noteId);

async function openNote(page: Page, seeded: Seeded, noteId: string) {
	await page.goto(`/notes/${seeded.contractId}/${noteId}`);
	await expect(editor(page)).toBeVisible();
}

/** Put the caret at the end of the last paragraph (checked: the editor may still be settling its caret) */
async function caretAtEnd(page: Page) {
	const lastParagraph = editor(page).locator('p').last();
	await expect(async () => {
		const box = (await lastParagraph.boundingBox())!;
		await lastParagraph.click({ position: { x: box.width - 4, y: box.height / 2 } });
		await page.keyboard.press('End');
		const caretInLastParagraph = await page.evaluate(() => {
			const paragraphs = document.querySelectorAll('[data-note-editor-content] .tiptap p');
			const anchor = window.getSelection()?.anchorNode;
			return !!anchor && paragraphs[paragraphs.length - 1].contains(anchor);
		});
		expect(caretInLastParagraph).toBe(true);
	}).toPass({ timeout: 10000 });
	// ProseMirror takes a DOM caret moved by a click and the native End key from the browser's
	// asynchronous selectionchange; a paste sent at once would still go to its previous selection
	await page.waitForTimeout(300);
}

async function expectSaved(page: Page) {
	await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 10000 });
}

// In order, in one worker: Playwright's WebKit on macOS copies to the system pasteboard, which
// parallel tests would share
test.describe.configure({ mode: 'default' });

test.beforeEach(async ({ page, baseURL }) => {
	await signInAsFreshUser(page, baseURL, 'copyimg');
	await page.goto('/');
});

test('a selected image copied with Cmd/Ctrl+C pastes into another note as the same attachment', async ({ page, context, browserName }) => {
	if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	const seeded = await seedNotes(page, Date.now().toString(36));
	await openNote(page, seeded, seeded.sourceId);
	const image = editor(page).locator('img[data-chronolog-src]');
	await expect(image).toHaveAttribute('src', /^blob:/);
	await image.click();
	await page.keyboard.press('ControlOrMeta+c');

	if (browserName === 'chromium') {
		// The picture itself is on the clipboard, for apps that only take image files
		await expect
			.poll(() =>
				page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => [...item.types]).sort().join(','))
			)
			.toBe('image/png,text/html');
	}

	await openNote(page, seeded, seeded.targetId);
	await caretAtEnd(page);
	await page.keyboard.press('ControlOrMeta+v');
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveCount(1);
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveAttribute('src', /^blob:/);
	await expectSaved(page);
	expect(await savedContent(page, seeded.targetId)).toContain(`Paste here:![red.png](chronolog://attachment/${seeded.attachmentId})`);
	expect(await attachmentCount(page, seeded.targetId)).toBe(0);
});

test('text copied with an image pastes both into another note', async ({ page }) => {
	const seeded = await seedNotes(page, Date.now().toString(36));
	await openNote(page, seeded, seeded.sourceId);
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveAttribute('src', /^blob:/);
	await editor(page).locator('p').last().click();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('ControlOrMeta+c');

	await openNote(page, seeded, seeded.targetId);
	await caretAtEnd(page);
	await page.keyboard.press('Enter');
	await page.keyboard.press('ControlOrMeta+v');
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveCount(1);
	await expectSaved(page);
	const content = await savedContent(page, seeded.targetId);
	expect(content).toContain(`Before ![red.png](chronolog://attachment/${seeded.attachmentId}) after`);
	expect(content).not.toContain('data:image');
});

test('a native "Copy Image" pasted into a note gives one image that survives a reload', async ({ page }) => {
	const seeded = await seedNotes(page, Date.now().toString(36));
	await openNote(page, seeded, seeded.sourceId);
	const image = editor(page).locator('img[data-chronolog-src]');
	await expect(image).toHaveAttribute('src', /^blob:/);
	const blobSource = (await image.getAttribute('src')) as string;
	await caretAtEnd(page);

	// What the browser's image context menu puts on the clipboard: the picture and an <img> of its URL
	await page.evaluate(
		({ blobSource, png }) => {
			const transfer = new DataTransfer();
			transfer.setData('text/html', `<meta charset="utf-8"><img src="${blobSource}" alt="red.png"/>`);
			transfer.items.add(new File([Uint8Array.from(atob(png), (character) => character.charCodeAt(0))], 'image.png', { type: 'image/png' }));
			document
				.querySelector('[data-note-editor-content] .tiptap')!
				.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
		},
		{ blobSource, png: PNG_BASE64 }
	);
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveCount(2);
	await expectSaved(page);
	const content = await savedContent(page, seeded.sourceId);
	expect(content).not.toContain('blob:');
	expect(content.match(/chronolog:\/\/attachment\//g)).toHaveLength(2);
	expect(await attachmentCount(page, seeded.sourceId)).toBe(1);

	await page.reload();
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveCount(2);
	for (const pasted of await editor(page).locator('img[data-chronolog-src]').all()) {
		await expect(pasted).toHaveAttribute('src', /^blob:/);
		await expect.poll(() => pasted.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(2);
	}
});
