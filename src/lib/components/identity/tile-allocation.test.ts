import { describe, expect, it } from 'vitest';
import { allocateTileIndex, effectiveMotifId, effectiveTileIndex, isValidTileIndex, parseTileChoice } from './tile-allocation';
import { TILE_COUNT, tileIndexForContract } from './tile-library';

const CONTRACT_ID = '3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b';

describe('effectiveTileIndex', () => {
	it('draws the stored index, and the hash when there is none or it is out of the library', () => {
		expect(effectiveTileIndex(CONTRACT_ID, 36)).toBe(36);
		expect(effectiveTileIndex(CONTRACT_ID, 0)).toBe(0);
		expect(effectiveTileIndex(CONTRACT_ID, null)).toBe(tileIndexForContract(CONTRACT_ID));
		expect(effectiveTileIndex(CONTRACT_ID, undefined)).toBe(tileIndexForContract(CONTRACT_ID));
		expect(effectiveTileIndex(CONTRACT_ID, TILE_COUNT)).toBe(tileIndexForContract(CONTRACT_ID));
		expect(effectiveMotifId(CONTRACT_ID, 36)).toBe('crosshatch');
	});
});

describe('allocateTileIndex', () => {
	const hashIndex = tileIndexForContract(CONTRACT_ID);

	it('keeps the hash motif when no sibling draws it', () => {
		expect(allocateTileIndex(CONTRACT_ID, [])).toBe(hashIndex);
		expect(allocateTileIndex(CONTRACT_ID, [(hashIndex + 1) % TILE_COUNT])).toBe(hashIndex);
	});

	it('steps to the next motif no sibling draws, wrapping at the end of the library', () => {
		expect(allocateTileIndex(CONTRACT_ID, [hashIndex])).toBe((hashIndex + 1) % TILE_COUNT);
		expect(allocateTileIndex(CONTRACT_ID, [hashIndex, (hashIndex + 1) % TILE_COUNT])).toBe((hashIndex + 2) % TILE_COUNT);
		const allButOne = Array.from({ length: TILE_COUNT }, (_, index) => index).filter((index) => index !== 3);
		expect(allocateTileIndex(CONTRACT_ID, allButOne)).toBe(3);
	});

	it('keeps the hash motif when every motif is taken', () => {
		expect(allocateTileIndex(CONTRACT_ID, Array.from({ length: TILE_COUNT }, (_, index) => index))).toBe(hashIndex);
	});
});

describe('parseTileChoice', () => {
	it('reads an index or a motif id and refuses anything else', () => {
		expect(parseTileChoice(36)).toBe(36);
		expect(parseTileChoice('12')).toBe(12);
		expect(parseTileChoice('crosshatch')).toBe(36);
		expect(parseTileChoice(TILE_COUNT)).toBeNull();
		expect(parseTileChoice(-1)).toBeNull();
		expect(parseTileChoice(1.5)).toBeNull();
		expect(parseTileChoice('37')).toBeNull();
		expect(parseTileChoice('')).toBeNull();
		expect(parseTileChoice('unknown')).toBeNull();
		expect(parseTileChoice(null)).toBeNull();
		expect(isValidTileIndex(true)).toBe(false);
	});
});
