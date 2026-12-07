/**
 * Stored contract tiles (contract-icons change, 2026-12): each contract keeps its motif in
 * `contracts.pattern_index`. Pure helpers shared by the server (allocation on create, validation of
 * the Settings picker and `PATCH /api/contracts/:id`) and the client (which tile to draw).
 */
import { TILE_COUNT, TILE_MOTIFS, tileIndexForContract, tileIndexForMotifId } from './tile-library';

/** A whole number inside the library (0 … TILE_COUNT − 1) */
export function isValidTileIndex(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < TILE_COUNT;
}

/** The tile to draw: the stored index when there is a valid one, the id's hash otherwise */
export function effectiveTileIndex(contractId: string, storedPatternIndex: number | null | undefined): number {
	return isValidTileIndex(storedPatternIndex) ? storedPatternIndex : tileIndexForContract(contractId);
}

/** The motif id a contract draws (`crosshatch`), for API payloads and the CLI */
export function effectiveMotifId(contractId: string, storedPatternIndex: number | null | undefined): string {
	return TILE_MOTIFS[effectiveTileIndex(contractId, storedPatternIndex)].id;
}

/**
 * The index a new contract stores: its hash motif, or when a sibling contract of the same client
 * already draws that one, the next motif along the library that none of them draws. With every
 * motif taken (more siblings than motifs) the hash motif is kept.
 */
export function allocateTileIndex(contractId: string, siblingTileIndexes: Iterable<number>): number {
	const usedIndexes = new Set(siblingTileIndexes);
	const hashIndex = tileIndexForContract(contractId);
	for (let step = 0; step < TILE_COUNT; step += 1) {
		const candidate = (hashIndex + step) % TILE_COUNT;
		if (!usedIndexes.has(candidate)) return candidate;
	}
	return hashIndex;
}

/**
 * A picker or API value as a library index: an index (number, or digits in a string) or a motif
 * id (`crosshatch`). Null when it names nothing in the library.
 */
export function parseTileChoice(value: unknown): number | null {
	if (isValidTileIndex(value)) return value;
	if (typeof value !== 'string' || value.trim() === '') return null;
	const trimmed = value.trim();
	if (/^\d+$/.test(trimmed)) {
		const index = Number(trimmed);
		return isValidTileIndex(index) ? index : null;
	}
	return tileIndexForMotifId(trimmed);
}
