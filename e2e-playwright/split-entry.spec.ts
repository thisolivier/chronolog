/**
 * Splitting a saved entry from its row in the time review: the timer split's two cards
 * (SplitEntryOverlay), one Save for both parts (`POST /api/time-entries/[id]/split`).
 * The owner's journey: start a timer, stop and save it, open the entry's Split, split it in two;
 * both rows show the right times and the day and week totals do not move. Also: Flip, Cancel,
 * a duration-only entry, offline, and a failed save kept for Retry with the same request id.
 * Screenshots go to docs/review/screenshots/split-stopped/ with UPDATE_SPRINT_SCREENSHOTS=1.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { signInAsFreshUser } from './fresh-user';
import { sprintScreenshotDirectory } from './sprint-screenshots';

const SCREENSHOTS = sprintScreenshotDirectory('split-stopped');

type Seeded = { contractId: string; otherContractId: string; noteId: string };
type SavedEntry = { id: string; date: string; startTime: string | null; endTime: string | null; durationMinutes: number; contractId: string; description: string | null };

async function open(page: Page, target: string) {
	await page.goto(target);
	await page.waitForLoadState('networkidle');
}

async function seed(page: Page, label: string): Promise<Seeded> {
	const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
	await open(page, '/');
	return page.evaluate(
		async ({ suffix, label }) => {
			const post = async (url: string, body: unknown) => {
				const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
				if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
				return response.json();
			};
			const clientId = (await post('/api/clients', { name: `Splitco ${label}`, shortCode: `E${suffix.slice(-5).toUpperCase()}` })).client.id;
			const contractId = (await post('/api/contracts', { clientId, name: `Hungryroot ${suffix}`, isActive: true })).contract.id;
			const otherContractId = (await post('/api/contracts', { clientId, name: `Rank Group ${suffix}`, isActive: true })).contract.id;
			const noteId = (await post('/api/notes', { contractId, title: `Roles ${suffix}`, content: `# Roles ${suffix}` })).note.id;
			return { contractId, otherContractId, noteId };
		},
		{ suffix, label }
	);
}

/** A server timer on `contractId` started `minutesAgo` minutes ago (local clock), with a description */
async function startTimer(page: Page, contractId: string, minutesAgo: number, description: string) {
	await page.evaluate(
		async ({ contractId, minutesAgo, description }) => {
			const start = new Date(Date.now() - minutesAgo * 60_000);
			const pad = (value: number) => String(value).padStart(2, '0');
			const date = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
			const startTime = `${pad(start.getHours())}:${pad(start.getMinutes())}:00`;
			const response = await fetch('/api/timer/start', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ contractId, date, startTime, confirmed: true })
			});
			if (!response.ok) throw new Error(`start: ${response.status} ${await response.text()}`);
			const timer = await response.json();
			await fetch(`/api/time-entries/${timer.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description }) });
		},
		{ contractId, minutesAgo, description }
	);
}

/** Saved entries from yesterday to tomorrow for this fresh user */
async function savedEntries(page: Page): Promise<SavedEntry[]> {
	return page.evaluate(async () => {
		const day = (offset: number) => {
			const moment = new Date(Date.now() + offset * 86_400_000);
			return `${moment.getFullYear()}-${String(moment.getMonth() + 1).padStart(2, '0')}-${String(moment.getDate()).padStart(2, '0')}`;
		};
		const body = await (await fetch(`/api/time-entries?from=${day(-1)}&to=${day(1)}`)).json();
		return (body.entries as (SavedEntry & { isDraft?: boolean })[]).filter((entry) => !entry.isDraft);
	});
}

async function createEntry(page: Page, fields: Record<string, unknown>): Promise<string> {
	return page.evaluate(async (fields) => {
		const moment = new Date();
		const date = `${moment.getFullYear()}-${String(moment.getMonth() + 1).padStart(2, '0')}-${String(moment.getDate()).padStart(2, '0')}`;
		const response = await fetch('/api/time-entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, ...fields }) });
		if (!response.ok) throw new Error(`create: ${response.status} ${await response.text()}`);
		return (await response.json()).entry.id as string;
	}, fields);
}

const widget = (page: Page) => page.getByTestId('timer-widget-sidebar');
const overlay = (page: Page) => page.getByTestId('split-entry-overlay');
const leftCard = (page: Page) => page.getByTestId('split-card-left');
const rightCard = (page: Page) => page.getByTestId('split-card-right');
const card = (page: Page, entryId: string) => page.locator(`[data-testid="time-entry-card"][data-entry-id="${entryId}"]`);
const clockOf = (time: string | null) => (time ?? '').slice(0, 5);
/** As the app's formatMinutes: `1h 5m`, `1h`, `45m` */
const durationText = (minutes: number) =>
	[Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h` : '', minutes % 60 ? `${minutes % 60}m` : ''].filter(Boolean).join(' ');

async function openEntrySplit(page: Page, entryId: string): Promise<Locator> {
	const row = card(page, entryId);
	await row.hover();
	const splitButton = row.getByTestId('entry-split-button');
	await expect(splitButton).toBeEnabled();
	await splitButton.click();
	await expect(overlay(page)).toBeVisible();
	await expect(leftCard(page).locator('#split-left-contract')).toBeEnabled();
	return row;
}

test.describe('split a saved entry (desktop)', () => {
	test.use({ viewport: { width: 1280, height: 860 } });

	test('stop and save a timer, then split the entry: both parts saved, totals unchanged', async ({ page, baseURL }) => {
		await signInAsFreshUser(page, baseURL, 'split-entry');
		const data = await seed(page, 'SE');
		// Another entry the same day, so the totals are not just this one entry
		await createEntry(page, { contractId: data.otherContractId, durationMinutes: 20, description: 'Standup' });
		const description = `Roles and permissions [[${data.noteId}]]`;
		await startTimer(page, data.contractId, 90, description);
		await open(page, '/time');

		// Stop and save from the sidebar widget
		await widget(page).getByRole('button', { name: 'Stop', exact: true }).click();
		await expect(widget(page).getByTestId('timer-completion-form')).toBeVisible();
		await widget(page).getByRole('button', { name: 'Save', exact: true }).click();
		await expect(widget(page).getByRole('button', { name: 'Start Timer' })).toBeVisible();

		const [saved] = (await savedEntries(page)).filter((entry) => entry.description === description);
		expect(saved.startTime && saved.endTime).toBeTruthy();
		const row = card(page, saved.id);
		await expect(row).toBeVisible();
		const weekTotalBefore = (await page.getByTestId('week-total').innerText()).trim();
		const dayTotal = row.locator('xpath=ancestor::section[1]').getByTestId('day-total');
		const dayTotalBefore = (await dayTotal.innerText()).trim();

		await openEntrySplit(page, saved.id);
		// The left card holds the entry; the right starts on the same contract, no description
		await expect(leftCard(page).getByTestId('split-left-from')).toHaveValue(clockOf(saved.startTime));
		await expect(rightCard(page).getByTestId('split-right-to')).toHaveValue(clockOf(saved.endTime));
		await expect(leftCard(page).locator('#split-left-description')).toHaveValue(description);
		await expect(rightCard(page).locator('#split-right-contract')).toHaveValue(data.contractId);
		await expect(rightCard(page).locator('#split-right-description')).toHaveValue('');

		// Cut 30 minutes after the start; the second part goes to the other contract
		const boundaryClock = await page.evaluate((startTime) => {
			const [hours, minutes] = startTime.split(':').map(Number);
			const moment = new Date(2000, 0, 1, hours, minutes + 30);
			return `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`;
		}, saved.startTime!);
		await leftCard(page).getByTestId('split-left-to').fill(boundaryClock);
		await expect(rightCard(page).getByTestId('split-right-from')).toHaveValue(boundaryClock);
		await expect(leftCard(page).getByTestId('split-left-duration')).toHaveValue('30m');
		await expect(rightCard(page).getByTestId('split-right-duration')).toHaveValue(durationText(saved.durationMinutes - 30));
		await rightCard(page).locator('#split-right-contract').selectOption(data.otherContractId);
		await rightCard(page).locator('#split-right-description').fill('Write-up');
		await page.screenshot({ path: path.join(SCREENSHOTS, '01-split-entry-overlay.png') });
		await overlay(page).getByTestId('split-entry-save').click();
		await expect(overlay(page)).toHaveCount(0);

		// Two rows: the entry (same id) up to the boundary, a new one from it to the old end
		const parts = (await savedEntries(page)).filter((entry) => entry.id === saved.id || entry.description === 'Write-up');
		expect(parts).toHaveLength(2);
		const first = parts.find((entry) => entry.id === saved.id)!;
		const second = parts.find((entry) => entry.id !== saved.id)!;
		expect(first).toMatchObject({ startTime: saved.startTime, durationMinutes: 30, contractId: data.contractId, description });
		expect(clockOf(first.endTime)).toBe(boundaryClock);
		expect(clockOf(second.startTime)).toBe(boundaryClock);
		expect(second).toMatchObject({ endTime: saved.endTime, durationMinutes: saved.durationMinutes - 30, contractId: data.otherContractId });

		await expect(card(page, first.id).getByTestId('entry-time-range')).toContainText(boundaryClock);
		await expect(card(page, second.id).getByTestId('entry-time-range')).toContainText(boundaryClock);
		await expect(card(page, second.id).getByTestId('entry-time-range')).toContainText(clockOf(saved.endTime));
		await expect(card(page, second.id).getByTestId('entry-contract-name')).toContainText('Rank Group');
		await expect(page.getByTestId('week-total')).toHaveText(weekTotalBefore);
		await expect(dayTotal).toHaveText(dayTotalBefore);
		await page.screenshot({ path: path.join(SCREENSHOTS, '02-after-split.png') });
	});

	test('Flip swaps the content, Cancel writes nothing', async ({ page, baseURL }) => {
		await signInAsFreshUser(page, baseURL, 'split-entry-flip');
		const data = await seed(page, 'SF');
		const entryId = await createEntry(page, { contractId: data.contractId, startTime: '09:00', endTime: '10:00', durationMinutes: 60, description: 'Morning block' });
		await open(page, '/time');
		await openEntrySplit(page, entryId);
		await expect(leftCard(page).getByTestId('split-left-to')).toHaveValue('09:30');
		await page.getByRole('button', { name: 'Flip' }).click();
		await expect(rightCard(page).locator('#split-right-description')).toHaveValue('Morning block');
		await expect(leftCard(page).locator('#split-left-description')).toHaveValue('');
		await expect(leftCard(page).getByTestId('split-left-to')).toHaveValue('09:30');
		await overlay(page).getByTestId('split-cancel').click();
		await expect(overlay(page)).toHaveCount(0);
		// Escape cancels too
		await openEntrySplit(page, entryId);
		await page.keyboard.press('Escape');
		await expect(overlay(page)).toHaveCount(0);
		const entries = await savedEntries(page);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ id: entryId, startTime: '09:00:00', endTime: '10:00:00', durationMinutes: 60, description: 'Morning block' });
	});

	test('a failed save keeps the cards; Retry sends the same request id and splits once', async ({ page, baseURL }) => {
		await signInAsFreshUser(page, baseURL, 'split-entry-retry');
		const data = await seed(page, 'SR');
		const entryId = await createEntry(page, { contractId: data.contractId, startTime: '14:00', endTime: '15:00', durationMinutes: 60, description: 'Afternoon' });
		await open(page, '/time');
		await openEntrySplit(page, entryId);
		const requestIds: string[] = [];
		let failNext = true;
		await page.route(`**/api/time-entries/${entryId}/split`, async (route) => {
			requestIds.push(JSON.parse(route.request().postData() ?? '{}').clientRequestId);
			if (failNext) {
				failNext = false;
				// The server did it, but the answer is an error (a 502 or no answer would mark the app
				// offline, where Split waits for the connection instead)
				await route.fetch();
				await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Internal error' }) });
				return;
			}
			await route.continue();
		});
		await rightCard(page).locator('#split-right-description').fill('Second half');
		await overlay(page).getByTestId('split-entry-save').click();
		await expect(overlay(page).getByTestId('split-entry-error')).toBeVisible();
		await expect(overlay(page).getByTestId('split-entry-save')).toHaveText('Retry');
		await overlay(page).getByTestId('split-entry-save').click();
		await expect(overlay(page)).toHaveCount(0);
		expect(requestIds).toHaveLength(2);
		expect(requestIds[0]).toBe(requestIds[1]);
		const entries = await savedEntries(page);
		expect(entries).toHaveLength(2);
		expect(entries.reduce((total, entry) => total + entry.durationMinutes, 0)).toBe(60);
	});

	test('Split is disabled for a duration-only entry and offline', async ({ page, baseURL, context }) => {
		await signInAsFreshUser(page, baseURL, 'split-entry-disabled');
		const data = await seed(page, 'SD');
		const durationOnly = await createEntry(page, { contractId: data.contractId, durationMinutes: 45, description: 'No range' });
		const ranged = await createEntry(page, { contractId: data.contractId, startTime: '11:00', endTime: '12:00', durationMinutes: 60 });
		await open(page, '/time');
		const durationOnlyButton = card(page, durationOnly).getByTestId('entry-split-button');
		await expect(durationOnlyButton).toBeDisabled();
		await expect(durationOnlyButton).toHaveAttribute('title', 'Give this entry a From and To time to split it');
		const rangedButton = card(page, ranged).getByTestId('entry-split-button');
		await expect(rangedButton).toBeEnabled();
		await context.setOffline(true);
		await expect(rangedButton).toBeDisabled();
		await expect(rangedButton).toHaveAttribute('title', 'Split time is not available offline');
		await context.setOffline(false);
		await expect(rangedButton).toBeEnabled();
	});
});

test('no Split on a phone layout', async ({ page, baseURL }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await signInAsFreshUser(page, baseURL, 'split-entry-phone');
	const data = await seed(page, 'SP');
	const entryId = await createEntry(page, { contractId: data.contractId, startTime: '09:00', endTime: '10:00', durationMinutes: 60 });
	await open(page, '/time');
	await expect(card(page, entryId)).toBeVisible();
	await expect(card(page, entryId).getByTestId('entry-split-button')).toHaveCount(0);
});
