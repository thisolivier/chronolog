<!--
	Quiet contract repeat (design r1 DS-03 / DS-04, sprint 063-DR): the contract's own pattern tile,
	repeated edge to edge at the small tile size in the client colour at reduced opacity, filling the
	free space of a row (the selected sidebar contract, the notes list header, the note editor
	header). Decorative only: `aria-hidden`, never any text. It is a flex item that grows into the
	space left and shrinks to zero before anything else in the row (`flex-1 min-w-0`), so it never
	squeezes a label or a control. The end is clipped mid-tile; the tile is never stretched. The tile
	size is whole px (`--size-tile-repeat`), and the span opts out of forced colours.
	`absorbGap`: the repeat swallows one of its row's flex gaps (negative margin, the same padding,
	background clipped to the content), so a repeat squeezed to nothing leaves a single gap behind.
-->
<script lang="ts">
	import { getClientDotClass } from '#lib/utils/client-colors.ts';
	import { contractDirectory } from '#lib/stores/contract-directory.svelte.ts';
	import { TILE_MOTIFS, tileMaskStyle } from './tile-library';
	import { effectiveTileIndex } from './tile-allocation';

	interface Props {
		contractId: string;
		/** The contract's stored tile; omitted: the contract directory's, then the hash (as on ContractMark) */
		patternIndex?: number | null;
		/** The client's palette slot (`clients.color_index`) */
		colorIndex: number;
		/** Extra classes, e.g. a breakpoint that hides it */
		class?: string;
		/** Swallow one `gap-mark-gap` of the row, so a zero-width repeat leaves one gap, not two */
		absorbGap?: boolean;
		testId?: string;
	}

	let { contractId, patternIndex, colorIndex, class: extraClass = '', absorbGap = false, testId = 'contract-tile-repeat' }: Props = $props();

	const tileIndex = $derived(effectiveTileIndex(contractId, patternIndex ?? contractDirectory.patternIndexOf(contractId)));
</script>

<span
	class="block h-(--size-tile-repeat) min-w-0 flex-1 basis-0 opacity-(--opacity-tile-repeat) forced-color-adjust-none {getClientDotClass(colorIndex)} {absorbGap
		? '-ml-mark-gap bg-clip-content pl-mark-gap'
		: ''} {extraClass}"
	style={tileMaskStyle(tileIndex, 'var(--size-tile-repeat)', 'repeat-x')}
	aria-hidden="true"
	data-testid={testId}
	data-tile={TILE_MOTIFS[tileIndex].id}
></span>
