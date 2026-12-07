/**
 * E2E Tests: contract icons (stored `contracts.pattern_index`).
 *
 * New contracts get a stored tile; `PATCH /api/contracts/:id` sets it by index or motif id
 * (`chronolog contract edit --icon`), validates it against the library, and every contract payload
 * carries it.
 */

import { describe, it, expect } from 'vitest';
import './test-init';
import { authGet, authPatch, authPost } from './helpers';

const CROSSHATCH_INDEX = 36;

describe('Contract icons API', () => {
	let contractId: string;

	it('POST /api/contracts stores a tile for the new contract', async () => {
		const contracts = await (await authGet('/api/contracts')).json();
		const response = await authPost('/api/contracts', { clientId: contracts[0].clientId, name: `Icon test ${Date.now()}` });
		expect(response.status).toBe(201);
		const { contract } = await response.json();
		contractId = contract.id;
		expect(Number.isInteger(contract.patternIndex)).toBe(true);
		expect(contract.patternIndex).toBeGreaterThanOrEqual(0);
		expect(contract.patternIndex).toBeLessThan(37);
	});

	it('PATCH sets the tile by motif id and the payloads carry it', async () => {
		const response = await authPatch(`/api/contracts/${contractId}`, { pattern: 'crosshatch' });
		expect(response.status).toBe(200);
		const { contract } = await response.json();
		expect(contract.patternIndex).toBe(CROSSHATCH_INDEX);
		expect(contract.pattern).toBe('crosshatch');

		const single = await (await authGet(`/api/contracts/${contractId}`)).json();
		expect(single.contract.patternIndex).toBe(CROSSHATCH_INDEX);
		const byClient = await (await authGet('/api/contracts-by-client')).json();
		expect(byClient.contracts.find((row: { id: string }) => row.id === contractId).patternIndex).toBe(CROSSHATCH_INDEX);
		const list = await (await authGet('/api/contracts')).json();
		expect(list.find((row: { id: string }) => row.id === contractId).patternIndex).toBe(CROSSHATCH_INDEX);
	});

	it('PATCH sets the tile by index', async () => {
		const response = await authPatch(`/api/contracts/${contractId}`, { patternIndex: 0 });
		expect(response.status).toBe(200);
		expect((await response.json()).contract.pattern).toBe('stripes-up');
	});

	it('PATCH refuses an index outside the library or an unknown motif, changing nothing', async () => {
		for (const body of [{ patternIndex: 37 }, { patternIndex: -1 }, { patternIndex: 2.5 }, { patternIndex: '3' }, { pattern: 'nonsense' }]) {
			const response = await authPatch(`/api/contracts/${contractId}`, body);
			expect(response.status, JSON.stringify(body)).toBe(400);
			expect((await response.json()).code).toBe('invalid_input');
		}
		const single = await (await authGet(`/api/contracts/${contractId}`)).json();
		expect(single.contract.patternIndex).toBe(0);
	});
});
