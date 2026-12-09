import adapterNode from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
	plugins: [
		tailwindcss(),
		// SvelteKit 3 reads its options here (svelte.config.js is gone). The web app manifest is the
		// static file `static/manifest.webmanifest`; SvelteKit builds `src/service-worker/index.ts`.
		sveltekit({
			preprocess: vitePreprocess(),
			adapter: adapterNode(),
			// Registered by the root layout outside the Tauri desktop app (sprint 045-CL review fix 6)
			serviceWorker: { register: false }
		})
	],
	server: {
		allowedHosts: ['app'],
		watch: {
			// Other sessions' worktrees live under <root>/.claude/worktrees; their `svelte-kit sync`
			// rewrites tsconfig files there, which would force full reloads of this dev server.
			// Anchored to this project's root: a bare '**/.claude/**' would also match a worktree's
			// own files (they sit under .claude/worktrees/) and stop it from seeing its own edits.
			// Playwright's specs, report and results are not app code; a change there must not reload
			// the pages under test (WebKit runs saw "navigation interrupted" from it).
			ignored: [
				`${resolve(import.meta.dirname, '.claude')}/**`,
				`${resolve(import.meta.dirname, 'e2e-playwright')}/**`,
				`${resolve(import.meta.dirname, 'playwright-report')}/**`,
				`${resolve(import.meta.dirname, 'test-results')}/**`
			]
		}
	},
	test: {
		include: ['src/**/*.test.ts', 'cli/**/*.test.mjs', 'scripts/**/*.test.ts'],
		exclude: ['src/e2e/**', 'node_modules/**']
	}
});
