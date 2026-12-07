import { describe, it, expect } from 'vitest';
import { entrySplitIntervalProblem, entrySplitMinutes, readEntrySplitRequest } from './entry-split-request';

const contractId = '1c8f5d3b-6e2a-4b9f-8d4c-3a7e9f2b5c8d';
const otherContractId = '2d9a6e4c-7f3b-4c1a-9e5d-4b8f1a3c6d9e';
const base = {
	clientRequestId: 'split-entry-abc',
	expectedStartedAt: '2026-11-07T09:00',
	expectedEndedAt: '2026-11-07T11:00:00',
	boundary: '2026-11-07T10:15',
	first: { contractId, description: 'Workshop [[20261107-1]]' },
	second: { contractId: otherContractId, deliverableId: '', description: '' }
};
const at = (date: string, time: string) => ({ date, time });

describe('readEntrySplitRequest', () => {
	it('reads both parts, the boundary and the expected times', () => {
		const result = readEntrySplitRequest(base);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.request.boundary).toEqual(at('2026-11-07', '10:15:00'));
		// Expected moments keep the precision sent
		expect(result.request.expectedStartedAt).toEqual(at('2026-11-07', '09:00'));
		expect(result.request.expectedEndedAt).toEqual(at('2026-11-07', '11:00:00'));
		expect(result.request.start).toBeUndefined();
		expect(result.request.end).toBeUndefined();
		expect(result.request.first).toEqual({ contractId, deliverableId: null, workTypeId: null, description: 'Workshop [[20261107-1]]' });
		expect(result.request.second).toEqual({ contractId: otherContractId, deliverableId: null, workTypeId: null, description: null });
	});

	it('reads moved outer start and end', () => {
		const result = readEntrySplitRequest({ ...base, start: '2026-11-07T08:45', end: '2026-11-07T11:30:00' });
		expect(result.ok && result.request.start).toEqual(at('2026-11-07', '08:45:00'));
		expect(result.ok && result.request.end).toEqual(at('2026-11-07', '11:30:00'));
	});

	it.each([
		[{ clientRequestId: undefined }, 'invalid_client_request_id'],
		[{ clientRequestId: 'has space' }, 'invalid_client_request_id'],
		[{ expectedStartedAt: undefined }, 'invalid_split'],
		[{ expectedEndedAt: '11:00' }, 'invalid_split'],
		[{ boundary: '2026-11-07 10:15' }, 'invalid_boundary'],
		[{ start: 'yesterday' }, 'invalid_boundary'],
		[{ first: undefined }, 'invalid_split'],
		[{ first: { description: 'no contract' } }, 'contract_required'],
		[{ second: { contractId: 'not-a-uuid' } }, 'contract_required'],
		[{ second: { contractId, description: 42 } }, 'invalid_split']
	])('refuses %o with %s', (change, code) => {
		const result = readEntrySplitRequest({ ...base, ...change });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problem.code).toBe(code);
	});
});

describe('entrySplitIntervalProblem', () => {
	it('accepts a boundary strictly inside', () => {
		expect(entrySplitIntervalProblem({ start: at('2026-11-07', '09:00:00'), boundary: at('2026-11-07', '10:00:00'), end: at('2026-11-07', '11:00:00') })).toBeNull();
	});

	it('accepts a part crossing midnight', () => {
		expect(entrySplitIntervalProblem({ start: at('2026-11-07', '23:00:00'), boundary: at('2026-11-08', '00:30:00'), end: at('2026-11-08', '01:00:00') })).toBeNull();
	});

	it.each([
		['at the start', at('2026-11-07', '09:00:00'), 'boundary_outside'],
		['before the start', at('2026-11-07', '08:00:00'), 'boundary_outside'],
		['at the end', at('2026-11-07', '11:00:00'), 'boundary_outside'],
		['after the end', at('2026-11-07', '12:00:00'), 'boundary_outside']
	])('refuses a boundary %s', (_label, boundary, code) => {
		expect(entrySplitIntervalProblem({ start: at('2026-11-07', '09:00:00'), boundary, end: at('2026-11-07', '11:00:00') })?.code).toBe(code);
	});

	it('refuses a part of 24 hours or more', () => {
		expect(entrySplitIntervalProblem({ start: at('2026-11-06', '09:00:00'), boundary: at('2026-11-07', '09:00:00'), end: at('2026-11-07', '10:00:00') })?.code).toBe(
			'interval_too_long'
		);
	});
});

describe('entrySplitMinutes', () => {
	const original = { start: at('2026-11-07', '09:00:37'), end: at('2026-11-07', '10:00:12'), durationMinutes: 60 };

	it('keeps the total when the outer interval is the entry own (no extra rounded minute)', () => {
		const minutes = entrySplitMinutes({ start: original.start, boundary: at('2026-11-07', '09:30:00'), end: original.end, original });
		// 29:23 rounds up to 30; measured alone the second (30:12) would be 31
		expect(minutes).toEqual({ first: 30, second: 30 });
	});

	it('keeps a total that does not match the times (a duration typed by hand)', () => {
		const typed = { start: at('2026-11-07', '09:00:00'), end: at('2026-11-07', '11:00:00'), durationMinutes: 100 };
		expect(entrySplitMinutes({ start: typed.start, boundary: at('2026-11-07', '10:00:00'), end: typed.end, original: typed })).toEqual({ first: 60, second: 40 });
	});

	it('measures the second part when the outer interval moved', () => {
		const minutes = entrySplitMinutes({ start: original.start, boundary: at('2026-11-07', '09:30:00'), end: at('2026-11-07', '10:15:00'), original });
		expect(minutes).toEqual({ first: 30, second: 45 });
	});

	it('measures the second part when the total would leave it nothing', () => {
		const short = { start: at('2026-11-07', '09:00:00'), end: at('2026-11-07', '10:00:00'), durationMinutes: 20 };
		expect(entrySplitMinutes({ start: short.start, boundary: at('2026-11-07', '09:30:00'), end: short.end, original: short })).toEqual({ first: 30, second: 30 });
	});

	it('measures across midnight', () => {
		const late = { start: at('2026-11-07', '23:30:00'), end: at('2026-11-08', '00:30:00'), durationMinutes: 60 };
		expect(entrySplitMinutes({ start: late.start, boundary: at('2026-11-08', '00:10:00'), end: late.end, original: late })).toEqual({ first: 40, second: 20 });
	});
});
