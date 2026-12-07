import { describe, it, expect } from 'vitest';
import {
	NO_RANGE_SPLIT_REASON,
	QUEUED_SPLIT_REASON,
	TOO_SHORT_SPLIT_REASON,
	buildEntrySplitRequest,
	entryInterval,
	entrySplitBlockedReason,
	entrySplitMinutes,
	initialEntrySplitContent,
	initialEntrySplitTimes,
	missingContracts,
	newEntrySplitRequestId,
	type SplittableEntry
} from './entry-split';
import { MINUTE_MS, momentFromLocal, withBoundary, withEnd, withStart } from './split-times';

const entry: SplittableEntry = {
	id: 'entry-1',
	date: '2026-11-07',
	startTime: '09:00:00',
	endTime: '11:00:00',
	durationMinutes: 120,
	contractId: 'contract-1',
	deliverableId: 'deliverable-1',
	workTypeId: null,
	description: 'Workshop [[20261107-1]]'
};
const at = (time: string, date = '2026-11-07') => momentFromLocal(date, time);

describe('entryInterval', () => {
	it('reads From and To on the entry day', () => {
		expect(entryInterval(entry)).toEqual({ start: at('09:00'), end: at('11:00') });
	});

	it('puts an end before the start on the next day', () => {
		expect(entryInterval({ ...entry, startTime: '23:30:00', endTime: '00:30:00' })).toEqual({ start: at('23:30'), end: at('00:30', '2026-11-08') });
	});

	it('is null for a duration-only entry', () => {
		expect(entryInterval({ ...entry, startTime: null, endTime: null })).toBeNull();
	});
});

describe('entrySplitBlockedReason', () => {
	it('allows an entry with a range of two minutes or more', () => {
		expect(entrySplitBlockedReason(entry, false)).toBe('');
		expect(entrySplitBlockedReason({ ...entry, endTime: '09:02:00' }, false)).toBe('');
	});

	it('explains why a split is not possible', () => {
		expect(entrySplitBlockedReason({ ...entry, startTime: null, endTime: null }, false)).toBe(NO_RANGE_SPLIT_REASON);
		expect(entrySplitBlockedReason({ ...entry, endTime: '09:01:00' }, false)).toBe(TOO_SHORT_SPLIT_REASON);
		expect(entrySplitBlockedReason(entry, true)).toBe(QUEUED_SPLIT_REASON);
	});
});

describe('initial state', () => {
	it('cuts halfway on a whole minute, with a fixed end', () => {
		expect(initialEntrySplitTimes(entry)).toEqual({ start: at('09:00'), boundary: at('10:00'), end: at('11:00') });
		expect(initialEntrySplitTimes({ ...entry, endTime: '09:05:00' })?.boundary).toBe(at('09:02'));
	});

	it('gives the left card the whole package and the right card the classification only', () => {
		expect(initialEntrySplitContent(entry)).toEqual({
			left: { contractId: 'contract-1', deliverableId: 'deliverable-1', workTypeId: '', description: 'Workshop [[20261107-1]]' },
			right: { contractId: 'contract-1', deliverableId: 'deliverable-1', workTypeId: '', description: '' }
		});
	});
});

describe('entrySplitMinutes', () => {
	const times = initialEntrySplitTimes(entry)!;

	it('adds up to the entry minutes when From and To are the entry own', () => {
		expect(entrySplitMinutes(entry, withBoundary(times, at('09:25')))).toEqual({ left: 25, right: 95 });
		// A typed duration that does not match the range is kept as the total
		expect(entrySplitMinutes({ ...entry, durationMinutes: 100 }, times)).toEqual({ left: 60, right: 40 });
	});

	it('measures the right part once the outer From or To moved', () => {
		expect(entrySplitMinutes(entry, withEnd(times, at('11:30')))).toEqual({ left: 60, right: 90 });
		expect(entrySplitMinutes(entry, withStart(times, at('08:30')))).toEqual({ left: 90, right: 60 });
	});
});

describe('buildEntrySplitRequest', () => {
	const { left, right } = initialEntrySplitContent(entry);
	const times = initialEntrySplitTimes(entry)!;

	it('sends the expected From / To and the boundary, not the untouched outer moments', () => {
		const request = buildEntrySplitRequest(entry, times, left, { ...right, description: 'Write-up' }, 'split-entry-1');
		expect(request).toEqual({
			clientRequestId: 'split-entry-1',
			expectedStartedAt: '2026-11-07T09:00:00',
			expectedEndedAt: '2026-11-07T11:00:00',
			boundary: '2026-11-07T10:00:00',
			first: { contractId: 'contract-1', deliverableId: 'deliverable-1', workTypeId: null, description: 'Workshop [[20261107-1]]' },
			second: { contractId: 'contract-1', deliverableId: 'deliverable-1', workTypeId: null, description: 'Write-up' }
		});
	});

	it('sends moved outer moments, across midnight too', () => {
		const late = { ...entry, startTime: '23:00:00', endTime: '01:00:00' };
		const lateTimes = withEnd(initialEntrySplitTimes(late)!, at('01:30', '2026-11-08'));
		const request = buildEntrySplitRequest(late, lateTimes, left, right, 'split-entry-2');
		expect(request.expectedEndedAt).toBe('2026-11-08T01:00:00');
		expect(request.boundary).toBe('2026-11-08T00:00:00');
		expect(request.end).toBe('2026-11-08T01:30:00');
		expect(request.start).toBeUndefined();
		// A blank description is none
		expect(request.second.description).toBeNull();
	});

	it('refuses an entry without a range', () => {
		expect(() => buildEntrySplitRequest({ ...entry, startTime: null }, { ...times, end: times.start + MINUTE_MS }, left, right, 'x')).toThrow(NO_RANGE_SPLIT_REASON);
	});
});

describe('helpers', () => {
	it('names a card without a contract', () => {
		expect(missingContracts({ contractId: 'c', deliverableId: '', workTypeId: '', description: '' }, { contractId: '', deliverableId: '', workTypeId: '', description: '' })).toEqual({
			left: false,
			right: true
		});
	});

	it('makes request ids the server accepts', () => {
		expect(newEntrySplitRequestId()).toMatch(/^split-entry-[0-9a-f-]{36}$/);
	});
});
