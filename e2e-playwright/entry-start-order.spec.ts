/**
 * Owner request 2026-12-07 (fresh user): overriding a ranged entry with a total keeps its start, so
 * it keeps its slot in the day and shows one time ("11:00"); a total added in the UI shows the time
 * it was made; and none of this makes a timer look running (no header indicator, no timer status).
 */
import { test, expect, type Page } from '@playwright/test';
import { signInAsFreshUser } from './fresh-user';

type Seeded = { today: string; contractLabel: string };

async function seed(page: Page): Promise<Seeded> {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	return page.evaluate(async () => {
		const post = async (url: string, body: unknown) => {
			const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
			if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
			return response.json();
		};
		const now = new Date();
		const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
		const clientId = (await post('/api/clients', { name: 'Order Co', shortCode: 'ORD', colorIndex: 2 })).client.id;
		const contractId = (await post('/api/contracts', { clientId, name: 'Ordering', isActive: true })).contract.id;
		for (const [startTime, endTime, description] of [
			['09:00', '10:00', 'Alpha range'],
			['11:00', '12:00', 'Bravo range'],
			['13:00', '14:00', 'Charlie range']
		]) {
			await post('/api/time-entries', { date: today, contractId, startTime, endTime, durationMinutes: 60, description });
		}
		return { today, contractLabel: 'Order Co / Ordering' };
	});
}

const pad = (value: number) => String(value).padStart(2, '0');

test('a total keeps its slot and shows one time; no timer appears running', async ({ page, baseURL }, testInfo) => {
	test.skip(testInfo.project.name.startsWith('iphone'), 'desktop flow');
	await page.setViewportSize({ width: 1280, height: 900 });
	await signInAsFreshUser(page, baseURL, 'entry-start-order');
	const seeded = await seed(page);
	await page.goto('/time');
	await page.waitForLoadState('networkidle');

	const todayCards = page.locator(`[data-day="${seeded.today}"] [data-testid="time-entry-card"]`);
	await expect(todayCards).toHaveCount(3);
	await expect(todayCards.getByTestId('entry-time-range')).toHaveText(['09:00-10:00', '11:00-12:00', '13:00-14:00']);

	// Override Bravo's range with a total
	const bravo = todayCards.filter({ hasText: 'Bravo range' });
	await bravo.getByTitle('Click to edit time').click();
	const timeInput = bravo.locator('input[type="text"]');
	await expect(timeInput).toHaveValue('11:00-12:00');
	await timeInput.fill('2h');
	await timeInput.press('Enter');

	// Same slot, duration 2h, one time under it
	await expect(bravo.getByTitle('Click to edit time')).toHaveText('2h');
	await expect(todayCards.getByTestId('entry-time-range')).toHaveText(['09:00-10:00', '11:00', '13:00-14:00']);
	await expect(todayCards.nth(1)).toContainText('Bravo range');

	// Survives a reload (the server kept the start and cleared the end)
	await page.reload();
	await page.waitForLoadState('networkidle');
	await expect(todayCards.getByTestId('entry-time-range')).toHaveText(['09:00-10:00', '11:00', '13:00-14:00']);

	// A total added in the UI shows the time it was made and sorts by it
	const before = new Date();
	await page.locator(`[data-add-entry="${seeded.today}"]`).click();
	await page.keyboard.type('Delta total');
	await page.locator(`#new-entry-${seeded.today}-contract`).selectOption({ label: seeded.contractLabel });
	await page.locator(`#new-entry-${seeded.today}-time`).fill('30m');
	await page.locator(`#new-entry-${seeded.today}-time`).press('Enter');
	const delta = todayCards.filter({ hasText: 'Delta total' });
	await expect(delta).toBeVisible();
	const after = new Date();
	const madeAt = await delta.getByTestId('entry-time-range').textContent();
	expect([`${pad(before.getHours())}:${pad(before.getMinutes())}`, `${pad(after.getHours())}:${pad(after.getMinutes())}`]).toContain(madeAt);
	const shownTimes = await todayCards.getByTestId('entry-time-range').allTextContents();
	expect(shownTimes.map((text) => text.slice(0, 5))).toEqual([...shownTimes.map((text) => text.slice(0, 5))].sort());

	// No timer anywhere: no header indicator, and the server has no draft
	await expect(page.getByTestId('timer-indicator')).toHaveCount(0);
	const status = await page.evaluate(async () => (await fetch('/api/timer/status')).json());
	expect(status.timer).toBeNull();
	await page.screenshot({ path: testInfo.outputPath('entry-start-order.png') });
});
