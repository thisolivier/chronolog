/**
 * Splitting a saved time entry in one transaction (`POST /api/time-entries/[id]/split`).
 *
 * The entry keeps its row (its id, so anything holding it stays valid) and becomes the first part
 * `start..boundary`; a new entry is the second part `boundary..end`. Each part takes its own
 * contract, deliverable, work type and description, and note links follow the descriptions'
 * `[[links]]` (the first part's are reconciled, the second's are made new), as every entry write
 * does. Both or nothing.
 *
 * Idempotency: the request's `clientRequestId` goes on the new second entry. The row is locked
 * first, so a retry (or the same request twice at once) waits, then finds that entry and answers
 * with the first outcome (`replayed: true`) without writing. A unique-index race reruns, which
 * replays. A stale screen (the entry's times changed since it loaded) gets 409 `entry_changed`.
 */
import { and, eq } from 'drizzle-orm';
import { database, timeEntries } from '#lib/server/db/index.ts';
import { decryptNullable, encryptNullable } from '#lib/server/crypto/server-cipher.ts';
import { isUniqueViolation } from '#lib/server/admin-actions.ts';
import type { BatchTransaction } from '#lib/server/batch/run-batch.ts';
import { extractDescriptionLinks } from '#lib/utils/reconcile-description-links.ts';
import { linkTimeEntryToNotesInTransaction, reconcileTimeEntryLinksInTransaction } from './time-entries-batch';
import { lockUserEntry } from './timer-draft';
import { momentMatches, type ExpectedMoment } from './timer-draft-rules';

type TimeEntryRow = typeof timeEntries.$inferSelect;
type LocalMoment = { date: string; time: string };

export type EntrySplitContent = {
	contractId: string;
	deliverableId: string | null;
	workTypeId: string | null;
	description: string | null;
};

export type EntrySplitRequest = {
	clientRequestId: string;
	/** The times the client shows, compared at the precision sent */
	expectedStartedAt: ExpectedMoment;
	expectedEndedAt: ExpectedMoment;
	/** New outer start / end; undefined keeps the entry's */
	start?: LocalMoment;
	boundary: LocalMoment;
	end?: LocalMoment;
	first: EntrySplitContent;
	second: EntrySplitContent;
};

/** The entry's interval, the request's resolved parts, and the minutes they get (the route's pure rules). */
export type EntrySplitPlan = (entry: { start: LocalMoment; end: LocalMoment; durationMinutes: number }) =>
	| { ok: true; start: LocalMoment; end: LocalMoment; minutes: { first: number; second: number } }
	| { ok: false; status: 400; code: string; message: string };

/** Where an entry starts and ends (the next day when the end time is before the start). */
export type EntryInterval = (row: { date: string; startTime: string | null; endTime: string | null }) => { start: LocalMoment; end: LocalMoment } | null;

export type EntrySplitOutcome = { ok: true; replayed: boolean; first: TimeEntryRow; second: TimeEntryRow };
export type EntrySplitRefusal = { ok: false; status: 400 | 404 | 409; code: string; message: string };

const decrypt = (row: TimeEntryRow): TimeEntryRow => ({ ...row, description: decryptNullable(row.description, 'time_entries.description') });

async function findSecondPart(transaction: BatchTransaction, userId: string, clientRequestId: string): Promise<TimeEntryRow | null> {
	const [row] = await transaction
		.select()
		.from(timeEntries)
		.where(and(eq(timeEntries.userId, userId), eq(timeEntries.clientRequestId, clientRequestId)))
		.limit(1);
	return row ?? null;
}

async function splitInTransaction(
	transaction: BatchTransaction,
	userId: string,
	entryId: string,
	request: EntrySplitRequest,
	interval: EntryInterval,
	plan: EntrySplitPlan
): Promise<EntrySplitOutcome | EntrySplitRefusal> {
	const entry = await lockUserEntry(transaction, entryId, userId);
	if (!entry) return { ok: false, status: 404, code: 'not_found', message: 'Time entry not found' };

	const replayed = await findSecondPart(transaction, userId, request.clientRequestId);
	if (replayed) return { ok: true, replayed: true, first: decrypt(entry), second: decrypt(replayed) };

	if (entry.isDraft) {
		return { ok: false, status: 409, code: 'is_draft', message: 'This is the running or stopped timer: split it from the timer' };
	}
	const current = interval(entry);
	if (!current) {
		return { ok: false, status: 400, code: 'no_time_range', message: 'Only an entry with a From and To time can be split' };
	}
	const startMatches = momentMatches({ date: entry.date, time: entry.startTime }, request.expectedStartedAt);
	const endMatches = momentMatches(current.end, request.expectedEndedAt);
	if (!startMatches || !endMatches) {
		return { ok: false, status: 409, code: 'entry_changed', message: 'This entry changed since the screen loaded; reload it and try again' };
	}
	const planned = plan({ ...current, durationMinutes: entry.durationMinutes });
	if (!planned.ok) return planned;

	const { first, second } = request;
	const [firstRow] = await transaction
		.update(timeEntries)
		.set({
			...first,
			description: encryptNullable(first.description),
			date: planned.start.date,
			startTime: planned.start.time,
			endTime: request.boundary.time,
			durationMinutes: planned.minutes.first,
			updatedAt: new Date()
		})
		.where(eq(timeEntries.id, entry.id))
		.returning();
	await reconcileTimeEntryLinksInTransaction(transaction, entry.id, first.description);

	const [secondRow] = await transaction
		.insert(timeEntries)
		.values({
			...second,
			userId,
			description: encryptNullable(second.description),
			date: request.boundary.date,
			startTime: request.boundary.time,
			endTime: planned.end.time,
			durationMinutes: planned.minutes.second,
			isDraft: false,
			clientRequestId: request.clientRequestId
		})
		.returning();
	await linkTimeEntryToNotesInTransaction(transaction, secondRow.id, extractDescriptionLinks(second.description ?? ''));

	return { ok: true, replayed: false, first: decrypt(firstRow), second: decrypt(secondRow) };
}

/** Splits the saved entry; on any refusal nothing is written. */
export async function splitSavedTimeEntry(
	userId: string,
	entryId: string,
	request: EntrySplitRequest,
	interval: EntryInterval,
	plan: EntrySplitPlan
): Promise<EntrySplitOutcome | EntrySplitRefusal> {
	const run = () => database.transaction((transaction) => splitInTransaction(transaction, userId, entryId, request, interval, plan));
	try {
		return await run();
	} catch (failure) {
		// The same clientRequestId raced in on another row: run again, which replays the first outcome
		if (!isUniqueViolation(failure)) throw failure;
		return run();
	}
}
