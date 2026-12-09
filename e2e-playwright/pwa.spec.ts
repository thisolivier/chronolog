/**
 * PWA manifest and service worker.
 *
 * The web app manifest is the static file `static/manifest.webmanifest` (since sprint 067-SK; the
 * @vite-pwa/sveltekit plugin that used to emit it is gone). It and the service worker are exempt
 * from the device gate and need no session, so these tests run signed out.
 *
 * These tests verify:
 * 1. The manifest is served as `application/manifest+json` with the install fields and icons
 * 2. The icons it names are served and non-empty
 * 3. `/service-worker.js` is served as JavaScript (SvelteKit builds `src/service-worker/index.ts`)
 */

import { test, expect } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test.describe('PWA Configuration', () => {
	test('the manifest is served with the install fields', async ({ request }) => {
		const response = await request.get('/manifest.webmanifest');
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toContain('application/manifest+json');

		const manifest = await response.json();
		expect(manifest.name).toBe('Chronolog');
		expect(manifest.short_name).toBe('Chronolog');
		expect(manifest.display).toBe('standalone');
		expect(manifest.start_url).toBe('/');
		expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
		expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);

		const iconSizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
		expect(iconSizes).toContain('192x192');
		expect(iconSizes).toContain('512x512');
		expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === 'maskable')).toBe(true);
	});

	test('the icons the manifest names are served', async ({ request }) => {
		const manifest = await (await request.get('/manifest.webmanifest')).json();
		for (const icon of manifest.icons as Array<{ src: string }>) {
			const response = await request.get(icon.src);
			expect(response.status(), icon.src).toBe(200);
			expect((await response.body()).length, icon.src).toBeGreaterThan(100);
		}
	});

	test('the service worker script is served', async ({ request }) => {
		const response = await request.get('/service-worker.js');
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toContain('javascript');
	});
});
