import { json } from '@sveltejs/kit';
import { database } from '#lib/server/db/index.ts';
import { deleteTimeEntry, getTimeEntryForUser, updateTimeEntry } from '#lib/server/db/queries/time-entries.ts';
import { reconcileTimeEntryLinksInTransaction } from '#lib/server/db/queries/time-entries-batch.ts';
import { apiError } from '#lib/server/api-errors.ts';
import { readJsonObject } from '#lib/server/api-request.ts';
import { entryReferenceProblem, isValidDate, readDurationFields, UUID_PATTERN } from '../entry-input';
import type { RequestHandler } from './$types';

type EntryUpdate = Parameters<typeof updateTimeEntry>[2];

/** GET: one of the caller's entries with contract, client, deliverable and work type names. */
export const GET: RequestHandler = async ({ params, locals }) => {
	const currentUser = locals.user;
	if (!currentUser) return apiError(401, 'Unauthorized');
	if (!UUID_PATTERN.test(params.id)) return apiError(404, 'Entry not found', 'not_found');

	const entry = await getTimeEntryForUser(params.id, currentUser.id);
	if (!entry) return apiError(404, 'Entry not found', 'not_found');
	return json({ entry });
};

/**
 * PUT or PATCH: partial update of a time entry. Body (all optional): `contractId`,
 * `deliverableId` / `workTypeId` (null clears), `date`, `durationMinutes` or `duration` text,
 * `description`, `startTime`, `endTime`. A new total (`durationMinutes`, or `duration` that is
 * not a range) keeps the entry's start time and clears its end time, unless the body sets them
 * itself; a range sets both. Times on a timer (a draft) are a 409 `entry_is_timer`. When the body names a contract, deliverable or work
 * type, the merged entry (current values plus the changes) must hold together: a contract that is
 * not the caller's is a 403, a deliverable off the contract a 400 `deliverable_mismatch`, a work
 * type not under the deliverable a 400 `work_type_mismatch`. `[[note-id]]` references in a new
 * description are re-linked.
 */
const updateEntry: RequestHandler = async ({ params, request, locals }) => {
	const currentUser = locals.user;
	if (!currentUser) return apiError(401, 'Unauthorized');

	const { id } = params;
	if (!UUID_PATTERN.test(id)) return apiError(404, 'Entry not found or unauthorized', 'not_found');

	const parsedBody = await readJsonObject(request);
	if (!parsedBody.ok) return parsedBody.response;
	const body = parsedBody.body;
	const updateData: EntryUpdate = {};

	if (body.contractId !== undefined) {
		if (typeof body.contractId !== 'string') return apiError(400, 'contractId must be a UUID', 'invalid_contract');
		updateData.contractId = body.contractId;
	}
	// null is a valid value here: it clears the deliverable / work type
	if (body.deliverableId !== undefined) updateData.deliverableId = (body.deliverableId as string) || null;
	if (body.workTypeId !== undefined) updateData.workTypeId = (body.workTypeId as string) || null;
	if (body.date !== undefined) {
		if (!isValidDate(body.date)) return apiError(400, 'date must be YYYY-MM-DD', 'invalid_date');
		updateData.date = body.date;
	}

	const durationFields = readDurationFields(body);
	if (durationFields instanceof Response) return durationFields;
	if (durationFields) {
		updateData.durationMinutes = durationFields.durationMinutes;
		if (durationFields.startTime) {
			updateData.startTime = durationFields.startTime;
			updateData.endTime = durationFields.endTime;
		} else {
			// A plain total keeps the start (the entry keeps its place in the day and shows that
			// one time) and clears the end: the old range would no longer add up
			updateData.endTime = null;
		}
	}
	if (body.description !== undefined) {
		if (body.description !== null && typeof body.description !== 'string') {
			return apiError(400, 'description must be text', 'bad_request');
		}
		updateData.description = body.description;
	}
	if (body.startTime !== undefined) updateData.startTime = body.startTime as string | null;
	if (body.endTime !== undefined) updateData.endTime = body.endTime as string | null;

	if (Object.keys(updateData).length === 0) return apiError(400, 'No fields to update');

	// Validate the merged result whenever a reference is in the body, so a new deliverable with
	// the entry's stale work type is rejected rather than silently kept
	const touchesReferences =
		updateData.contractId !== undefined || updateData.deliverableId !== undefined || updateData.workTypeId !== undefined;
	const touchesTimes =
		updateData.durationMinutes !== undefined || updateData.startTime !== undefined || updateData.endTime !== undefined;
	const existing = touchesReferences || touchesTimes ? await getTimeEntryForUser(id, currentUser.id) : null;
	// A timer's times belong to the timer routes: clearing a stopped timer's end here would make
	// it look running again (a running timer is a draft with no end)
	if (touchesTimes && existing?.isDraft) {
		return apiError(409, 'This entry is a timer; change its times with the timer (/api/timer)', 'entry_is_timer');
	}
	if (touchesReferences) {
		if (!existing) return apiError(404, 'Entry not found or unauthorized', 'not_found');
		const referenceProblem = await entryReferenceProblem({
			userId: currentUser.id,
			contractId: updateData.contractId ?? existing.contractId,
			deliverableId: updateData.deliverableId !== undefined ? updateData.deliverableId : existing.deliverableId,
			workTypeId: updateData.workTypeId !== undefined ? updateData.workTypeId : existing.workTypeId
		});
		if (referenceProblem) return referenceProblem;
	}

	const updated = await updateTimeEntry(id, currentUser.id, updateData);
	if (!updated) return apiError(404, 'Entry not found or unauthorized', 'not_found');

	// Reconcile wiki-link references in description
	if (body.description !== undefined) {
		const description = (body.description as string | null) || null;
		await database.transaction((transaction) => reconcileTimeEntryLinksInTransaction(transaction, id, description));
	}

	return json({ success: true, entry: updated });
};

export const PUT = updateEntry;
export const PATCH = updateEntry;

/** DELETE: remove one of the caller's time entries. */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	const currentUser = locals.user;
	if (!currentUser) return apiError(401, 'Unauthorized');

	const { id } = params;
	if (!UUID_PATTERN.test(id)) return apiError(404, 'Entry not found or unauthorized', 'not_found');

	const deleted = await deleteTimeEntry(id, currentUser.id);
	if (!deleted) return apiError(404, 'Entry not found or unauthorized', 'not_found');

	return json({ success: true, deleted });
};
