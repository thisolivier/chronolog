<script lang="ts">
	import { page } from '$app/state';
	import { getNavigationContext } from '#lib/stores/navigation.svelte.ts';
	import { getDataService } from '#lib/services/context.ts';
	import { tick } from 'svelte';
	import TimerWidget from '#lib/components/timer/TimerWidget.svelte';
	import SidebarClientGroup from './SidebarClientGroup.svelte';
	import SidebarArchivedSection from './SidebarArchivedSection.svelte';
	import SidebarUtilityLinks from './SidebarUtilityLinks.svelte';
	import { CLIENTS_SETTINGS_HREF } from '#lib/components/onboarding/first-run.ts';
	import { NOTES_CHANGED_EVENT } from '#lib/services/notes-changed-event.ts';
	import { contractDirectory } from '#lib/stores/contract-directory.svelte.ts';
	import { browserLocalStorage } from './archived-section-state';
	import { readCollapsedClientIds, withClientCollapsed, writeCollapsedClientIds } from './client-collapse-state';
	import { ClientReorderController } from './client-reorder.svelte';

	const navigationContext = getNavigationContext();
	const dataService = getDataService();

	let isLoading = $state(true);
	let errorMessage = $state('');
	let navigationElement = $state<HTMLElement | null>(null);

	// Active clients, then one Archived item; the directory store decides which is which (033)
	const sections = $derived(contractDirectory.sections);
	const selectedContractId = $derived(navigationContext.selectedContractId);
	const selectionIsArchived = $derived(contractDirectory.isArchived(selectedContractId));
	// On /search (059-DR) the results replace the list and editor: no sidebar place is "open"
	const onSearchPage = $derived(page.route.id === '/(workspace)/search');
	const viewedClientId = $derived(onSearchPage ? null : navigationContext.listClientId);
	const highlightedContractId = $derived(onSearchPage ? null : selectedContractId);

	// Collapsed clients, remembered per browser (039-CL); never collapsed by default
	let collapsedClientIds = $state<string[]>(readCollapsedClientIds(browserLocalStorage()));
	function toggleClientCollapsed(clientId: string) {
		collapsedClientIds = withClientCollapsed(collapsedClientIds, clientId, !collapsedClientIds.includes(clientId));
		writeCollapsedClientIds(browserLocalStorage(), collapsedClientIds);
	}

	// Drag or Alt+Arrow to reorder the active clients (039-CL); the focused heading keeps focus
	const clientReorder = new ClientReorderController({
		getOrder: () => sections.activeGroups.map((group) => group.clientId),
		nameOf: (clientId) => contractDirectory.clientName(clientId) ?? 'Client',
		apply: (orderedClientIds) => {
			contractDirectory.applyClientOrder(orderedClientIds);
			const focusedHandle = document.activeElement?.getAttribute('data-client-reorder-handle');
			if (focusedHandle) {
				void tick().then(() =>
					navigationElement?.querySelector<HTMLElement>(`[data-client-reorder-handle="${focusedHandle}"]`)?.focus()
				);
			}
		},
		persist: (orderedClientIds) => dataService.reorderClients(orderedClientIds),
		revert: () => void loadContracts()
	});

	async function loadContracts() {
		try {
			contractDirectory.replaceAll(await dataService.getContractsByClient());
			errorMessage = '';
		} catch (error) {
			// Keep showing the last list if we had one (offline); only an empty sidebar shows the error
			if (contractDirectory.contracts.length === 0) {
				errorMessage = error instanceof Error ? error.message : 'Failed to load contracts';
			}
		} finally {
			isLoading = false;
		}
	}

	// Note counts stay correct: refresh after a note is created, deleted or moved.
	// Several events in a burst (move = note-moved + notes-changed) cause one request.
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;
	function scheduleCountRefresh() {
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(loadContracts, 150);
	}

	$effect(() => {
		const refreshEvents = [NOTES_CHANGED_EVENT, 'note-moved'];
		for (const eventName of refreshEvents) window.addEventListener(eventName, scheduleCountRefresh);
		return () => {
			for (const eventName of refreshEvents) window.removeEventListener(eventName, scheduleCountRefresh);
			if (refreshTimer) clearTimeout(refreshTimer);
		};
	});

	$effect(() => {
		loadContracts();
	});

	// Bring a newly selected row on screen (a deep link, a followed link, an archived contract),
	// once per selection so count refreshes never pull the list back
	let lastRevealedContractId: string | null = null;
	$effect(() => {
		if (!selectedContractId || isLoading || selectedContractId === lastRevealedContractId) return;
		lastRevealedContractId = selectedContractId;
		const contractId = selectedContractId;
		void tick().then(() => {
			const selectedRow = navigationElement?.querySelector<HTMLElement>(
				`[data-contract-id="${contractId}"][aria-current="page"]`
			);
			if (selectedRow && selectedRow.offsetParent !== null) selectedRow.scrollIntoView({ block: 'nearest' });
		});
	});

	// Rule 1/3: "Time Entries" is highlighted while the timesheet is on screen; on the phone's
	// home (this list itself) nothing is open, so nothing is highlighted.
	const isTimeEntriesHighlighted = $derived(
		navigationContext.isTimeEntriesMode &&
			!onSearchPage &&
			!(navigationContext.isHome && navigationContext.layoutMode === 'mobile')
	);

	function handleTimeEntriesClick() {
		navigationContext.selectTimeEntries();
	}

	function handleContractClick(contractId: string, clientId: string) {
		navigationContext.selectContract(contractId, clientId);
	}

	function handleClientClick(clientId: string) {
		navigationContext.selectClient(clientId);
	}

	// The "Notes" heading opens all notes (051-UI); highlighted while that list is shown
	const isAllNotesHighlighted = $derived(navigationContext.isAllNotesView && !onSearchPage);

	// SH-03: reviewing time mutes the whole Notes section (and Archived, Trash, Settings) to 50%
	// with one wrapper. Emphasis only: everything inside stays enabled, clickable and focusable.
	const isNotesSectionMuted = $derived(isTimeEntriesHighlighted);
	const selectedNavClass = 'bg-selection text-pine-800';
</script>

<div class="flex h-full flex-col">
	<!-- Navigation Section (scrollable) -->
	<div class="flex-1 overflow-y-auto p-3" bind:this={navigationElement} data-testid="sidebar-scroll">
		<!-- Time Entries Link -->
		<button
			onclick={handleTimeEntriesClick}
			class="mb-3 flex w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm font-semibold transition-colors pointer-coarse:py-3 {isTimeEntriesHighlighted
				? selectedNavClass
				: 'text-ink-soft hover:bg-chalk-200/70'}"
			aria-current={isTimeEntriesHighlighted ? 'page' : undefined}
			data-testid="sidebar-time-entries"
		>
			<svg class="h-4 w-4 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M9 15l2 2 4-4" />
			</svg>
			Time Entries
		</button>

		<!-- Everything below (Notes to Settings) fades as one group while Time Entries is selected -->
		<div
			class="transition-opacity duration-200 {isNotesSectionMuted ? 'opacity-50' : ''}"
			data-testid="sidebar-notes-section"
			data-muted={isNotesSectionMuted ? 'true' : 'false'}
		>

			<!-- "Notes" heading: opens every note, newest first (051-UI). New contracts are made in
			     Settings (the 049 `+` was removed at the owner's request) -->
			<button
				type="button"
				onclick={() => navigationContext.selectAllNotes()}
				class="mb-1 flex w-full items-center rounded-control px-3 py-1 text-left text-xs font-semibold tracking-wide uppercase transition-colors pointer-coarse:py-3 {isAllNotesHighlighted
					? selectedNavClass
					: 'text-ink-faint hover:bg-chalk-200/70 hover:text-ink-muted'}"
				aria-current={isAllNotesHighlighted ? 'page' : undefined}
				title="All notes, newest first"
				data-testid="sidebar-notes-heading"
			>
				Notes
			</button>

			<!-- Contracts grouped by client; a one-contract client is a single row -->
			{#if isLoading}
				<div class="py-4 text-center text-xs text-ink-faint">Loading...</div>
			{:else if errorMessage}
				<div class="rounded-md bg-rust-50 p-2 text-xs text-rust-600">
					{errorMessage}
				</div>
			{:else}
				{#if sections.activeGroups.length === 0}
					<div class="px-3 py-4 text-xs text-ink-faint">
						No {sections.archivedContractCount > 0 ? 'active ' : ''}contracts yet. Add one in
						<a href={CLIENTS_SETTINGS_HREF} class="font-medium text-pine-700 underline hover:text-pine-900">Settings → Clients and contracts</a>.
					</div>
				{/if}
				{#each sections.activeGroups as group (group.clientId)}
					<SidebarClientGroup
						{group}
						selectedContractId={highlightedContractId}
						{viewedClientId}
						onSelect={handleContractClick}
						onOpenClient={handleClientClick}
						isCollapsed={collapsedClientIds.includes(group.clientId)}
						onToggleCollapse={toggleClientCollapsed}
						reorder={clientReorder}
						sectionMuted={isNotesSectionMuted}
					/>
				{/each}
				{#if sections.archivedContractCount > 0}
					<SidebarArchivedSection
						groups={sections.archivedGroups}
						contractCount={sections.archivedContractCount}
						selectedContractId={highlightedContractId}
						{selectionIsArchived}
						onSelect={handleContractClick}
						sectionMuted={isNotesSectionMuted}
					/>
				{/if}
				<SidebarUtilityLinks withDivider={sections.archivedContractCount === 0} />
			{/if}
		</div>
		<p class="sr-only" aria-live="polite" data-testid="sidebar-reorder-announcement">{clientReorder.announcement}</p>
	</div>

	<!-- Timer Widget at Bottom -->
	<div class="flex-shrink-0 border-t border-divider p-3">
		<TimerWidget />
	</div>
</div>
