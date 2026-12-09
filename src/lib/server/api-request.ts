/**
 * Request readers shared by the `/api/*` routes (sprint 029-CL).
 *
 * - `readJsonObject` parses a JSON object body; a missing, malformed or non-object body becomes a
 *   400 in the shared `{ error, code, message }` shape instead of an unhandled 500.
 * - `readRequestTimezone` resolves the caller's IANA timezone from `?tz=` or `X-Timezone`
 *   (the CLI and the browser both send the header), falling back to the server's zone;
 *   `requestTimezoneOrServer` is the lenient form (an unknown zone falls back too).
 */

import { apiError } from './api-errors';
import { isValidTimezone } from '#lib/utils/local-calendar.ts';

export type JsonObjectResult =
	| { ok: true; body: Record<string, unknown> }
	| { ok: false; response: Response };

export async function readJsonObject(request: Request): Promise<JsonObjectResult> {
	let parsed: unknown;
	try {
		parsed = await request.json();
	} catch {
		return { ok: false, response: apiError(400, 'Invalid JSON body', 'invalid_json') };
	}
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return { ok: false, response: apiError(400, 'Body must be a JSON object', 'invalid_json') };
	}
	return { ok: true, body: parsed as Record<string, unknown> };
}

export type TimezoneResult = { ok: true; timezone: string } | { ok: false; response: Response };

export function serverTimezone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function readRequestTimezone(url: URL, request: Request): TimezoneResult {
	const requested = url.searchParams.get('tz') ?? request.headers.get('x-timezone');
	if (!requested) return { ok: true, timezone: serverTimezone() };
	if (!isValidTimezone(requested)) {
		return { ok: false, response: apiError(400, `Unknown timezone “${requested}”`, 'invalid_timezone') };
	}
	return { ok: true, timezone: requested };
}

/**
 * The caller's timezone where a bad one should not fail the request (ordering a day's entries,
 * defaulting a new entry's start): `?tz=` / `X-Timezone` when valid, else the server's zone.
 */
export function requestTimezoneOrServer(url: URL, request: Request): string {
	const result = readRequestTimezone(url, request);
	return result.ok ? result.timezone : serverTimezone();
}

export type ClientRequestIdResult = { ok: true; clientRequestId: string | undefined } | { ok: false; response: Response };

const CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

/**
 * Optional `clientRequestId` on a create (sprint 045-CL; not `clientId`, which names a customer): the caller's own ID for the new row, so a
 * create sent twice (a retry after a lost answer) returns the first row instead of a second one.
 */
export function readClientRequestId(value: unknown): ClientRequestIdResult {
	if (value === undefined || value === null || value === '') return { ok: true, clientRequestId: undefined };
	if (typeof value !== 'string' || !CLIENT_REQUEST_ID_PATTERN.test(value)) {
		return { ok: false, response: apiError(400, 'clientRequestId must be 1-100 letters, digits, dots, colons, dashes or underscores', 'invalid_client_request_id') };
	}
	return { ok: true, clientRequestId: value };
}
