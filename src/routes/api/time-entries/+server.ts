import { json } from '@sveltejs/kit';
import { createTimeEntryOnce, listTimeEntriesInRange } from '#lib/server/db/queries/time-entries.ts';
import { getNoteForUser, linkTimeEntryToNote } from '#lib/server/db/queries/notes.ts';
import { extractDescriptionLinks } from '#lib/utils/reconcile-description-links.ts';
import { apiError } from '#lib/server/api-errors.ts';
import { readClientRequestId, readJsonObject, requestTimezoneOrServer } from '#lib/server/api-request.ts';
import { clockTimeIn } from '#lib/utils/entry-order.ts';
import { entryReferenceProblem, isValidDate, readDurationFields, UUID_PATTERN } from './entry-input';
import type { RequestHandler } from './$types';

const MAX_RANGE_DAYS = 366;

/**
 * GET /api/time-entries?from=YYYY-MM-DD&to=YYYY-MM-DD[&contractId=]
 *
 * Non-draft entries in an inclusive date range (at most 366 days), with contract, client,
 * deliverable and work type names. For machine clients; the UI uses the week-shaped endpoints.
 * Each day's entries are in day order (`#lib/utils/entry-order.ts`, caller's `X-Timezone` / `?tz=`).
 */
export const GET: RequestHandler = async ({ url, request, locals }) => {
	const currentUser = locals.user;
	if (!currentUser) return apiError(401, 'Unauthorized');

	const fromDate = url.searchParams.get('from');
	const toDate = url.searchParams.get('to');
	if (!isValidDate(fromDate) || !isValidDate(toDate)) {
		return apiError(400, 'from and to are required as YYYY-MM-DD', 'invalid_range');
	}
	const rangeDays = (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000;
	if (rangeDays < 0 || rangeDays >= MAX_RANGE_DAYS) {
		return apiError(400, `to must be on or after from, and the range at most ${MAX_RANGE_DAYS} days`, 'invalid_range');
	}
	const contractId = url.searchParams.get('contractId') ?? undefined;
	if (contractId !== undefined && !UUID_PATTERN.test(contractId)) {
		return apiError(400, 'contractId must be a UUID', 'invalid_contract');
	}

	const entries = await listTimeEntriesInRange(currentUser.id, fromDate, toDate, contractId, requestTimezoneOrServer(url, request));
	const totalMinutes = entries.reduce((sum, entry) => sum + entry.durationMinutes, 0);
	return json({ from: fromDate, to: toDate, totalMinutes, entries });
};

/**
 * POST /api/time-entries — create a manual time entry.
 *
 * Body: `{ date, contractId, durationMinutes | duration, deliverableId?, workTypeId?, description?,
 * startTime?, endTime?, noteId? }`. `duration` takes the same text as the UI's time fields
 * (`1h30m`, `1.5`, `1:30`, `90m`, `9:00-10:30`; a range also sets start and end times).
 * `noteId` links the entry to a note by appending `[[noteId]]` to the description, which is how
 * the UI records entry–note links; an unknown note is a 404 and nothing is created.
 * A contract that is not the caller's is a 403 `contract_forbidden`; a deliverable not on that
 * contract is a 400 `deliverable_mismatch`, a work type not under that deliverable (or given
 * without one) a 400 `work_type_mismatch`. `clientRequestId` (optional, sprint 045-CL): the caller's own
 * ID for the entry; a second create with the same one answers 200 with the first entry, unchanged.
 * An entry given only a total (no range, no `startTime`) is stamped with the time it was made as
 * its start, on the caller's clock (`X-Timezone` / `?tz=`, else the server's zone); its `endTime`
 * stays null. Browser clients send their own `startTime`.
 */
export const POST: RequestHandler = async ({ url, request, locals }) => {
	const currentUser = locals.user;
	if (!currentUser) return apiError(401, 'Unauthorized');

	const parsedBody = await readJsonObject(request);
	if (!parsedBody.ok) return parsedBody.response;
	const body = parsedBody.body;
	const { date, contractId, noteId } = body;
	const requestIdResult = readClientRequestId(body.clientRequestId);
	if (!requestIdResult.ok) return requestIdResult.response;
	const deliverableId = typeof body.deliverableId === 'string' && body.deliverableId ? body.deliverableId : null;
	const workTypeId = typeof body.workTypeId === 'string' && body.workTypeId ? body.workTypeId : null;
	let description = typeof body.description === 'string' ? body.description : '';

	const durationFields = readDurationFields(body);
	if (durationFields instanceof Response) return durationFields;

	if (!date || !durationFields || !contractId) {
		return apiError(400, 'Missing required fields: date, durationMinutes (or duration), contractId');
	}
	if (!isValidDate(date)) return apiError(400, 'date must be YYYY-MM-DD', 'invalid_date');
	if (typeof contractId !== 'string') return apiError(400, 'contractId must be a UUID', 'invalid_contract');
	const referenceProblem = await entryReferenceProblem({ userId: currentUser.id, contractId, deliverableId, workTypeId });
	if (referenceProblem) return referenceProblem;

	if (noteId !== undefined && noteId !== null && noteId !== '') {
		const note = await getNoteForUser(String(noteId), currentUser.id);
		if (!note) return apiError(404, `Note ${noteId} not found`, 'note_not_found');
		const reference = `[[${note.id}]]`;
		if (!description.includes(reference)) {
			description = description ? `${description} ${reference}` : reference;
		}
	}

	const endTime = (typeof body.endTime === 'string' && body.endTime) || durationFields.endTime || null;
	// A total alone: the time it was made, on the caller's clock (never alongside a lone end)
	const startTime =
		(typeof body.startTime === 'string' && body.startTime) ||
		durationFields.startTime ||
		(endTime ? null : clockTimeIn(new Date(), requestTimezoneOrServer(url, request)));

	const { entry, created } = await createTimeEntryOnce({
		userId: currentUser.id,
		contractId,
		deliverableId,
		workTypeId,
		date,
		durationMinutes: durationFields.durationMinutes,
		description: description || null,
		startTime,
		endTime,
		isDraft: false,
		clientRequestId: requestIdResult.clientRequestId
	});
	// The same clientRequestId again (a retried create): the first entry, unchanged
	if (!created) return json({ success: true, entry }, { status: 200 });

	// Reconcile wiki-link references in description
	for (const link of extractDescriptionLinks(description)) {
		try {
			await linkTimeEntryToNote(link.noteId, entry.id, link.headingAnchor);
		} catch {
			// Silently ignore if note doesn't exist
		}
	}

	return json({ success: true, entry }, { status: 201 });
};
