/**
 * Contract icons (stored `contracts.pattern_index`): Settings → the contract → Edit Contract shows
 * every motif in the client's colour; choosing one and saving stores it, and the contract's mark
 * changes in Settings and in the workspace sidebar. Screenshots (sprint-screenshots.ts;
 * UPDATE_SPRINT_SCREENSHOTS=1 writes them into docs/review/screenshots/contract-icons/): the picker
 * and the motif contact sheet with the five new motifs, chromium only.
 */
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { signInAsFreshUser } from './fresh-user';
import { sprintScreenshotDirectory } from './sprint-screenshots';
import { LEGACY_TILE_COUNT, TILE_COUNT, TILE_MOTIFS, tileMaskStyle } from '../src/lib/components/identity/tile-library';

const SCREENSHOTS = sprintScreenshotDirectory('contract-icons');

async function createContract(page: Page, label: string) {
	const shortCode = `IC${Date.now().toString(36).slice(-4).toUpperCase()}`;
	const response = await page.request.post('/api/contracts', {
		data: { name: 'Hungry root', newClient: { name: `Icons ${label}`, shortCode } }
	});
	expect(response.status(), await response.text()).toBe(201);
	const { contract, clientId } = await response.json();
	return { contractId: contract.id as string, clientId: clientId as string, patternIndex: contract.patternIndex as number };
}

test('choosing an icon in Settings stores it and the contract mark changes everywhere', async ({ page, baseURL }, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await signInAsFreshUser(page, baseURL, 'contract-icons');
	const { contractId, clientId, patternIndex } = await createContract(page, testInfo.project.name);
	const startTile = TILE_MOTIFS[patternIndex].id;
	// Pick a motif the contract does not draw yet
	const chosenTile = startTile === 'crosshatch' ? 'star' : 'crosshatch';

	await page.goto(`/admin/clients/${clientId}/contracts/${contractId}`);
	// Hydrated before the Edit button is clicked
	await page.waitForLoadState('networkidle');
	const settingsMark = page.getByRole('main').getByTestId('contract-mark').first();
	await expect(settingsMark).toHaveAttribute('data-tile', startTile);

	await page.getByTestId('edit-contract-button').click();
	const picker = page.getByTestId('tile-picker');
	await expect(picker.getByTestId('tile-picker-option')).toHaveCount(TILE_COUNT);
	// The saved motif is the checked one
	await expect(picker.getByRole('radio', { name: startTile, exact: true })).toBeChecked();
	if (testInfo.project.name === 'chromium') await picker.screenshot({ path: path.join(SCREENSHOTS, 'picker.png') });

	await picker.locator(`[data-tile="${chosenTile}"]`).click();
	await expect(picker.getByRole('radio', { name: chosenTile, exact: true })).toBeChecked();
	// Live preview in the form's own mark before saving
	await expect(page.locator('form').getByTestId('contract-mark')).toHaveAttribute('data-tile', chosenTile);
	await page.getByRole('button', { name: 'Save', exact: true }).click();

	// Saved: the form closes and the header mark shows the new tile, also after a reload
	await expect(picker).toHaveCount(0);
	await expect(settingsMark).toHaveAttribute('data-tile', chosenTile);
	await page.reload();
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('main').getByTestId('contract-mark').first()).toHaveAttribute('data-tile', chosenTile);

	// Stored server side
	const stored = await (await page.request.get(`/api/contracts/${contractId}`)).json();
	expect(stored.contract.pattern).toBe(chosenTile);

	// The workspace sidebar draws the stored tile
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const sidebarMark = page.getByTestId('sidebar-scroll').locator(`[data-contract-id="${contractId}"]`).getByTestId('contract-mark');
	await expect(sidebarMark).toHaveAttribute('data-tile', chosenTile);
});

test('arrow keys move the picker choice and Save stores it', async ({ page, baseURL }) => {
	await signInAsFreshUser(page, baseURL, 'contract-icons-keys');
	const { contractId, clientId, patternIndex } = await createContract(page, 'keys');
	await page.goto(`/admin/clients/${clientId}/contracts/${contractId}`);
	// Hydrated before the Edit button is clicked
	await page.waitForLoadState('networkidle');
	await page.getByTestId('edit-contract-button').click();
	const checked = page.getByTestId('tile-picker').getByRole('radio', { name: TILE_MOTIFS[patternIndex].id, exact: true });
	await checked.focus();
	await page.keyboard.press('ArrowRight');
	const nextTile = TILE_MOTIFS[(patternIndex + 1) % TILE_COUNT].id;
	await expect(page.getByTestId('tile-picker').getByRole('radio', { name: nextTile, exact: true })).toBeChecked();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByTestId('tile-picker')).toHaveCount(0);
	expect((await (await page.request.get(`/api/contracts/${contractId}`)).json()).contract.pattern).toBe(nextTile);
});

test('contact sheet: the five new motifs beside their library neighbours', async ({ page, baseURL }, testInfo) => {
	test.skip(testInfo.project.name !== 'chromium', 'chromium only');
	await signInAsFreshUser(page, baseURL, 'contract-icons-sheet');
	await page.goto('/');
	// Every motif at 16 px and 28 px in two client colours, plus the quiet repeat; new ones flagged
	const cells = TILE_MOTIFS.map(
		(motif, index) => `<div style="display:flex;align-items:center;gap:8px;width:300px;font:12px system-ui;color:var(--color-ink)">
			<span style="display:block;flex:none;width:16px;height:16px;border-radius:var(--radius-mark);background:var(--color-id-juniper);${tileMaskStyle(index, '16px', 'no-repeat')}"></span>
			<span style="display:block;flex:none;width:16px;height:16px;border-radius:var(--radius-mark);background:var(--color-id-rust);${tileMaskStyle(index, '16px', 'no-repeat')}"></span>
			<span style="display:block;flex:none;width:28px;height:28px;border-radius:var(--radius-mark);background:var(--color-id-juniper);${tileMaskStyle(index, '28px', 'no-repeat')}"></span>
			<span style="display:block;flex:none;width:28px;height:28px;border-radius:var(--radius-mark);background:var(--color-id-rust);${tileMaskStyle(index, '28px', 'no-repeat')}"></span>
			<span style="display:block;flex:none;width:72px;height:16px;opacity:var(--opacity-tile-repeat);background:var(--color-id-juniper);${tileMaskStyle(index, '16px', 'repeat-x')}"></span>
			<span>${index} ${motif.id}${index >= LEGACY_TILE_COUNT ? ' (new)' : ''}</span></div>`
	).join('');
	await page.evaluate((html) => {
		document.body.innerHTML = `<div id="contact-sheet" style="display:flex;flex-wrap:wrap;gap:12px 16px;padding:16px;width:960px;background:var(--color-canvas)">${html}</div>`;
	}, cells);
	await page.waitForTimeout(300);
	await page.locator('#contact-sheet').screenshot({ path: path.join(SCREENSHOTS, 'contact-sheet-all-motifs.png') });
});
