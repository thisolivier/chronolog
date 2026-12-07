ALTER TABLE "contracts" ADD COLUMN "pattern_index" integer;--> statement-breakpoint
-- Backfill (contract-icons): every existing contract keeps the tile it drew before the column existed,
-- FNV-1a 32-bit of its id text modulo the old library size 32 (LEGACY_TILE_COUNT in
-- src/lib/components/identity/tile-library.ts; checked against it in contract-pattern-backfill.test.ts).
-- The hash fits a bigint: below 2^32 times the 25-bit FNV prime.
UPDATE "contracts" SET "pattern_index" = (
	WITH RECURSIVE "fnv" ("position", "hash") AS (
		SELECT 0, 2166136261::bigint
		UNION ALL
		SELECT "position" + 1, (("hash" # ascii(substr("contracts"."id"::text, "position" + 1, 1))::bigint) * 16777619) & 4294967295
		FROM "fnv"
		WHERE "position" < length("contracts"."id"::text)
	)
	SELECT ("hash" % 32)::integer FROM "fnv" ORDER BY "position" DESC LIMIT 1
) WHERE "pattern_index" IS NULL;
