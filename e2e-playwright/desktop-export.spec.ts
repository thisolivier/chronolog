/**
 * Note exports as the desktop app runs them (owner report 2026-12: "Export to PDF and MD don't work
 * on desktop"). The Tauri shell is simulated by a `window.__TAURI__` whose `invoke` records calls.
 * Export as PDF hands the shell a standalone print page (`open_print_page`) instead of printing in
 * the page; that page, opened from a file in a browser with no Chronolog session, shows the note and
 * its image. In a plain browser Export as PDF still prints from the hidden frame and Export as
 * Markdown still downloads. (The Markdown download in the app itself is the shell's download hook,
 * src-tauri/src/export.rs, which a browser test cannot reach.) Own user per test.
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chooseNoteAction, editor } from './notes-helpers';
import { signInAsFreshUser } from './fresh-user';

/** A 2×2 red PNG */
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==';

/** A note holding a line of text and an uploaded image (no stored title, so exports use its ID) */
async function seedNoteWithImage(page: Page, suffix: string): Promise<{ noteUrl: string; noteId: string }> {
	return page.evaluate(
		async ({ suffix, png }) => {
			const post = async (url: string, body: unknown) =>
				(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
			const client = await post('/api/clients', { name: `Export ${suffix}`, shortCode: `EX${suffix.slice(-2).toUpperCase()}` });
			const contract = await post('/api/contracts', { clientId: client.client.id, name: `Exports ${suffix}`, isActive: true });
			const contractId = (contract.contract ?? contract).id as string;
			const noteId = (await post('/api/notes', { contractId, content: `# Export ${suffix}\n\nPlaceholder` })).note.id as string;
			const form = new FormData();
			form.append('file', new Blob([Uint8Array.from(atob(png), (character) => character.charCodeAt(0))], { type: 'image/png' }), 'red.png');
			const attachmentId = (await (await fetch(`/api/notes/${noteId}/attachments`, { method: 'POST', body: form })).json()).attachment.id;
			await fetch(`/api/notes/${noteId}`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content: `# Export ${suffix}\n\nThe whiteboard: ![red.png](chronolog://attachment/${attachmentId})` })
			});
			return { noteUrl: `/notes/${contractId}/${noteId}`, noteId };
		},
		{ suffix, png: PNG_BASE64 }
	);
}

async function openSeededNote(page: Page, suffix: string): Promise<string> {
	const { noteUrl, noteId } = await seedNoteWithImage(page, suffix);
	await page.goto(noteUrl);
	await expect(editor(page).locator('img[data-chronolog-src]')).toHaveAttribute('src', /^blob:/);
	return noteId;
}

test.beforeEach(async ({ page, baseURL }) => {
	await signInAsFreshUser(page, baseURL, 'export');
});

test('desktop app: Export as PDF opens a standalone print page in the browser', async ({ page, browser }, testInfo) => {
	await page.addInitScript(() => {
		const calls: Array<{ command: string; payload: Record<string, unknown> }> = [];
		(window as unknown as { __desktopCalls: typeof calls }).__desktopCalls = calls;
		(window as unknown as { __TAURI__: unknown }).__TAURI__ = {
			core: {
				invoke: async (command: string, payload: Record<string, unknown>) => {
					calls.push({ command, payload });
				}
			}
		};
	});
	await page.goto('/');
	const suffix = Date.now().toString(36);
	const noteId = await openSeededNote(page, suffix);

	await chooseNoteAction(page, 'Export as PDF');
	const printCall = async () =>
		page.evaluate(
			() =>
				(window as unknown as { __desktopCalls: Array<{ command: string; payload: { fileName: string; html: string } }> }).__desktopCalls.find(
					(call) => call.command === 'open_print_page'
				)?.payload ?? null
		);
	await expect.poll(printCall).not.toBeNull();
	const printPayload = (await printCall())!;
	expect(printPayload.fileName).toBe(noteId);
	expect(printPayload.html).toContain('The whiteboard:');
	expect(printPayload.html).toContain('src="data:image/png;base64,');
	expect(printPayload.html).not.toContain('blob:');
	// The page did not try to print itself
	await expect(page.locator('iframe[data-note-print-frame]')).toHaveCount(0);

	// Opened from a file in a browser with no session (what the shell does), it shows the note and image
	const printFile = path.join(os.tmpdir(), `chronolog-print-${testInfo.project.name}-${suffix}.html`);
	fs.writeFileSync(printFile, printPayload.html);
	const freshContext = await browser.newContext();
	const printPage = await freshContext.newPage();
	await printPage.goto(`file://${printFile}`);
	await expect(printPage.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
	await expect(printPage.locator('main')).toContainText('The whiteboard:');
	await expect.poll(() => printPage.locator('main img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(2);
	await freshContext.close();
	fs.unlinkSync(printFile);
});

test('browser: Export as PDF still prints in the page and Export as Markdown downloads', async ({ page }) => {
	await page.goto('/');
	const noteId = await openSeededNote(page, Date.now().toString(36));

	await chooseNoteAction(page, 'Export as PDF');
	await expect(page.locator('iframe[data-note-print-frame]')).toHaveCount(1);

	const downloadPromise = page.waitForEvent('download');
	await chooseNoteAction(page, 'Export as Markdown');
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toBe(`${noteId}.md`);
	const downloaded = fs.readFileSync(await download.path(), 'utf8');
	expect(downloaded).toContain('The whiteboard: ![red.png](chronolog://attachment/');
});
