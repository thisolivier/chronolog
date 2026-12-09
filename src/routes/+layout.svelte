<script lang="ts">
	import '../app.css';
	import { browser } from '$app/env';
	import { untrack } from 'svelte';
	import { afterNavigate, goto, preloadCode } from '$app/navigation';
	import { page } from '$app/state';
	import { createNavigationState, setNavigationContext } from '#lib/stores/navigation.svelte.ts';
	import { createTimerState, setTimerStateContext } from '#lib/stores/timer-state.svelte.ts';
	import { setDataServiceContext } from '#lib/services/context.ts';
	import { DelegatingDataService } from '#lib/services/delegating-data-service.ts';
	import { OfflineDataService } from '#lib/offline/offline-data-service.ts';
	import { startOfflineSession } from '#lib/offline/offline-session.svelte.ts';
	import { captureDraft } from '#lib/stores/capture-draft.svelte.ts';
	import { registerServiceWorker, watchServiceWorkerUpdates } from '#lib/offline/service-worker-updates.ts';
	import { historyReturns } from '#lib/components/notes/note-scroll-memory.ts';

	let { children, data } = $props();

	// The root layout always creates the navigation, timer and data-service contexts, signed in or
	// not (044-CL). It mounts once per page load, so a client-side move from a signed-out page
	// (/login, /register, /unlock) into the workspace finds them in place; before, they were made
	// only when the first page had a user, and that move threw "Navigation context not found".
	// The URL is the navigation state (sprint 027-CL): the store starts from this URL, writes
	// user moves back with goto, and re-reads the URL after every navigation, Back included.
	const navState = createNavigationState({
		initialUrl: new URL(page.url.href),
		adapter: {
			navigate: (path, { replace }) => goto(path, { replace, reset: false }),
			back: () => history.back(),
			forward: () => history.forward()
		},
		sessionStorage: browser ? safeStorage(() => window.sessionStorage) : null,
		localStorage: browser ? safeStorage(() => window.localStorage) : null
	});
	setNavigationContext(navState);
	afterNavigate((navigation) => {
		if (!navigation.to) return;
		const loadType =
			navigation.type === 'enter'
				? (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type
				: undefined;
		// Back / Forward to a note restores where it was read (054-DR, SH-07)
		historyReturns.record(navigation.type, navigation.to.url.pathname);
		const delta = navigation.type === 'popstate' ? navigation.delta : undefined;
		void navState.syncFromUrl(navigation.to.url, navigation.type, delta, loadType);
	});

	// Once signed in, load every workspace route's code up front: moving between them is then a
	// pure client-side change that also works offline (a missing chunk would fall back to a full
	// page load).
	$effect(() => {
		if (!data.user) return;
		const workspaceRouteIds = [
			'/(workspace)',
			'/(workspace)/time/[[week=week]]',
			'/(workspace)/notes/[contractId=uuid]',
			'/(workspace)/notes/[contractId=uuid]/[note]'
		] as const;
		for (const routeId of workspaceRouteIds) {
			void preloadCode(routeId).catch(() => {});
		}
	});

	function safeStorage(getStorage: () => Storage): Storage | null {
		try {
			return getStorage();
		} catch {
			return null;
		}
	}

	// Shared timer state (TimerWidget publishes; TimerIndicator in AppShell reads)
	setTimerStateContext(createTimerState());

	// Data service. A DelegatingDataService wraps the active implementation so that existing
	// component references remain valid if we swap backends. OfflineDataService is the fetch
	// service plus the offline outbox (sprint 045-CL).
	setDataServiceContext(new DelegatingDataService(new OfflineDataService()));

	// The signed-in user's outbox and long-lived read cache (sprint 045-CL). Started here, before
	// the panels' first requests, and again if the user signs in without a page load.
	if (browser) untrack(() => data.user?.id && startOfflineSession(data.user.id));
	$effect(() => {
		if (data.user?.id) startOfflineSession(data.user.id);
	});

	// The unfinished capture's completion fields are kept per user (sprint 053-DR). Configured
	// before the panels mount, so the first TimerWidget finds them.
	if (browser) untrack(() => captureDraft.configure(data.user?.id ?? '', safeStorage(() => window.localStorage)));
	$effect(() => {
		captureDraft.configure(data.user?.id ?? '', safeStorage(() => window.localStorage));
	});

	// A new version of the app's service worker is waiting (src/service-worker/index.ts, sprint 045-CL)
	let showUpdatePrompt = $state(false);
	let activateUpdate: (() => void) | null = null;

	// Skipped in Tauri (the native app does not need a service worker)
	$effect(() => {
		const isTauri = '__TAURI__' in window || '__TAURI_INTERNALS__' in window;
		if (isTauri) return;
		registerServiceWorker();
		return watchServiceWorkerUpdates((activate) => {
			activateUpdate = activate;
			showUpdatePrompt = true;
		});
	});

	function handleUpdateAccept() {
		activateUpdate?.();
		showUpdatePrompt = false;
	}

	function handleUpdateDismiss() {
		showUpdatePrompt = false;
	}
</script>

<!-- The offline banner lives inside AppShell and SettingsShell, in the page flow, so it is never
     pushed off-screen by a full-height layout (sprint 026-CL). -->

{#if showUpdatePrompt}
	<div
		class="safe-area-bottom-offset fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-lg bg-primary px-4 py-3 text-sm text-on-accent shadow-lg"
		role="alert"
		data-testid="pwa-update-prompt"
	>
		<span>A new version is available</span>
		<button
			onclick={handleUpdateAccept}
			class="rounded bg-surface px-3 py-1 text-xs font-medium text-pine-600 hover:bg-pine-50"
		>
			Update
		</button>
		<button
			onclick={handleUpdateDismiss}
			class="text-pine-200 hover:text-on-accent"
			aria-label="Dismiss update"
		>
			&times;
		</button>
	</div>
{/if}

{@render children()}
