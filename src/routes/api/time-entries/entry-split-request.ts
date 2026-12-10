/**
 * Splitting a saved entry (`POST /api/time-entries/[id]/split`): reading the body and the pure
 * wall-clock rules, without touching the database. The route checks references and runs the
 * transaction (`#lib/server/db/queries/time-entry-split.ts`).
 *
 * Moments are the caller's local `YYYY-MM-DDTHH:MM[:SS]`, as in the timer split (sprint 056-DR).
 * The first part is `start..boundary`, the second `boundary..end`; `start` and `end` default to the
 * entry's own (the outer From / To can be moved in the same request).
 */
import { calculateTimerDurationMinutes } from '#lib/server/db/queries/timer-duration.ts';
import type { EntrySplitContent, EntrySplitRequest } from '#lib/server/db/queries/time-entry-split.ts';
import { parseExpectedMoment, parseLocalMoment, sameMoment } from '../timer/timer-moments';
import { MAXIMUM_TIMER_SECONDS, wallClockSeconds, type LocalMoment } from '../timer/timer-start-rules';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

export type EntrySplitProblem = { code: string; message: string };
export type EntrySplitRequestResult = { ok: true; request: EntrySplitRequest } | { ok: false; problem: EntrySplitProblem };

const invalid = (message: string, code = 'invalid_split'): EntrySplitRequestResult => ({ ok: false, problem: { code, message } });

function optionalText(value: unknown): string | null | undefined {
	if (value === undefined || value === null || value === '') return null;
	return typeof value === 'string' ? value : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** One part's content: a contract is required (each part is a saved entry); empty text is none. */
function readPart(value: unknown, side: 'first' | 'second'): EntrySplitContent | EntrySplitProblem {
	if (!isObject(value)) return { code: 'invalid_split', message: `${side} must be { contractId, deliverableId?, workTypeId?, description? }` };
	const contractId = optionalText(value.contractId);
	const deliverableId = optionalText(value.deliverableId);
	const workTypeId = optionalText(value.workTypeId);
	const description = optionalText(value.description);
	if (contractId === undefined || deliverableId === undefined || workTypeId === undefined || description === undefined) {
		return { code: 'invalid_split', message: `${side} contractId, deliverableId, workTypeId and description must be text` };
	}
	if (!contractId || !UUID_PATTERN.test(contractId)) return { code: 'contract_required', message: `The ${side} part needs a contract` };
	return { contractId, deliverableId, workTypeId, description };
}

function readOptionalMoment(value: unknown): LocalMoment | null | undefined {
	if (value === undefined || value === null) return undefined;
	return parseLocalMoment(value);
}

export function readEntrySplitRequest(body: Record<string, unknown>): EntrySplitRequestResult {
	if (typeof body.clientRequestId !== 'string' || !REQUEST_ID_PATTERN.test(body.clientRequestId)) {
		return invalid('clientRequestId is required: 1-100 letters, digits, dots, colons, dashes or underscores', 'invalid_client_request_id');
	}
	const expectedStartedAt = parseExpectedMoment(body.expectedStartedAt);
	const expectedEndedAt = parseExpectedMoment(body.expectedEndedAt);
	if (!expectedStartedAt || !expectedEndedAt) {
		return invalid('expectedStartedAt and expectedEndedAt must be YYYY-MM-DDTHH:MM[:SS] (the times the client shows)');
	}
	const boundary = parseLocalMoment(body.boundary);
	if (!boundary) return invalid('boundary must be YYYY-MM-DDTHH:MM[:SS]', 'invalid_boundary');
	const start = readOptionalMoment(body.start);
	const end = readOptionalMoment(body.end);
	if (start === null || end === null) return invalid('start and end, when sent, must be YYYY-MM-DDTHH:MM[:SS]', 'invalid_boundary');

	const first = readPart(body.first, 'first');
	if ('code' in first) return { ok: false, problem: first };
	const second = readPart(body.second, 'second');
	if ('code' in second) return { ok: false, problem: second };

	return {
		ok: true,
		request: { clientRequestId: body.clientRequestId, expectedStartedAt, expectedEndedAt, start, boundary, end, first, second }
	};
}

/**
 * Null when the parts are in order (start < boundary < end) and each is shorter than a day
 * (durations are computed from times of day, so a part cannot span 24 hours).
 */
export function entrySplitIntervalProblem(interval: { start: LocalMoment; boundary: LocalMoment; end: LocalMoment }): EntrySplitProblem | null {
	const startSeconds = wallClockSeconds(interval.start);
	const boundarySeconds = wallClockSeconds(interval.boundary);
	const endSeconds = wallClockSeconds(interval.end);
	if (boundarySeconds <= startSeconds) return { code: 'boundary_outside', message: 'The second part must start after the first part starts.' };
	if (endSeconds <= boundarySeconds) return { code: 'boundary_outside', message: 'The second part must end after it starts.' };
	if (boundarySeconds - startSeconds >= MAXIMUM_TIMER_SECONDS) return { code: 'interval_too_long', message: 'The first part would be 24 hours or longer.' };
	if (endSeconds - boundarySeconds >= MAXIMUM_TIMER_SECONDS) return { code: 'interval_too_long', message: 'The second part would be 24 hours or longer.' };
	return null;
}

/**
 * Minutes for the two parts. Each part is measured as a timer is (seconds rounded up, at least 1).
 * When the outer interval is the entry's own, the second part is the entry's minutes less the
 * first's, so a split never changes the total (the separate rounding could add a minute).
 */
export function entrySplitMinutes(parts: {
	start: LocalMoment;
	boundary: LocalMoment;
	end: LocalMoment;
	original: { start: LocalMoment; end: LocalMoment; durationMinutes: number };
}): { first: number; second: number } {
	const first = calculateTimerDurationMinutes(parts.start.time, parts.boundary.time);
	const measuredSecond = calculateTimerDurationMinutes(parts.boundary.time, parts.end.time);
	const keepsOuter = sameMoment(parts.start, parts.original.start) && sameMoment(parts.end, parts.original.end);
	const remainder = parts.original.durationMinutes - first;
	return { first, second: keepsOuter && remainder >= 1 ? remainder : measuredSecond };
}
