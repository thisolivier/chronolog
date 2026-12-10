import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { apiError } from '#lib/server/api-errors.ts';
import { readJsonObject } from '#lib/server/api-request.ts';
import { getTimeEntryForUser } from '#lib/server/db/queries/time-entries.ts';
import { splitSavedTimeEntry } from '#lib/server/db/queries/time-entry-split.ts';
import { entryReferenceProblem, UUID_PATTERN } from '../../entry-input';
import { entrySplitIntervalProblem, entrySplitMinutes, readEntrySplitRequest } from '../../entry-split-request';
import { draftEndMoment, draftStartMoment } from '../../../timer/timer-moments';

/**
 * POST /api/time-entries/[id]/split — split a saved entry in two, in one transaction. The entry
 * becomes the first part `start..boundary` (same id) and a new entry the second `boundary..end`,
 * each with its own content. Body:
 * `{ clientRequestId, expectedStartedAt, expectedEndedAt, start?, boundary, end?,
 *    first: { contractId, deliverableId?, workTypeId?, description? }, second: { … } }`,
 * moments as local `YYYY-MM-DDTHH:MM[:SS]`; `start` / `end` default to the entry's own. With the
 * outer interval unchanged the two parts' minutes add up to the entry's.
 * 200 `{ replayed, first, second }` (the two entries with contract and client names).
 * Errors (nothing written): 400 `invalid_split` / `invalid_boundary` / `invalid_client_request_id`
 * / `contract_required` / `boundary_outside` / `interval_too_long` / `no_time_range` (a
 * duration-only entry), the reference errors of every entry write (403 `contract_forbidden`, 400
 * `deliverable_mismatch` / `work_type_mismatch`), 404 `not_found`, 409 `is_draft` (the timer: use
 * `POST /api/timer/split`), 409 `entry_changed` (its times are not the expected ones).
 * A retry with the same `clientRequestId` answers the first outcome with `replayed: true`.
 */
export const POST: RequestHandler = async ({ locals, params, request }) => {
	const currentUser = locals.user;
	if (!currentUser) return apiError(401, 'Unauthorized');
	if (!UUID_PATTERN.test(params.id)) return apiError(404, 'Time entry not found', 'not_found');

	const parsedBody = await readJsonObject(request);
	if (!parsedBody.ok) return parsedBody.response;
	const parsed = readEntrySplitRequest(parsedBody.body);
	if (!parsed.ok) return apiError(400, parsed.problem.message, parsed.problem.code);
	const splitRequest = parsed.request;

	// One validation on every write path (sprint 032-CL)
	for (const content of [splitRequest.first, splitRequest.second]) {
		const referenceProblem = await entryReferenceProblem({ userId: currentUser.id, ...content });
		if (referenceProblem) return referenceProblem;
	}

	const outcome = await splitSavedTimeEntry(
		currentUser.id,
		params.id,
		splitRequest,
		(row) => {
			const start = draftStartMoment(row);
			const end = draftEndMoment(row);
			return start && end ? { start, end } : null;
		},
		(entry) => {
			const start = splitRequest.start ?? entry.start;
			const end = splitRequest.end ?? entry.end;
			const problem = entrySplitIntervalProblem({ start, boundary: splitRequest.boundary, end });
			if (problem) return { ok: false, status: 400, ...problem };
			const minutes = entrySplitMinutes({ start, boundary: splitRequest.boundary, end, original: entry });
			return { ok: true, start, end, minutes };
		}
	);
	if (!outcome.ok) return apiError(outcome.status, outcome.message, outcome.code);

	const [first, second] = await Promise.all([
		getTimeEntryForUser(outcome.first.id, currentUser.id),
		getTimeEntryForUser(outcome.second.id, currentUser.id)
	]);
	return json({ replayed: outcome.replayed, first, second });
};
