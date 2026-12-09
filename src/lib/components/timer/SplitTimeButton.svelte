<!--
	SplitTimeButton — the Split time entry point (design r1 TC-07 / SP-01, sprint 055-DR): beside
	Add note on the running desktop timer and in the stopped form's header. Never on a phone
	layout (no small-layout split). Disabled offline (timer requests are not queued) and when
	`onSplit` is absent, with `disabledReason` as its tooltip (split-entry.ts, sprint 056-DR UI).
	Also on a saved entry's row in the time review (`revealOnHover`, like the row's other actions).
-->
<script lang="ts">
	import { connectivity } from '#lib/stores/connectivity.svelte.ts';
	import { getNavigationContext } from '#lib/stores/navigation.svelte.ts';

	let {
		onSplit = undefined,
		disabledReason = '',
		testId = 'timer-split-button',
		revealOnHover = false
	}: {
		onSplit?: () => void;
		disabledReason?: string;
		testId?: string;
		/** On a time review row: shown on the row's hover or focus, as its other actions */
		revealOnHover?: boolean;
	} = $props();

	const navigation = getNavigationContext();
	const isOffline = $derived(connectivity.isOffline);
	const isDisabled = $derived(isOffline || !onSplit);
	const tooltip = $derived(
		isOffline ? 'Split time is not available offline' : onSplit ? 'Split time' : disabledReason || 'Split time is not available'
	);
</script>

{#if navigation.layoutMode !== 'mobile'}
	<button
		type="button"
		onclick={() => onSplit?.()}
		disabled={isDisabled}
		aria-label="Split time"
		title={tooltip}
		data-testid={testId}
		class="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-faint hover:bg-pine-50 hover:text-pine-600 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-ink-faint
			{revealOnHover
			? 'opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 disabled:text-chalk-300'
			: 'disabled:opacity-50'}"
	>
		<!-- Two blocks either side of a cut -->
		<svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
			<rect x="1.75" y="4.25" width="4.5" height="7.5" rx="1" />
			<rect x="9.75" y="4.25" width="4.5" height="7.5" rx="1" />
			<path d="M8 2v12" stroke-dasharray="1.5 1.5" stroke-linecap="round" />
		</svg>
	</button>
{/if}
