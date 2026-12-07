/**
 * Where a time entry sits in its day, and the time its card shows (owner request 2026-12-07).
 *
 * An entry's clock time is its `startTime`: the start of a range, a timer's start, or the moment
 * a total-only entry was made. A legacy entry with no start falls back to the local clock time of
 * its `createdAt`. Entries in a day sort by that clock time, then by `createdAt`; an entry with
 * neither (an offline-queued legacy create) goes last.
 *
 * The one rule for every day list: the server sorts week and range listings with it (in the
 * caller's timezone) and the week view sorts each day with it again in the browser's own zone, so
 * offline-projected entries land in the same place.
 */

import { formatTimeRange } from './duration';

export type OrderableEntry = {
	id?: string;
	startTime: string | null;
	endTime?: string | null;
	/** An ISO timestamp (JSON) or a Date (server rows); absent on offline-queued creates */
	createdAt?: string | Date | null;
};

/** `HH:MM:SS` on the 24-hour clock for `instant` in `timeZone` (default: the runtime's own zone). */
export function clockTimeIn(instant: Date, timeZone?: string): string {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone,
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hourCycle: 'h23'
	}).formatToParts(instant);
	const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? '00';
	return `${part('hour')}:${part('minute')}:${part('second')}`;
}

/** `HH:MM` or `HH:MM:SS` as `HH:MM:SS`. */
function fullClockTime(time: string): string {
	return time.length === 5 ? `${time}:00` : time.substring(0, 8);
}

function createdAtMillis(entry: OrderableEntry): number | null {
	if (!entry.createdAt) return null;
	const millis = new Date(entry.createdAt).getTime();
	return Number.isNaN(millis) ? null : millis;
}

/** The entry's place in its day as `HH:MM:SS`: its start, else its creation's local clock time. */
export function entryClockTime(entry: OrderableEntry, timeZone?: string): string | null {
	if (entry.startTime) return fullClockTime(entry.startTime);
	const millis = createdAtMillis(entry);
	return millis === null ? null : clockTimeIn(new Date(millis), timeZone);
}

/** Day order: clock time ascending (none last), then creation, then id for a stable tie-break. */
export function compareEntriesInDay(first: OrderableEntry, second: OrderableEntry, timeZone?: string): number {
	const firstTime = entryClockTime(first, timeZone);
	const secondTime = entryClockTime(second, timeZone);
	if (firstTime !== secondTime) {
		if (firstTime === null) return 1;
		if (secondTime === null) return -1;
		return firstTime < secondTime ? -1 : 1;
	}
	const firstCreated = createdAtMillis(first) ?? Number.POSITIVE_INFINITY;
	const secondCreated = createdAtMillis(second) ?? Number.POSITIVE_INFINITY;
	if (firstCreated !== secondCreated) return firstCreated < secondCreated ? -1 : 1;
	return (first.id ?? '').localeCompare(second.id ?? '');
}

/** A sorted copy of one day's entries (see `compareEntriesInDay`). */
export function sortDayEntries<Entry extends OrderableEntry>(entries: readonly Entry[], timeZone?: string): Entry[] {
	return [...entries].sort((first, second) => compareEntriesInDay(first, second, timeZone));
}

/**
 * The time under an entry's duration: `09:00-10:30` for a range, else a single `14:05` (when a
 * total-only entry was started or made, or a legacy entry's creation time); null when unknown.
 */
export function formatEntryTime(entry: OrderableEntry, timeZone?: string): string | null {
	const range = formatTimeRange(entry.startTime, entry.endTime ?? null);
	if (range) return range;
	return entryClockTime(entry, timeZone)?.substring(0, 5) ?? null;
}
