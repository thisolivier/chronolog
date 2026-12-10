import { defineParams } from '@sveltejs/kit/params';
import { isUuid } from '#lib/utils/uuid.ts';
import { mondayFromWeekParam } from '#lib/stores/navigation-routes.ts';

/** `[clientId=uuid]`: a malformed ID never reaches the database; SvelteKit answers 404. */
const matchUuid = (param: string) => isUuid(param);

/**
 * `[week=week]`: an ISO 8601 week key, `2026-W45` (iso-week.ts). W53 matches only in 53-week ISO
 * years (`2026-W53` yes, `2025-W53` no); anything else, including a year outside 2000–2099, is a 404.
 */
const matchWeek = (param: string) => mondayFromWeekParam(param) !== null;

export const params = defineParams({
	uuid: (param) => (matchUuid(param) ? param : undefined),
	week: (param) => (matchWeek(param) ? param : undefined)
});
