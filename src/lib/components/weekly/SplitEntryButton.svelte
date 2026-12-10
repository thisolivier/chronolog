<!--
	SplitEntryButton — Split time on a saved entry's row (beside its duration). Opens the
	saved-entry split (timer/SplitEntryOverlay) and tells the row when both parts are saved. The
	button is the timer's SplitTimeButton: desktop only, disabled offline, and disabled with the
	reason as its tooltip for an entry without a From–To, one too short to split, or one whose
	changes still wait in the offline outbox (entry-split.ts).
-->
<script lang="ts">
	import SplitTimeButton from '#lib/components/timer/SplitTimeButton.svelte';
	import SplitEntryOverlay from '#lib/components/timer/SplitEntryOverlay.svelte';
	import { entrySplitBlockedReason, type SplittableEntry } from '#lib/components/timer/entry-split.ts';
	import { isTempId } from '#lib/offline/outbox-types.ts';
	import { outbox } from '#lib/offline/outbox-store.svelte.ts';
	import type { SplitTimeEntryResult } from '#lib/services/types.ts';

	let {
		entry,
		otherOutboxKey = null,
		onSplit
	}: {
		entry: SplittableEntry;
		/** The outbox key of the temp ID the entry was created with offline, if any */
		otherOutboxKey?: string | null;
		onSplit: (result: SplitTimeEntryResult) => void;
	} = $props();

	let isOpen = $state(false);

	/** Waiting in the outbox (queued or held), under its id or the temp id it was made with */
	const isWaiting = (resourceKey: string | null) => {
		const status = resourceKey ? outbox.statusOf(resourceKey) : null;
		return status === 'queued' || status === 'held';
	};
	const isQueued = $derived(isTempId(entry.id) || isWaiting(`entry:${entry.id}`) || isWaiting(otherOutboxKey));
	const blockedReason = $derived(entrySplitBlockedReason(entry, isQueued));
</script>

<SplitTimeButton
	testId="entry-split-button"
	revealOnHover
	onSplit={blockedReason ? undefined : () => (isOpen = true)}
	disabledReason={blockedReason}
/>

{#if isOpen}
	<SplitEntryOverlay
		{entry}
		onClose={() => (isOpen = false)}
		onSplit={(result) => {
			isOpen = false;
			onSplit(result);
		}}
	/>
{/if}
