<!--
	Pattern tile picker (contract-icons): every motif of the library as a radio button, drawn in the
	client's colour at the large mark size, for the Settings contract form. Native radios inside
	labels, so arrow keys move the choice and the form posts `name` = the chosen library index.
	The choice is ringed (the mark's `selected` pine edge); `onchange` reports it for a live preview.
-->
<script lang="ts">
	import { getClientDotClass } from '#lib/utils/client-colors.ts';
	import { TILE_MOTIFS, tileMaskStyle } from './tile-library';

	interface Props {
		/** The chosen library index */
		value: number;
		/** The client's palette slot (`clients.color_index`) */
		colorIndex: number;
		/** Form field name */
		name?: string;
		onchange?: (index: number) => void;
	}

	let { value = $bindable(), colorIndex, name = 'pattern_index', onchange }: Props = $props();
</script>

<fieldset data-testid="tile-picker">
	<legend class="block text-sm font-medium text-ink-soft">Icon</legend>
	<div class="mt-2 flex flex-wrap gap-1.5">
		{#each TILE_MOTIFS as motif, index (motif.id)}
			<label
				class={[
					'relative flex size-9 cursor-pointer items-center justify-center rounded-control',
					index === value ? 'bg-surface ring-2 ring-selection-edge' : 'hover:bg-surface/60'
				]}
				title={motif.id}
				data-testid="tile-picker-option"
				data-tile={motif.id}
			>
				<input
					type="radio"
					class="peer sr-only"
					{name}
					value={index}
					checked={index === value}
					aria-label={motif.id}
					onchange={() => {
						value = index;
						onchange?.(index);
					}}
				/>
				<span
					class="block size-(--size-mark-lg) rounded-mark forced-color-adjust-none peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus {getClientDotClass(colorIndex)}"
					style={tileMaskStyle(index, '100%', 'no-repeat')}
					aria-hidden="true"
				></span>
			</label>
		{/each}
	</div>
</fieldset>
