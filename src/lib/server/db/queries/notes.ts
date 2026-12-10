import { eq, and, desc, gt, inArray, isNull, like, sql } from "drizzle-orm";
import { localDateString } from '#lib/utils/local-calendar.ts';
import { database, notes, noteTimeEntries, contracts, clients, timeEntries } from "#lib/server/db/index.ts";
import { decryptNullable, decryptText, encryptNullable } from '#lib/server/crypto/server-cipher.ts';
import { calculateWordCountFromJson, calculateWordCountFromMarkdown } from './note-word-count';
import { isUniqueViolation } from '#lib/server/admin-actions.ts';

type NoteRow = typeof notes.$inferSelect;

/**
 * `notes.title`, `notes.content` and `notes.content_json` are encrypted at rest;
 * every row leaving this module is decrypted. Note IDs stay plaintext (structure, not content).
 */
function decryptNote(row: NoteRow): NoteRow {
	return {
		...row,
		title: decryptNullable(row.title, 'notes.title'),
		content: decryptNullable(row.content, 'notes.content'),
		contentJson: decryptNullable(row.contentJson, 'notes.content_json')
	};
}

function decryptOptionalNote(row: NoteRow | undefined): NoteRow | null {
	return row ? decryptNote(row) : null;
}

/** Rows not in the trash (sprint 037-CL). Every list, search and lookup applies it by default. */
export const notInTrash = isNull(notes.deletedAt);

/** List order (sprint 039-CL): pinned notes first, most recently pinned on top, then newest change. */
export const noteListOrder = [sql`${notes.pinnedAt} desc nulls last`, desc(notes.updatedAt)];

export async function listNotesForContract(userId: string, contractId: string) {
	const results = await database
		.select()
		.from(notes)
		.where(and(eq(notes.userId, userId), eq(notes.contractId, contractId), notInTrash))
		.orderBy(...noteListOrder);
	return results.map(decryptNote);
}

/**
 * The user's notes, optionally for one contract and/or changed after `updatedSince`,
 * pinned first then newest first. Used by `GET /api/notes` (sprint 028-CL). With `clientId`, the
 * notes of every contract of that client (the client view, sprint 039-CL).
 */
export async function listNotesForUser(
	userId: string,
	filters: { contractId?: string; clientId?: string; updatedSince?: Date; newestFirst?: boolean } = {}
) {
	const conditions = [eq(notes.userId, userId), notInTrash];
	if (filters.contractId) conditions.push(eq(notes.contractId, filters.contractId));
	if (filters.clientId) {
		conditions.push(
			inArray(notes.contractId, database.select({ id: contracts.id }).from(contracts).where(eq(contracts.clientId, filters.clientId)))
		);
	}
	if (filters.updatedSince) conditions.push(gt(notes.updatedAt, filters.updatedSince));
	const results = await database
		.select()
		.from(notes)
		.where(and(...conditions))
		// `newestFirst` (all notes, sprint 051-UI): pins are not floated
		.orderBy(...(filters.newestFirst ? [desc(notes.updatedAt)] : noteListOrder));
	return results.map(decryptNote);
}

/** The user's note, decrypted; null when not theirs or in the trash (unless `includeDeleted`). */
export async function getNoteForUser(noteId: string, userId: string, options: { includeDeleted?: boolean } = {}) {
	const owned = and(eq(notes.id, noteId), eq(notes.userId, userId));
	const results = await database
		.select()
		.from(notes)
		.where(options.includeDeleted ? owned : and(owned, notInTrash))
		.limit(1);
	return decryptOptionalNote(results[0]);
}

type Transaction = Parameters<Parameters<typeof database.transaction>[0]>[0];
type QueryExecutor = typeof database | Transaction;

/** When and where a note is created: its ID carries the creator's local date (sprint 029-CL). */
export interface NoteClock {
	/** The instant of creation, stored as `created_at` when given; defaults to now. */
	now?: Date;
	/** IANA zone the date is read in (`X-Timezone` / `?tz=`, as for `GET /api/me`); defaults to the server's. */
	timezone?: string;
}

/** `YYYYMMDD` for the clock's instant in its timezone. */
export function noteIdDate(clock: NoteClock = {}): string {
	const timezone = clock.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
	return localDateString(clock.now ?? new Date(), timezone).replace(/-/g, '');
}

async function shortCodeForContract(contractId: string, executor: QueryExecutor): Promise<string> {
	const contractData = await executor
		.select({ shortCode: clients.shortCode })
		.from(contracts)
		.innerJoin(clients, eq(contracts.clientId, clients.id))
		.where(eq(contracts.id, contractId))
		.limit(1);
	if (!contractData.length) throw new Error('Contract not found');
	return contractData[0].shortCode;
}

/**
 * Generates the next note ID for a given contract
 * Format: CLIENT_SHORT_CODE.YYYYMMDD.SEQ, the date in the creator's timezone
 * Example: BIGCH.20260207.001
 *
 * Read-only: two callers can get the same answer. `createNoteForUser` calls it inside a
 * transaction holding an advisory lock on the ID prefix, so creates never collide.
 */
export async function getNextNoteId(
	contractId: string,
	clock: NoteClock = {},
	executor: QueryExecutor = database
): Promise<string> {
	const shortCode = await shortCodeForContract(contractId, executor);
	const prefix = `${shortCode}.${noteIdDate(clock)}.`;

	const existingNotes = await executor
		.select({ id: notes.id })
		.from(notes)
		.where(like(notes.id, `${prefix}%`));

	// Highest numeric sequence (not string order: .1000 sorts before .999)
	const lastSeq = existingNotes.reduce((highest, row) => {
		const sequence = Number.parseInt(row.id.slice(prefix.length), 10);
		return Number.isFinite(sequence) && sequence > highest ? sequence : highest;
	}, 0);

	return `${prefix}${String(lastSeq + 1).padStart(3, '0')}`;
}

/**
 * Creates a note with the next ID for its client and the creator's local date. The ID is
 * allocated and inserted in one transaction holding `pg_advisory_xact_lock` on the ID prefix
 * (`SHORTCODE.YYYYMMDD.`), so parallel creates queue for a moment instead of colliding.
 */
export async function createNoteForUser(
	userId: string,
	contractId: string,
	title?: string,
	content?: string,
	contentJson?: string,
	clock: NoteClock = {}
) {
	return (await createNoteOnce(userId, contractId, { title, content, contentJson }, clock)).note;
}

/** The caller's note made with this client request ID (trash included), if any (sprint 045-CL) */
export async function findNoteByRequestId(userId: string, clientRequestId: string, executor: QueryExecutor = database) {
	const results = await executor
		.select()
		.from(notes)
		.where(and(eq(notes.userId, userId), eq(notes.clientRequestId, clientRequestId)))
		.limit(1);
	return decryptOptionalNote(results[0]);
}

/**
 * Create a note; with `clientRequestId` (the creating client's own ID, e.g. the offline outbox's temp ID)
 * a second create with the same ID returns the first note and `created: false` (sprint 045-CL).
 * The check runs under the same advisory lock as the ID allocation; a unique index backs it up.
 */
export async function createNoteOnce(
	userId: string,
	contractId: string,
	fields: { title?: string; content?: string; contentJson?: string; clientRequestId?: string },
	clock: NoteClock = {}
): Promise<{ note: NoteRow; created: boolean }> {
	const { title, content, contentJson, clientRequestId } = fields;
	// From the TipTap JSON when the browser sent it, else from the markdown (the CLI, sprint 037-CL)
	const wordCount = contentJson
		? calculateWordCountFromJson(contentJson)
		: calculateWordCountFromMarkdown(content ?? '');
	const fixedClock = { ...clock, now: clock.now ?? new Date() };

	if (clientRequestId) {
		const existing = await findNoteByRequestId(userId, clientRequestId);
		if (existing) return { note: existing, created: false };
	}

	try {
		return await insertNoteOnce(userId, contractId, { title, content, contentJson, clientRequestId }, wordCount, clock, fixedClock);
	} catch (insertError) {
		// The same clientRequestId on two contracts at once (different ID locks): the other request made it
		if (clientRequestId && isUniqueViolation(insertError)) {
			const existing = await findNoteByRequestId(userId, clientRequestId);
			if (existing) return { note: existing, created: false };
		}
		throw insertError;
	}
}

async function insertNoteOnce(
	userId: string,
	contractId: string,
	fields: { title?: string; content?: string; contentJson?: string; clientRequestId?: string },
	wordCount: number,
	clock: NoteClock,
	fixedClock: NoteClock & { now: Date }
): Promise<{ note: NoteRow; created: boolean }> {
	const { title, content, contentJson, clientRequestId } = fields;
	return database.transaction(async (transaction) => {
		const shortCode = await shortCodeForContract(contractId, transaction);
		const lockKey = `note-id:${shortCode}.${noteIdDate(fixedClock)}`;
		await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
		if (clientRequestId) {
			const existing = await findNoteByRequestId(userId, clientRequestId, transaction);
			if (existing) return { note: existing, created: false };
		}

		const noteId = await getNextNoteId(contractId, fixedClock, transaction);
		const results = await transaction
			.insert(notes)
			.values({
				id: noteId,
				userId,
				contractId,
				title: encryptNullable(title ?? null),
				content: encryptNullable(content ?? null),
				contentJson: encryptNullable(contentJson ?? null),
				wordCount,
				clientRequestId: clientRequestId ?? null,
				// A caller-given instant (a backdated note, sprint 034-CL) is also its created_at;
				// updated_at stays the database's now
				...(clock.now ? { createdAt: clock.now } : {})
			})
			.returning();
		return { note: decryptNote(results[0]), created: true };
	});
}

/** Thrown by `updateNoteForUser` when `expectedUpdatedAt` no longer matches the row */
export class NoteConflictError extends Error {
	constructor(
		readonly noteId: string,
		readonly currentUpdatedAt: Date
	) {
		super(`Note ${noteId} changed since it was loaded`);
		this.name = 'NoteConflictError';
	}
}

/** Timestamps compare at millisecond precision (Postgres keeps microseconds, JS Dates do not). */
function sameMillisecond(left: Date, right: Date): boolean {
	return Math.floor(left.getTime()) === Math.floor(right.getTime());
}

/**
 * Changes the fields given (`undefined` leaves a field alone).
 *
 * `contentJson` (TipTap) must describe the same text as `content` (markdown). The browser sends
 * both on every save. A caller that sends `content` without `contentJson` (the CLI, sprint 034-CL)
 * clears `contentJson`, so the editor reloads from the new markdown rather than showing the old
 * TipTap document, and the word count is taken from the markdown. An explicit `null` clears it.
 * A new `contractId` moves the note; its ID keeps its prefix (journeys P-07). Ownership of the
 * target contract is the route's check.
 */
export async function updateNoteForUser(
	userId: string,
	noteId: string,
	title?: string,
	content?: string,
	contentJson?: string | null,
	contractId?: string,
	expectedUpdatedAt?: Date
) {
	const updateData: {
		title?: string | null;
		content?: string | null;
		contentJson?: string | null;
		contractId?: string;
		wordCount?: number;
		updatedAt: Date;
	} = {
		updatedAt: new Date()
	};

	if (title !== undefined) {
		updateData.title = encryptNullable(title);
	}
	if (content !== undefined) {
		updateData.content = encryptNullable(content);
	}
	if (typeof contentJson === 'string') {
		updateData.contentJson = encryptNullable(contentJson);
		updateData.wordCount = calculateWordCountFromJson(contentJson);
	} else if (content !== undefined || contentJson === null) {
		updateData.contentJson = null;
		if (content !== undefined) updateData.wordCount = calculateWordCountFromMarkdown(content ?? '');
	}
	if (contractId !== undefined) {
		updateData.contractId = contractId;
	}

	// A trashed note cannot be changed (404) until it is restored
	const ownedNote = and(eq(notes.id, noteId), eq(notes.userId, userId), notInTrash);

	// Optimistic concurrency: with `expectedUpdatedAt`, the row is locked, compared and
	// only then updated, so a save based on an outdated copy (another tab) is refused.
	const results = await database.transaction(async (transaction) => {
		if (expectedUpdatedAt) {
			const current = await transaction
				.select({ updatedAt: notes.updatedAt })
				.from(notes)
				.where(ownedNote)
				.for('update');
			if (current.length === 0) return [];
			if (!sameMillisecond(current[0].updatedAt, expectedUpdatedAt)) {
				throw new NoteConflictError(noteId, current[0].updatedAt);
			}
		}
		return transaction.update(notes).set(updateData).where(ownedNote).returning();
	});
	return decryptOptionalNote(results[0]);
}

// Delete is a move to the trash; trash, restore and purge live in note-trash.ts (sprint 037-CL)
export { deleteNoteForUser, restoreNoteForUser, listTrashedNotesForUser } from './note-trash';

/**
 * Links a time entry to a note. Throws for a note in the trash (sprint 037-CL), as for a missing one
 * (the foreign key); the description-link callers ignore that failure. Links made before the note
 * went to the trash are kept and come back with it.
 */
export async function linkTimeEntryToNote(noteId: string, timeEntryId: string, headingAnchor?: string) {
	const live = await database.select({ id: notes.id }).from(notes).where(and(eq(notes.id, noteId), notInTrash)).limit(1);
	if (live.length === 0) throw new Error(`Note ${noteId} not found`);
	const results = await database
		.insert(noteTimeEntries)
		.values({ noteId, timeEntryId, headingAnchor: headingAnchor ?? null })
		.returning();
	return results[0];
}

export async function unlinkTimeEntryFromNote(noteId: string, timeEntryId: string) {
	const results = await database
		.delete(noteTimeEntries)
		.where(and(eq(noteTimeEntries.noteId, noteId), eq(noteTimeEntries.timeEntryId, timeEntryId)))
		.returning();
	return results[0] ?? null;
}

export async function getLinkedTimeEntriesForNote(noteId: string, userId: string) {
	const rows = await database
		.select({
			timeEntryId: noteTimeEntries.timeEntryId,
			noteId: noteTimeEntries.noteId,
			headingAnchor: noteTimeEntries.headingAnchor,
			date: timeEntries.date,
			description: timeEntries.description,
			durationMinutes: timeEntries.durationMinutes,
			contractId: timeEntries.contractId,
			contractName: contracts.name,
			clientName: clients.name,
			clientColorIndex: clients.colorIndex,
		})
		.from(noteTimeEntries)
		.innerJoin(timeEntries, eq(noteTimeEntries.timeEntryId, timeEntries.id))
		.innerJoin(contracts, eq(timeEntries.contractId, contracts.id))
		.innerJoin(clients, eq(contracts.clientId, clients.id))
		.where(
			and(
				eq(noteTimeEntries.noteId, noteId),
				eq(timeEntries.userId, userId)
			)
		)
		.orderBy(desc(timeEntries.date));

	return rows.map((row) => ({
		...row,
		description: decryptNullable(row.description, 'time_entries.description'),
		contractName: decryptText(row.contractName, 'contracts.name'),
		clientName: decryptText(row.clientName, 'clients.name')
	}));
}

// Search, autocomplete ranking and title lookup live in note-search.ts
export { searchNotesForUser, getNoteTitlesForUser } from './note-search';

// Re-export from shared utility so existing server imports keep working
export { extractPreviewLines } from '#lib/utils/extract-preview-lines.ts';
