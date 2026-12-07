/**
 * notes-polish (owner bug): deleting a todo nested in a numbered or bulleted list removes just that
 * todo; the list around it keeps its numbers and bullets. Backspace in an emptied todo, Cmd/Ctrl +
 * Backspace, and a triple-clicked todo line deleted with Backspace. Editor-level cases:
 * `src/lib/components/notes/extensions/task-list-delete.test.ts`. Each test signs up its own user.
 * Screenshots (chromium): SCREENSHOT_DIR=<dir> writes them there.
 */
import { expect, test, type Page } from '@playwright/test';
import { signInAsFreshUser } from './fresh-user';
import { editor } from './notes-helpers';

const NOTE = '# Plan\n\n1. one\n2. two\n   - [ ] alpha\n   - [ ] beta\n3. three\n\n- topic\n  - [ ] gamma\n- next';

async function openSeededNote(page: Page): Promise<string> {
	const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const { contractId, noteId } = await page.evaluate(
		async ({ suffix, content }) => {
			const post = async (url: string, body: unknown) => {
				const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
				if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
				return response.json();
			};
			const clientId = (await post('/api/clients', { name: `Todo ${suffix}`, shortCode: `T${suffix.slice(-4).toUpperCase()}` })).client.id;
			const contractId = (await post('/api/contracts', { clientId, name: `Lists ${suffix}`, isActive: true })).contract.id;
			const noteId = (await post('/api/notes', { contractId, title: 'Plan', content })).note.id;
			return { contractId, noteId };
		},
		{ suffix, content: NOTE }
	);
	await page.goto(`/notes/${contractId}/${noteId}`);
	await expect(editor(page)).toContainText('alpha');
	await page.waitForLoadState('networkidle');
	return noteId;
}

/**
 * The editor's own view of the caret: its line's text and whether text is selected. Keys the
 * browser handles natively (deleting a character, Cmd+Backspace, a triple-click) reach ProseMirror
 * through DOM observation a moment later; Playwright presses the next key sooner than a person, so
 * each test waits for the editor to catch up before the key under test.
 */
const caretState = (page: Page) =>
	page.evaluate(() => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- TipTap puts the editor on its DOM node
		const { selection } = (document.querySelector('[data-note-editor-content] .tiptap') as any).editor.state;
		return { line: selection.$from.parent.textContent as string, selected: !selection.empty as boolean };
	});

/** Put the caret at the end of the line reading `text`, once the editor has it */
async function caretAtEndOf(page: Page, text: string) {
	await expect(async () => {
		await paragraph(page, text).click();
		await page.keyboard.press('End');
		expect(await caretState(page)).toEqual({ line: text, selected: false });
	}).toPass({ timeout: 10000 });
}

/** Press `key`, then wait until the editor's caret line reads `line` */
async function pressThen(page: Page, key: string, line: string) {
	await page.keyboard.press(key);
	await expect.poll(() => caretState(page)).toEqual({ line, selected: false });
}

const paragraph = (page: Page, text: string) => editor(page).locator('p', { hasText: new RegExp(`^${text}$`) });

/** The note's saved markdown once it no longer contains `gone` */
async function savedWithout(page: Page, noteId: string, gone: string): Promise<string> {
	const read = () => page.evaluate(async (id) => (await (await fetch(`/api/notes/${id}`)).json()).note.content as string, noteId);
	await expect.poll(read, { timeout: 10000 }).not.toContain(gone);
	return read();
}

async function expectListsIntact(page: Page) {
	await expect(editor(page).locator('ol > li')).toHaveCount(3);
	await expect(editor(page).locator(':scope > ul:not([data-type]) > li')).toHaveCount(2);
}

async function screenshot(page: Page, browserName: string, name: string) {
	if (browserName === 'chromium' && process.env.SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png`, clip: { x: 0, y: 0, width: 1280, height: 520 } });
}

test.use({ viewport: { width: 1280, height: 800 } });

test('Backspace in an emptied nested todo removes it and keeps the numbers', async ({ page, baseURL, browserName }) => {
	await signInAsFreshUser(page, baseURL, 'qa-todo-backspace');
	const noteId = await openSeededNote(page);
	await caretAtEndOf(page, 'beta');
	for (const line of ['bet', 'be', 'b', '']) await pressThen(page, 'Backspace', line);
	await screenshot(page, browserName, 'todo-delete-1-emptied');
	await page.keyboard.press('Backspace');
	await expectListsIntact(page);
	await expect(editor(page).locator('ul[data-type="taskList"] > li')).toHaveCount(2);
	await screenshot(page, browserName, 'todo-delete-2-removed');
	// The caret is at the end of the todo above: typing goes there
	await page.keyboard.type('!');
	await expect(paragraph(page, 'alpha!')).toBeVisible();
	const saved = await savedWithout(page, noteId, 'beta');
	expect(saved).toContain('1. one\n2. two\n   - [ ] alpha!\n3. three');
});

test('Cmd/Ctrl + Backspace in the only todo under a bullet removes it and its task list', async ({ page, baseURL }) => {
	await signInAsFreshUser(page, baseURL, 'qa-todo-mod-backspace');
	const noteId = await openSeededNote(page);
	await caretAtEndOf(page, 'gamma');
	await pressThen(page, 'ControlOrMeta+Backspace', '');
	await page.keyboard.press('ControlOrMeta+Backspace');
	await expectListsIntact(page);
	await expect(editor(page).locator('li ul[data-type="taskList"]')).toHaveCount(1);
	const saved = await savedWithout(page, noteId, 'gamma');
	expect(saved).toContain('- topic\n- next');
});

test('a triple-clicked todo line deleted with Backspace goes, the list stays', async ({ page, baseURL }) => {
	await signInAsFreshUser(page, baseURL, 'qa-todo-select');
	const noteId = await openSeededNote(page);
	// The editor is ready; a click on another line, so ProseMirror does not count it into the triple
	await caretAtEndOf(page, 'next');
	await expect(async () => {
		await paragraph(page, 'alpha').click({ clickCount: 3 });
		expect(await caretState(page)).toEqual({ line: 'alpha', selected: true });
	}).toPass({ timeout: 10000 });
	await page.keyboard.press('Backspace');
	// Empty or gone, the todo never takes the numbered items with it
	await expectListsIntact(page);
	if ((await editor(page).locator('ul[data-type="taskList"] > li').count()) === 3) {
		await expect.poll(() => caretState(page)).toEqual({ line: '', selected: false });
		await page.keyboard.press('Backspace');
	}
	await expectListsIntact(page);
	await expect(editor(page).locator('ul[data-type="taskList"] > li')).toHaveCount(2);
	const saved = await savedWithout(page, noteId, 'alpha');
	expect(saved).toContain('1. one\n2. two\n   - [ ] beta\n3. three');
});
