import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listNotesForUser, createNoteOnce, extractPreviewLines } from '#lib/server/db/queries/notes.ts';
import { extractMarkdownPreviewLines } from '#lib/utils/markdown-preview-lines.ts';
import { noteDisplayTitle } from '#lib/utils/note-display-title.ts';
import { wikiLinkPreviewOptions } from '#lib/server/db/queries/wiki-link-titles.ts';
import { apiError } from '#lib/server/api-errors.ts';
import { readClientRequestId, readJsonObject, readRequestTimezone } from '#lib/server/api-request.ts';
import { contractBelongsToUser } from '#lib/server/db/queries/contracts.ts';
import { updateNoteLinks } from '#lib/server/db/queries/note-links.ts';
import { isCalendarDate, localDateString, noonInTimezone } from '#lib/utils/local-calendar.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/notes[?contractId=X | ?clientId=X | ?all=true][&updatedSince=ISO-8601]
 *
 * Lists the user's notes (one contract's when `contractId` is given, every contract of one client
 * when `clientId` is given (sprint 039-CL); only those changed after `updatedSince` when given),
 * pinned first (most recently pinned on top), then by updatedAt desc. At least one filter is
 * required; `all=true` (sprint 051-UI) is the explicit opt-in for every note of every contract,
 * active and archived, newest change first with pins not floated (the all-notes view). Like the
 * other filters it is not paginated. Notes without TipTap JSON (created over the API) preview from their markdown.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	const currentUser = locals.user;
	if (!currentUser) throw error(401, 'Unauthorized');

	const contractId = url.searchParams.get('contractId') ?? undefined;
	const clientId = url.searchParams.get('clientId') ?? undefined;
	const updatedSinceParam = url.searchParams.get('updatedSince');
	const allNotes = url.searchParams.get('all') === 'true';
	if (!contractId && !clientId && !updatedSinceParam && !allNotes) {
		return apiError(400, 'contractId, clientId, all=true or updatedSince is required', 'bad_request');
	}
	if (allNotes && (contractId || clientId)) {
		return apiError(400, 'all=true cannot be combined with contractId or clientId', 'bad_request');
	}
	if (contractId && !UUID_PATTERN.test(contractId)) {
		return apiError(400, 'contractId must be a UUID', 'invalid_contract');
	}
	if (clientId && !UUID_PATTERN.test(clientId)) {
		return apiError(400, 'clientId must be a UUID', 'invalid_client');
	}
	let updatedSince: Date | undefined;
	if (updatedSinceParam) {
		updatedSince = new Date(updatedSinceParam);
		if (Number.isNaN(updatedSince.getTime())) {
			return apiError(400, 'updatedSince must be an ISO date or date-time', 'invalid_date');
		}
	}

	const notesList = await listNotesForUser(currentUser.id, { contractId, clientId, updatedSince, newestFirst: allNotes });
	// Wiki-links in titles and previews read as their target's title (sprint 043-CL)
	const previewOptions = await wikiLinkPreviewOptions(currentUser.id, notesList);

	// Return only the fields needed for the list view
	const notes = notesList.map((note) => {
		const preview = note.contentJson
			? extractPreviewLines(note.contentJson, previewOptions)
			: extractMarkdownPreviewLines(note.content, previewOptions);
		return {
			id: note.id,
			contractId: note.contractId,
			title: note.title,
			displayTitle: noteDisplayTitle(note.title, note.contentJson, previewOptions) ?? (preview.firstLine || null),
			isPinned: note.pinnedAt !== null,
			pinnedAt: note.pinnedAt,
			createdAt: note.createdAt,
			updatedAt: note.updatedAt,
			firstLine: preview.firstLine,
			secondLine: preview.secondLine,
			// Set when the browser's offline outbox made it (its temp ID), so the browser can tell a
			// note it still has queued from the copy already on the server (sprint 045-CL)
			...(note.clientRequestId ? { clientRequestId: note.clientRequestId } : {})
		};
	});

	return json({ notes });
};

/**
 * POST /api/notes
 *
 * Creates a new note with auto-generated ID (`SHORTCODE.YYYYMMDD.SEQ`, the date in the caller's
 * timezone from `X-Timezone` or `?tz=`, as for `GET /api/me`). 403 when the contract is not the
 * caller's. Body: { contractId, title?, content?, contentJson?, createdAt? } — `content` is markdown.
 *
 * `createdAt` (`YYYY-MM-DD`, sprint 034-CL) backdates the note: its ID carries that date and
 * `created_at` is noon of that day in the caller's timezone (`updated_at` stays now). Today is
 * the same as leaving it out. A future day or anything not a calendar date is 400 `invalid_date`.
 * The creation date cannot be changed later: the ID would have to change.
 *
 * `clientRequestId` (optional, sprint 045-CL) is the caller's own ID for the note (the browser's offline
 * outbox sends its temp ID): a second create with the same `clientRequestId` answers 200 with the note
 * the first one made, unchanged, instead of making another.
 *
 * `wordCount` comes from `contentJson` when given, else from the markdown (sprint 037-CL), and the
 * markdown's `[[id]]` wiki-links are indexed for backlinks.
 */
export const POST: RequestHandler = async ({ locals, request, url }) => {
	const currentUser = locals.user;
	if (!currentUser) throw error(401, 'Unauthorized');

	const parsedBody = await readJsonObject(request);
	if (!parsedBody.ok) return parsedBody.response;
	const { contractId, title, content, contentJson, createdAt } = parsedBody.body;
	const requestIdResult = readClientRequestId(parsedBody.body.clientRequestId);
	if (!requestIdResult.ok) return requestIdResult.response;

	if (!contractId) return apiError(400, 'contractId is required');
	if (typeof contractId !== 'string' || !UUID_PATTERN.test(contractId)) {
		return apiError(400, 'contractId must be a UUID', 'invalid_contract');
	}
	for (const [fieldName, value] of Object.entries({ title, content, contentJson })) {
		if (value !== undefined && value !== null && typeof value !== 'string') {
			return apiError(400, `${fieldName} must be text`, 'bad_request');
		}
	}
	if (!(await contractBelongsToUser(contractId, currentUser.id))) {
		return apiError(403, 'That contract does not belong to you', 'contract_forbidden');
	}

	const timezoneResult = readRequestTimezone(url, request);
	if (!timezoneResult.ok) return timezoneResult.response;

	const clock: { timezone: string; now?: Date } = { timezone: timezoneResult.timezone };
	if (createdAt !== undefined && createdAt !== null) {
		if (typeof createdAt !== 'string' || !isCalendarDate(createdAt)) {
			return apiError(400, 'createdAt must be a calendar date, YYYY-MM-DD', 'invalid_date');
		}
		const today = localDateString(new Date(), timezoneResult.timezone);
		if (createdAt > today) {
			return apiError(400, `createdAt ${createdAt} is in the future (today is ${today})`, 'invalid_date');
		}
		if (createdAt < today) clock.now = noonInTimezone(createdAt, timezoneResult.timezone);
	}

	const { note, created } = await createNoteOnce(
		currentUser.id,
		contractId,
		{
			title: (title as string | null) ?? undefined,
			content: (content as string | null) ?? undefined,
			contentJson: (contentJson as string | null) ?? undefined,
			clientRequestId: requestIdResult.clientRequestId
		},
		clock
	);
	// The same clientRequestId again (a retried create): the first note, unchanged
	if (!created) return json({ note }, { status: 200 });
	// Index `[[id]]` wiki-links in the markdown, as PUT/PATCH do, so a note written over the API
	// (the CLI) shows up in its targets' backlinks from the start (sprint 037-CL)
	if (typeof content === 'string' && content) await updateNoteLinks(note.id, content);

	return json({ note }, { status: 201 });
};
