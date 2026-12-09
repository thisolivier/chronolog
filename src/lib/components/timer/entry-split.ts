/**
 * Splitting a saved entry (pure): the same two-card times and content as the timer split
 * (`split-times.ts`), for an entry that is already logged. Both parts are saved together in one
 * request (`POST /api/time-entries/[id]/split`); the entry keeps its id as the first part.
 *
 * - Only an entry with a From and To can be split (a duration-only entry has no moment to cut at).
 * - The right part ends at the entry's end (never live), and starts with the entry's
 *   classification but no description: each part is a saved entry and needs a contract.
 * - With the outer From / To untouched, the right part's minutes are the entry's less the left's,
 *   so the day and week totals do not move (the server applies the same rule).
 */
import {
	MINUTE_MS,
	initialSplitTimes,
	localMomentString,
	momentFromLocal,
	partMinutes,
	type SplitContent,
	type SplitTimes
} from './split-times';
import type { SplitTimeEntryInput } from '#lib/services/types.ts';

export type SplittableEntry = {
	id: string;
	date: string;
	startTime: string | null;
	endTime: string | null;
	durationMinutes: number;
	contractId: string;
	deliverableId?: string | null;
	workTypeId?: string | null;
	description: string | null;
};

export const NO_RANGE_SPLIT_REASON = 'Give this entry a From and To time to split it';
export const TOO_SHORT_SPLIT_REASON = 'This entry is too short to split';
export const QUEUED_SPLIT_REASON = 'This entry has changes waiting to be sent';

/** The entry's From and To as local moments (an end before the start is on the next day); null without a range */
export function entryInterval(entry: SplittableEntry): { start: number; end: number } | null {
	if (!entry.startTime || !entry.endTime) return null;
	const start = momentFromLocal(entry.date, entry.startTime);
	let end = momentFromLocal(entry.date, entry.endTime);
	if (end <= start) end += 24 * 60 * MINUTE_MS;
	return { start, end };
}

/** Why Split is unavailable for this entry ('' when it can be split) */
export function entrySplitBlockedReason(entry: SplittableEntry, isQueued: boolean): string {
	if (isQueued) return QUEUED_SPLIT_REASON;
	const interval = entryInterval(entry);
	if (!interval) return NO_RANGE_SPLIT_REASON;
	if (interval.end - interval.start < 2 * MINUTE_MS) return TOO_SHORT_SPLIT_REASON;
	return '';
}

/** The first boundary: halfway, on a whole minute */
export function initialEntrySplitTimes(entry: SplittableEntry): SplitTimes | null {
	const interval = entryInterval(entry);
	return interval ? initialSplitTimes(interval.start, interval.end, interval.end) : null;
}

/** The entry's package for the left card; the right card gets its classification, no description */
export function initialEntrySplitContent(entry: SplittableEntry): { left: SplitContent; right: SplitContent } {
	const classification = {
		contractId: entry.contractId,
		deliverableId: entry.deliverableId ?? '',
		workTypeId: entry.workTypeId ?? ''
	};
	return { left: { ...classification, description: entry.description ?? '' }, right: { ...classification, description: '' } };
}

function keepsOuterInterval(entry: SplittableEntry, times: SplitTimes): boolean {
	const interval = entryInterval(entry);
	return Boolean(interval && interval.start === times.start && interval.end === times.end);
}

/** Minutes each card shows, as the server will save them */
export function entrySplitMinutes(entry: SplittableEntry, times: SplitTimes): { left: number; right: number } {
	const end = times.end ?? times.boundary;
	const left = Math.max(1, partMinutes(times.start, times.boundary));
	const measuredRight = Math.max(1, partMinutes(times.boundary, end));
	const remainder = entry.durationMinutes - left;
	return { left, right: keepsOuterInterval(entry, times) && remainder >= 1 ? remainder : measuredRight };
}

/** Which card still lacks a contract (each part is a saved entry) */
export function missingContracts(left: SplitContent, right: SplitContent): { left: boolean; right: boolean } {
	return { left: !left.contractId, right: !right.contractId };
}

function partOf(content: SplitContent) {
	return {
		contractId: content.contractId,
		deliverableId: content.deliverableId || null,
		workTypeId: content.workTypeId || null,
		description: content.description.trim() ? content.description : null
	};
}

/** The request body: expected From / To are the entry's as shown; outer moves only when edited */
export function buildEntrySplitRequest(
	entry: SplittableEntry,
	times: SplitTimes,
	left: SplitContent,
	right: SplitContent,
	clientRequestId: string
): SplitTimeEntryInput {
	const interval = entryInterval(entry);
	if (!interval || times.end === null) throw new Error(NO_RANGE_SPLIT_REASON);
	return {
		clientRequestId,
		expectedStartedAt: localMomentString(interval.start),
		expectedEndedAt: localMomentString(interval.end),
		...(times.start !== interval.start ? { start: localMomentString(times.start) } : {}),
		boundary: localMomentString(times.boundary),
		...(times.end !== interval.end ? { end: localMomentString(times.end) } : {}),
		first: partOf(left),
		second: partOf(right)
	};
}

/** One id per split attempt, reused by its retries (the server makes the second entry once) */
export function newEntrySplitRequestId(): string {
	return `split-entry-${crypto.randomUUID()}`;
}
