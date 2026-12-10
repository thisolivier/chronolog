/**
 * Contract icons (stored `contracts.pattern_index`). Runs against the dev database.
 * - Migration 0012's backfill SQL computes the same index as the TypeScript hash with the old
 *   library size (`fnv1a32(id) % LEGACY_TILE_COUNT`), so no existing contract changed tile.
 * - `createContract` stores a tile that no sibling contract of the same client draws.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { database, clients, contracts, users } from '#lib/server/db/index.ts';
import { encryptText } from '#lib/server/crypto/server-cipher.ts';
import { fnv1a32, LEGACY_TILE_COUNT, TILE_COUNT, tileIndexForContract } from '#lib/components/identity/tile-library.ts';
import { createContract, updateContract } from './contracts';

const MIGRATION_PATH = new URL('../../../../../drizzle/0012_contract_pattern_index.sql', import.meta.url);

/** The migration's backfill statement, narrowed to the given contracts so the test touches only its own rows */
function backfillStatementFor(contractIds: string[]): string {
	const statements = readFileSync(MIGRATION_PATH, 'utf8').split('--> statement-breakpoint');
	const backfill = statements.find((statement) => statement.includes('UPDATE "contracts"'));
	if (!backfill) throw new Error('migration 0012 has no backfill UPDATE');
	const whereClause = 'WHERE "pattern_index" IS NULL;';
	expect(backfill).toContain(whereClause);
	const idList = contractIds.map((contractId) => `'${contractId}'`).join(', ');
	return backfill.replace(whereClause, `WHERE "pattern_index" IS NULL AND "id" IN (${idList});`);
}

describe('contract pattern index', () => {
	const suffix = `${Date.now()}`.slice(-6);
	const testUserId = `qa-icons-${suffix}`;
	let testClientId: string;

	beforeAll(async () => {
		await database.insert(users).values({ id: testUserId, name: 'QA icons', email: `${testUserId}@example.com` });
		const [client] = await database
			.insert(clients)
			.values({ userId: testUserId, name: encryptText('QA icons client'), shortCode: `QI${suffix}` })
			.returning();
		testClientId = client.id;
	});

	afterAll(async () => {
		await database.delete(contracts).where(eq(contracts.clientId, testClientId));
		await database.delete(clients).where(eq(clients.id, testClientId));
		await database.delete(users).where(eq(users.id, testUserId));
	});

	it('backfills existing contracts with the FNV-1a hash modulo the old library size, as TypeScript does', async () => {
		// Fixed ids (one is the tile-library test's) plus random ones
		const sampleIds = [
			'3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b',
			'00000000-0000-4000-8000-000000000000',
			'ffffffff-ffff-4fff-bfff-ffffffffffff',
			...Array.from({ length: 20 }, () => crypto.randomUUID())
		];
		await database
			.insert(contracts)
			.values(sampleIds.map((contractId, index) => ({ id: contractId, clientId: testClientId, name: encryptText(`Legacy ${index}`) })));

		await database.execute(sql.raw(backfillStatementFor(sampleIds)));

		const rows = await database
			.select({ id: contracts.id, patternIndex: contracts.patternIndex })
			.from(contracts)
			.where(inArray(contracts.id, sampleIds));
		expect(rows).toHaveLength(sampleIds.length);
		for (const row of rows) {
			expect(row.patternIndex, row.id).toBe(fnv1a32(row.id) % LEGACY_TILE_COUNT);
		}
		// The fixed id's known hash (3810209483), so a broken TypeScript hash cannot agree with a broken SQL one
		expect(rows.find((row) => row.id === sampleIds[0])!.patternIndex).toBe(3810209483 % 32);

		await database.delete(contracts).where(inArray(contracts.id, sampleIds));
	});

	it('stores a tile on create that no sibling contract of the client draws', async () => {
		const created = [];
		for (let index = 0; index < 6; index += 1) {
			created.push(await createContract(testClientId, `Sibling ${index}`, null, true));
		}
		const indexes = created.map((contract) => contract.patternIndex);
		for (const patternIndex of indexes) {
			expect(Number.isInteger(patternIndex)).toBe(true);
			expect(patternIndex).toBeGreaterThanOrEqual(0);
			expect(patternIndex).toBeLessThan(TILE_COUNT);
		}
		expect(new Set(indexes).size).toBe(created.length);
		// The first contract of a client keeps its hash motif (nothing to avoid yet)
		expect(created[0].patternIndex).toBe(tileIndexForContract(created[0].id));
	});

	it('updates the stored tile and leaves the other fields alone', async () => {
		const contract = await createContract(testClientId, 'Hungry root', 'kept', true);
		const updated = await updateContract(contract.id, testClientId, { patternIndex: 36 });
		expect(updated?.patternIndex).toBe(36);
		expect(updated?.name).toBe('Hungry root');
		expect(updated?.description).toBe('kept');
	});
});
