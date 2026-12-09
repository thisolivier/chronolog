import { eq, and, between, asc } from 'drizzle-orm';
import { database, timeEntries, contracts, clients, deliverables, workTypes } from '#lib/server/db/index.ts';
import { calculateTimerDurationMinutes } from './timer-duration';
import { isUniqueViolation } from '#lib/server/admin-actions.ts';
import { decryptNullable, decryptText, encryptNullable } from '#lib/server/crypto/server-cipher.ts';
import { compareEntriesInDay } from '#lib/utils/entry-order.ts';

type TimeEntryRow = typeof timeEntries.$inferSelect;

/** `time_entries.description` is encrypted at rest; decrypt rows leaving this module. */
function decryptTimeEntry(row: TimeEntryRow): TimeEntryRow {
	return { ...row, description: decryptNullable(row.description, 'time_entries.description') };
}

function decryptOptionalTimeEntry(row: TimeEntryRow | undefined): TimeEntryRow | null {
	return row ? decryptTimeEntry(row) : null;
}

/** Decrypts the description plus the joined contract and client names. */
function decryptTimeEntryWithContext(row: TimeEntryWithContext): TimeEntryWithContext {
	return {
		...row,
		description: decryptNullable(row.description, 'time_entries.description'),
		contractName: decryptText(row.contractName, 'contracts.name'),
		clientName: decryptText(row.clientName, 'clients.name')
	};
}

/** Shape returned by time entry queries that join related tables */
export type TimeEntryWithContext = {
	id: string;
	userId: string;
	contractId: string;
	deliverableId: string | null;
	workTypeId: string | null;
	date: string;
	startTime: string | null;
	endTime: string | null;
	durationMinutes: number;
	description: string | null;
	isDraft: boolean;
	createdAt: Date;
	updatedAt: Date;
	/** The offline outbox's temp ID when the browser created it that way (sprint 045-CL) */
	clientRequestId: string | null;
	contractName: string;
	clientId: string;
	clientName: string;
	clientShortCode: string;
	clientColorIndex: number;
	deliverableName: string | null;
	workTypeName: string | null;
};

/** Base select with joins for full context */
function timeEntrySelectWithContext() {
	return database
		.select({
			id: timeEntries.id,
			userId: timeEntries.userId,
			contractId: timeEntries.contractId,
			deliverableId: timeEntries.deliverableId,
			workTypeId: timeEntries.workTypeId,
			date: timeEntries.date,
			startTime: timeEntries.startTime,
			endTime: timeEntries.endTime,
			durationMinutes: timeEntries.durationMinutes,
			description: timeEntries.description,
			isDraft: timeEntries.isDraft,
			createdAt: timeEntries.createdAt,
			updatedAt: timeEntries.updatedAt,
			clientRequestId: timeEntries.clientRequestId,
			contractName: contracts.name,
			clientId: clients.id,
			clientName: clients.name,
			clientShortCode: clients.shortCode,
			clientColorIndex: clients.colorIndex,
			deliverableName: deliverables.name,
			workTypeName: workTypes.name
		})
		.from(timeEntries)
		.innerJoin(contracts, eq(timeEntries.contractId, contracts.id))
		.innerJoin(clients, eq(contracts.clientId, clients.id))
		.leftJoin(deliverables, eq(timeEntries.deliverableId, deliverables.id))
		.leftJoin(workTypes, eq(timeEntries.workTypeId, workTypes.id));
}

/**
 * Date, then the day order (`#lib/utils/entry-order.ts`): start time, else the creation's local
 * clock time in `timeZone` (the caller's; default the server's), then creation.
 */
function sortByDateAndDayOrder(rows: TimeEntryWithContext[], timeZone?: string): TimeEntryWithContext[] {
	return rows.sort((first, second) =>
		first.date === second.date ? compareEntriesInDay(first, second, timeZone) : first.date < second.date ? -1 : 1
	);
}

/** List all time entries for a week (7-day range starting from weekStart), in day order */
export async function listTimeEntriesForWeek(
	userId: string,
	weekStart: string,
	timeZone?: string
): Promise<TimeEntryWithContext[]> {
	const weekEndDate = new Date(weekStart);
	weekEndDate.setDate(weekEndDate.getDate() + 6);
	const weekEnd = weekEndDate.toISOString().split('T')[0];

	const rows = await timeEntrySelectWithContext()
		.where(
			and(
				eq(timeEntries.userId, userId),
				between(timeEntries.date, weekStart, weekEnd),
				eq(timeEntries.isDraft, false)
			)
		)
		.orderBy(asc(timeEntries.date), asc(timeEntries.createdAt));
	return sortByDateAndDayOrder(rows.map(decryptTimeEntryWithContext), timeZone);
}

/**
 * Non-draft entries between two dates inclusive (`YYYY-MM-DD`), optionally for one contract, in
 * day order (see `listTimeEntriesForWeek`).
 * Used by `GET /api/time-entries?from=&to=` (machine clients; sprint 028-CL).
 */
export async function listTimeEntriesInRange(
	userId: string,
	fromDate: string,
	toDate: string,
	contractId?: string,
	timeZone?: string
): Promise<TimeEntryWithContext[]> {
	const conditions = [
		eq(timeEntries.userId, userId),
		between(timeEntries.date, fromDate, toDate),
		eq(timeEntries.isDraft, false)
	];
	if (contractId) conditions.push(eq(timeEntries.contractId, contractId));

	const rows = await timeEntrySelectWithContext()
		.where(and(...conditions))
		.orderBy(asc(timeEntries.date), asc(timeEntries.createdAt));
	return sortByDateAndDayOrder(rows.map(decryptTimeEntryWithContext), timeZone);
}

/** One of the user's entries with contract, client, deliverable and work type names, or null. */
export async function getTimeEntryForUser(
	entryId: string,
	userId: string
): Promise<TimeEntryWithContext | null> {
	const rows = await timeEntrySelectWithContext()
		.where(and(eq(timeEntries.id, entryId), eq(timeEntries.userId, userId)))
		.limit(1);
	return rows[0] ? decryptTimeEntryWithContext(rows[0]) : null;
}

/** Create a new time entry */
export async function createTimeEntry(data: NewTimeEntry) {
	return (await createTimeEntryOnce(data)).entry;
}

type NewTimeEntry = {
	userId: string;
	contractId: string;
	deliverableId?: string | null;
	workTypeId?: string | null;
	date: string;
	startTime?: string | null;
	endTime?: string | null;
	durationMinutes: number;
	description?: string | null;
	isDraft?: boolean;
	/** The creating client's own ID (sprint 045-CL); a repeat returns the first entry */
	clientRequestId?: string | null;
};

async function findTimeEntryByRequestId(userId: string, clientRequestId: string) {
	const rows = await database
		.select()
		.from(timeEntries)
		.where(and(eq(timeEntries.userId, userId), eq(timeEntries.clientRequestId, clientRequestId)))
		.limit(1);
	return rows[0] ? decryptTimeEntry(rows[0]) : null;
}


/** Create an entry; a second create with the same `clientRequestId` returns the first (`created: false`) */
export async function createTimeEntryOnce(data: NewTimeEntry): Promise<{ entry: TimeEntryRow; created: boolean }> {
	if (data.clientRequestId) {
		const existing = await findTimeEntryByRequestId(data.userId, data.clientRequestId);
		if (existing) return { entry: existing, created: false };
	}
	try {
		const results = await database
			.insert(timeEntries)
			.values({ ...data, clientRequestId: data.clientRequestId ?? null, description: encryptNullable(data.description) })
			.returning();
		return { entry: decryptTimeEntry(results[0]), created: true };
	} catch (insertError) {
		// The same client ID arrived twice at once: the other request made it
		if (data.clientRequestId && isUniqueViolation(insertError)) {
			const existing = await findTimeEntryByRequestId(data.userId, data.clientRequestId);
			if (existing) return { entry: existing, created: false };
		}
		throw insertError;
	}
}

/** Update an existing time entry (scoped by userId for security) */
export async function updateTimeEntry(
	entryId: string,
	userId: string,
	data: {
		contractId?: string;
		deliverableId?: string | null;
		workTypeId?: string | null;
		date?: string;
		startTime?: string | null;
		endTime?: string | null;
		durationMinutes?: number;
		description?: string | null;
		isDraft?: boolean;
	}
) {
	const results = await database
		.update(timeEntries)
		.set({ ...data, description: encryptNullable(data.description), updatedAt: new Date() })
		.where(and(eq(timeEntries.id, entryId), eq(timeEntries.userId, userId)))
		.returning();
	return decryptOptionalTimeEntry(results[0]);
}

/** Delete a time entry (scoped by userId for security) */
export async function deleteTimeEntry(entryId: string, userId: string) {
	const results = await database
		.delete(timeEntries)
		.where(and(eq(timeEntries.id, entryId), eq(timeEntries.userId, userId)))
		.returning();
	return decryptOptionalTimeEntry(results[0]);
}

/** Get the current draft/running timer entry for a user */
export async function getRunningTimer(userId: string) {
	const results = await timeEntrySelectWithContext()
		.where(and(eq(timeEntries.userId, userId), eq(timeEntries.isDraft, true)))
		.limit(1);
	return results[0] ? decryptTimeEntryWithContext(results[0]) : null;
}

/** Server-local `YYYY-MM-DD` (never the UTC date from toISOString). */
function serverLocalDate(now: Date): string {
	const month = String(now.getMonth() + 1).padStart(2, '0');
	const day = String(now.getDate()).padStart(2, '0');
	return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Start a new timer — creates a draft entry dated and timed by the user's local clock
 * (sent by the browser), falling back to the server's local clock.
 */
export async function startTimer(
	userId: string,
	contractId: string,
	localStart: { date?: string; startTime?: string } = {}
) {
	const now = new Date();
	const currentDate = localStart.date ?? serverLocalDate(now);
	const currentTime = localStart.startTime ?? now.toTimeString().split(' ')[0]; // HH:MM:SS

	const results = await database
		.insert(timeEntries)
		.values({
			userId,
			contractId,
			date: currentDate,
			startTime: currentTime,
			durationMinutes: 0,
			isDraft: true
		})
		.returning();
	return decryptTimeEntry(results[0]);
}

/** Stop a running timer — sets end_time=now, calculates duration */
export async function stopTimer(entryId: string, userId: string, localEndTime?: string) {
	const now = new Date();
	const currentTime = localEndTime ?? now.toTimeString().split(' ')[0];

	// First get the entry to calculate duration
	const existing = await database
		.select()
		.from(timeEntries)
		.where(and(eq(timeEntries.id, entryId), eq(timeEntries.userId, userId), eq(timeEntries.isDraft, true)))
		.limit(1);

	const entry = existing[0];
	if (!entry || !entry.startTime) return null;

	// Duration from full seconds, rounded up, never 0 (see timer-duration.ts)
	const durationMinutes = calculateTimerDurationMinutes(entry.startTime, currentTime);

	const results = await database
		.update(timeEntries)
		.set({
			endTime: currentTime,
			durationMinutes,
			updatedAt: new Date()
		})
		.where(and(eq(timeEntries.id, entryId), eq(timeEntries.userId, userId)))
		.returning();
	return decryptOptionalTimeEntry(results[0]);
}
