<!--
	SplitEntryOverlay — split a saved entry in two, from its row in the time review. The same
	two-card layout as the timer split (SplitTimeOverlay): a modest "Split time" label with a
	floating Cancel, the cards side by side over the dimmed app, Flip between them, each card with
	its duration, From / To (SplitTimesFields) and content (SplitContentFields). The entry is
	already logged, so there is no left-first sequence: one Save writes both parts in one request
	(`POST /api/time-entries/[id]/split`), and the entry keeps its id as the first part.
	Rules: entry-split.ts. Escape and the backdrop cancel while nothing is being saved.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { getDataService } from '#lib/services/context.ts';
	import { describeSaveError } from './save-error';
	import type { OntologyCascade } from './ontology-cascade.svelte';
	import SplitContentFields from './SplitContentFields.svelte';
	import SplitTimesFields from './SplitTimesFields.svelte';
	import { overlayPortal } from './overlay-portal';
	import {
		applyDurationText,
		atClockNear,
		flipContent,
		splitTimesProblems,
		withBoundary,
		withEnd,
		withStart,
		type SplitContent,
		type SplitPartName,
		type SplitTimes
	} from './split-times';
	import {
		buildEntrySplitRequest,
		entrySplitMinutes,
		initialEntrySplitContent,
		initialEntrySplitTimes,
		missingContracts,
		newEntrySplitRequestId,
		type SplittableEntry
	} from './entry-split';
	import type { SplitTimeEntryResult } from '#lib/services/types.ts';

	let {
		entry,
		onClose,
		onSplit
	}: {
		entry: SplittableEntry;
		onClose: () => void;
		onSplit: (result: SplitTimeEntryResult) => void;
	} = $props();

	const dataService = getDataService();

	// The entry as it was when the overlay opened (the row may refresh underneath)
	const openedEntry = untrack(() => ({ ...entry }));
	const initialContent = initialEntrySplitContent(openedEntry);
	let times: SplitTimes = $state(initialEntrySplitTimes(openedEntry)!);
	let left: SplitContent = $state(initialContent.left);
	let right: SplitContent = $state(initialContent.right);
	// Rebuilds both cascades on Flip, for the swapped selections
	let contentVersion = $state(0);

	let leftCascade: OntologyCascade | undefined = $state();
	let rightCascade: OntologyCascade | undefined = $state();

	let isSaving = $state(false);
	let saveError = $state('');
	let showContractErrors = $state(false);
	// One request id per attempt, kept by an unchanged Retry so the split happens once
	let lastAttempt: { payloadKey: string; clientRequestId: string } | null = null;

	const problems = $derived(splitTimesProblems(times, Date.now()));
	const minutes = $derived(entrySplitMinutes(openedEntry, times));
	const missing = $derived(missingContracts(left, right));

	function confirmDuration(part: SplitPartName, text: string): string {
		const applied = applyDurationText(times, part, text, Date.now());
		if (!applied.ok) return applied.error;
		times = applied.times;
		return '';
	}
	const setStart = (clock: string) => {
		const start = atClockNear(times.start, clock);
		if (start !== null) times = withStart(times, start);
	};
	const setBoundary = (clock: string) => {
		const boundary = atClockNear(times.boundary, clock);
		if (boundary !== null) times = withBoundary(times, boundary);
	};
	const setEnd = (clock: string) => {
		const end = times.end === null ? null : atClockNear(times.end, clock);
		if (end !== null) times = withEnd(times, end);
	};

	function flip() {
		const flipped = flipContent(left, right);
		left = flipped.left;
		right = flipped.right;
		contentVersion += 1;
	}

	function cancel() {
		if (!isSaving) onClose();
	}

	async function save() {
		if (isSaving) return;
		saveError = '';
		await Promise.all([leftCascade?.settled(), rightCascade?.settled()]);
		if (missing.left || missing.right) {
			showContractErrors = true;
			return;
		}
		if (problems.left || problems.right) return;
		const payload = buildEntrySplitRequest(openedEntry, times, left, right, '');
		const payloadKey = JSON.stringify(payload);
		const clientRequestId = lastAttempt?.payloadKey === payloadKey ? lastAttempt.clientRequestId : newEntrySplitRequestId();
		lastAttempt = { payloadKey, clientRequestId };
		isSaving = true;
		try {
			const result = await dataService.splitTimeEntry(openedEntry.id, { ...payload, clientRequestId });
			onSplit(result);
		} catch (error) {
			saveError = describeSaveError(error).replace("Couldn't save", "Couldn't split");
		} finally {
			isSaving = false;
		}
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		// A focused select may have its list open: Escape belongs to it
		if (event.target instanceof HTMLSelectElement) return;
		event.preventDefault();
		cancel();
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget) cancel();
	}

	const cards = $derived([
		{ part: 'left' as const, title: 'First part', testId: 'split-card-left', minutes: minutes.left, from: times.start, to: times.boundary, onFrom: setStart, onTo: setBoundary },
		{ part: 'right' as const, title: 'Second part', testId: 'split-card-right', minutes: minutes.right, from: times.boundary, to: times.end, onFrom: setBoundary, onTo: setEnd }
	]);
	const cardClass = 'flex w-[min(23rem,calc(50vw-3.5rem))] flex-col rounded-panel bg-surface p-5 shadow-menu';
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#snippet card(details: (typeof cards)[number])}
	<section class={cardClass} aria-label={details.title} data-testid={details.testId}>
		<h3 class="text-sm font-semibold text-ink">{details.title}</h3>
		<div class="mt-3 space-y-3">
			<SplitTimesFields
				idPrefix="split-{details.part}"
				minutes={details.minutes}
				from={details.from}
				to={details.to}
				problem={problems[details.part]}
				disabled={isSaving}
				onConfirmDuration={(text) => confirmDuration(details.part, text)}
				onFrom={details.onFrom}
				onTo={details.onTo}
			/>
			{#key contentVersion}
				{#if details.part === 'left'}
					<SplitContentFields
						selection={() => left}
						idPrefix="split-left"
						contractError={showContractErrors && missing.left ? 'Pick a contract' : ''}
						disabled={isSaving}
						bind:cascade={leftCascade}
					/>
				{:else}
					<SplitContentFields
						selection={() => right}
						idPrefix="split-right"
						contractError={showContractErrors && missing.right ? 'Pick a contract' : ''}
						disabled={isSaving}
						bind:cascade={rightCascade}
					/>
				{/if}
			{/key}
		</div>
	</section>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
	use:overlayPortal
	class="fixed inset-0 z-[60] flex justify-center overflow-y-auto bg-chalk-950/55 px-6 py-8"
	role="dialog"
	aria-modal="true"
	aria-labelledby="split-entry-title"
	tabindex="-1"
	onclick={handleBackdropClick}
	data-testid="split-entry-overlay"
>
	<div class="my-auto flex flex-col gap-3">
		<!-- The label and Cancel float above the cards, as in the timer split -->
		<div class="flex h-10 items-center justify-between">
			<h2 id="split-entry-title" class="text-xl font-semibold text-on-accent">Split time</h2>
			<button
				type="button"
				onclick={cancel}
				disabled={isSaving}
				class="rounded-control border border-on-accent/80 px-4 py-1.5 text-sm font-medium text-on-accent hover:bg-on-accent/10 focus-visible:ring-2 focus-visible:ring-on-accent focus-visible:outline-none disabled:opacity-60"
				data-testid="split-cancel"
			>
				Cancel
			</button>
		</div>

		<div class="flex items-start gap-4">
			{@render card(cards[0])}

			<!-- Flip, between the cards: swaps the content, times stay -->
			<div class="flex w-14 shrink-0 flex-col items-center gap-1 self-center">
				<button
					type="button"
					onclick={flip}
					disabled={isSaving}
					class="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-pine-700 shadow-menu hover:bg-pine-50 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-60"
					aria-labelledby="split-entry-flip-label"
					data-testid="split-flip"
				>
					<svg class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
						<path d="M4 7h11m0 0-3-3m3 3-3 3M16 13H5m0 0 3-3m-3 3 3 3" stroke-linecap="round" stroke-linejoin="round" />
					</svg>
				</button>
				<span id="split-entry-flip-label" class="text-xs font-medium text-on-accent">Flip</span>
			</div>

			{@render card(cards[1])}
		</div>

		<!-- One Save for both parts: they are written together or not at all -->
		<div class="flex items-center justify-end gap-3">
			{#if saveError}
				<p class="rounded-control bg-rust-50 px-3 py-1.5 text-xs text-rust-600" role="alert" data-testid="split-entry-error">{saveError}</p>
			{/if}
			<button
				type="button"
				onclick={save}
				disabled={isSaving}
				class="rounded-control btn-primary px-6 py-1.5 text-sm font-medium shadow-menu disabled:cursor-wait disabled:opacity-70"
				data-testid="split-entry-save"
			>
				{isSaving ? 'Saving…' : saveError ? 'Retry' : 'Save both parts'}
			</button>
		</div>
	</div>
</div>
