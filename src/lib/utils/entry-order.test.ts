import { describe, it, expect } from 'vitest';
import { clockTimeIn, compareEntriesInDay, entryClockTime, formatEntryTime, sortDayEntries } from './entry-order';

// 2026-12-07 13:05:09 UTC is 13:05:09 in London (GMT) and 08:05:09 in New York (EST)
const AFTERNOON_UTC = '2026-12-07T13:05:09.000Z';

describe('clockTimeIn', () => {
	it('gives HH:MM:SS on the 24-hour clock in the zone asked for', () => {
		expect(clockTimeIn(new Date(AFTERNOON_UTC), 'Europe/London')).toBe('13:05:09');
		expect(clockTimeIn(new Date(AFTERNOON_UTC), 'America/New_York')).toBe('08:05:09');
		expect(clockTimeIn(new Date('2026-12-07T00:00:00.000Z'), 'UTC')).toBe('00:00:00');
	});
});

describe('entryClockTime', () => {
	it('is the start time when there is one, padded to seconds', () => {
		expect(entryClockTime({ startTime: '09:00:00', endTime: '10:00:00' })).toBe('09:00:00');
		expect(entryClockTime({ startTime: '14:05', endTime: null })).toBe('14:05:00');
	});

	it('falls back to the local clock time of createdAt for a legacy entry', () => {
		expect(entryClockTime({ startTime: null, createdAt: AFTERNOON_UTC }, 'Europe/London')).toBe('13:05:09');
		expect(entryClockTime({ startTime: null, createdAt: new Date(AFTERNOON_UTC) }, 'America/New_York')).toBe('08:05:09');
	});

	it('is null with neither', () => {
		expect(entryClockTime({ startTime: null })).toBeNull();
	});
});

describe('sortDayEntries', () => {
	it('orders ranges, totals with a start and legacy rows by their clock time', () => {
		const entries = [
			{ id: 'queued', startTime: null },
			{ id: 'total-1405', startTime: '14:05:00', endTime: null, createdAt: '2026-12-07T14:05:00.000Z' },
			{ id: 'legacy-1305', startTime: null, endTime: null, createdAt: AFTERNOON_UTC },
			{ id: 'range-0900', startTime: '09:00:00', endTime: '10:30:00', createdAt: '2026-12-07T18:00:00.000Z' },
			{ id: 'range-1600', startTime: '16:00:00', endTime: '17:00:00', createdAt: '2026-12-07T08:00:00.000Z' }
		];
		expect(sortDayEntries(entries, 'Europe/London').map((entry) => entry.id)).toEqual([
			'range-0900',
			'legacy-1305',
			'total-1405',
			'range-1600',
			'queued'
		]);
		// In New York the legacy row was made at 08:05, before the 09:00 range
		expect(sortDayEntries(entries, 'America/New_York').map((entry) => entry.id)[0]).toBe('legacy-1305');
	});

	it('breaks a tie on clock time by creation, then id, and never mutates its input', () => {
		const entries = [
			{ id: 'b', startTime: '09:00:00', createdAt: '2026-12-07T10:00:00.000Z' },
			{ id: 'a', startTime: '09:00:00', createdAt: '2026-12-07T09:00:00.000Z' },
			{ id: 'c', startTime: '09:00:00', createdAt: '2026-12-07T09:00:00.000Z' }
		];
		expect(sortDayEntries(entries).map((entry) => entry.id)).toEqual(['a', 'c', 'b']);
		expect(entries.map((entry) => entry.id)).toEqual(['b', 'a', 'c']);
		expect(compareEntriesInDay(entries[1], entries[1])).toBe(0);
	});
});

describe('formatEntryTime', () => {
	it('shows a range for start and end', () => {
		expect(formatEntryTime({ startTime: '09:00:00', endTime: '10:30:00' })).toBe('09:00-10:30');
	});

	it('shows one time for a total with a start (an overridden range keeps its start)', () => {
		expect(formatEntryTime({ startTime: '14:05:00', endTime: null })).toBe('14:05');
	});

	it('shows the creation time for a legacy total, and nothing when unknown', () => {
		expect(formatEntryTime({ startTime: null, endTime: null, createdAt: AFTERNOON_UTC }, 'Europe/London')).toBe('13:05');
		expect(formatEntryTime({ startTime: null, endTime: null })).toBeNull();
	});
});
