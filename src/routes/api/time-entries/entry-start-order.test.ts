/**
 * Owner request 2026-12-07: a total keeps the entry's start (and clears its end), a new total-only
 * entry is stamped with the time it was made, day lists order by start time falling back to the
 * creation's local clock time, and none of this ever makes a saved entry look like a running
 * timer. Handlers are called directly against the dev database.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { database, timeEntries } from '#lib/server/db/index.ts';
import { getRunningTimer, getTimeEntryForUser } from '#lib/server/db/queries/time-entries.ts';
import { removeBatchFixture, seedBatchFixture, type BatchFixture } from '#lib/server/batch/batch-test-fixture.ts';
import { clockTimeIn } from '#lib/utils/entry-order.ts';
import * as timeEntriesRoute from './+server';
import * as timeEntryRoute from './[id]/+server';
import * as weeklyRoute from './weekly/+server';
import * as batchRoute from './batch/+server';
import * as timerStartRoute from '../timer/start/+server';
import * as timerStopRoute from '../timer/stop/+server';
import * as timerSaveRoute from '../timer/save/+server';
import * as timerStatusRoute from '../timer/status/+server';

type AnyHandler = (event: never) => Response | Promise<Response>;

const ZONE = 'America/New_York';
let fixture: BatchFixture;

async function call(
	handler: AnyHandler,
	options: { method?: string; path?: string; body?: unknown; params?: Record<string, string>; timezone?: string }
) {
	const url = new URL(`http://localhost${options.path ?? '/api/test'}`);
	const request = new Request(url, {
		method: options.method ?? 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Timezone': options.timezone ?? ZONE },
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	});
	const event = { locals: { user: { id: fixture.ownerId }, session: null }, request, url, params: options.params ?? {} };
	const response = await handler(event as never);
	return { status: response.status, body: await response.json() };
}

const createEntry = (body: Record<string, unknown>) =>
	call(timeEntriesRoute.POST as AnyHandler, { body: { contractId: fixture.research.id, ...body } });
const patchEntry = (id: string, body: Record<string, unknown>) =>
	call(timeEntryRoute.PATCH as AnyHandler, { method: 'PATCH', params: { id }, body });

/** Minutes between two `HH:MM:SS` clock times, across midnight */
function clockMinutesApart(first: string, second: string): number {
	const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
	const difference = Math.abs(toMinutes(first) - toMinutes(second));
	return Math.min(difference, 24 * 60 - difference);
}

async function clearEntries() {
	await database.delete(timeEntries).where(eq(timeEntries.userId, fixture.ownerId));
}

beforeAll(async () => {
	fixture = await seedBatchFixture('start-order');
});

afterAll(async () => {
	await removeBatchFixture(fixture);
});

describe('a total keeps the start', () => {
	it('PATCH with a duration total keeps start_time, clears end_time, stores the new duration', async () => {
		const created = await createEntry({ date: '2026-12-01', duration: '9:00-10:30' });
		expect(created.body.entry).toMatchObject({ startTime: '09:00:00', endTime: '10:30:00', durationMinutes: 90 });

		const patched = await patchEntry(created.body.entry.id, { duration: '2h' });
		expect(patched.status).toBe(200);
		expect(patched.body.entry).toMatchObject({ startTime: '09:00:00', endTime: null, durationMinutes: 120, isDraft: false });
	});

	it('PATCH with durationMinutes does the same; a range sets both times again', async () => {
		const created = await createEntry({ date: '2026-12-01', duration: '11:00-12:00' });
		const id = created.body.entry.id;
		expect((await patchEntry(id, { durationMinutes: 25 })).body.entry).toMatchObject({ startTime: '11:00:00', endTime: null, durationMinutes: 25 });
		expect((await patchEntry(id, { duration: '13:00-13:45' })).body.entry).toMatchObject({ startTime: '13:00:00', endTime: '13:45:00', durationMinutes: 45 });
	});

	it('an overridden entry is never a running timer', async () => {
		await clearEntries();
		const created = await createEntry({ date: '2026-12-01', duration: '9:00-10:00' });
		await patchEntry(created.body.entry.id, { duration: '3h' });
		expect(await getRunningTimer(fixture.ownerId)).toBeNull();
		const status = await call(timerStatusRoute.GET as AnyHandler, { method: 'GET', path: '/api/timer/status' });
		expect(status.body.timer).toBeNull();
	});
});

describe('a new total is stamped with the time it was made', () => {
	it('POST with a total and no times gets the caller-zone clock time as its start, no end', async () => {
		const created = await createEntry({ date: '2026-12-02', duration: '45m' });
		expect(created.status).toBe(201);
		expect(created.body.entry.endTime).toBeNull();
		expect(clockMinutesApart(created.body.entry.startTime, clockTimeIn(new Date(), ZONE))).toBeLessThanOrEqual(1);
	});

	it('POST keeps a start the browser sent, and a range as given', async () => {
		expect((await createEntry({ date: '2026-12-02', duration: '1h', startTime: '07:15:00' })).body.entry).toMatchObject({ startTime: '07:15:00', endTime: null });
		expect((await createEntry({ date: '2026-12-02', duration: '8-9' })).body.entry).toMatchObject({ startTime: '08:00:00', endTime: '09:00:00' });
	});

	it('a batch item with only a total is stamped too', async () => {
		const response = await call(batchRoute.POST as AnyHandler, {
			body: { items: [{ contractId: fixture.research.id, date: '2026-12-03', duration: '1h' }] }
		});
		const entry = await getTimeEntryForUser(response.body.results[0].id, fixture.ownerId);
		expect(entry?.endTime).toBeNull();
		expect(clockMinutesApart(entry?.startTime ?? '', clockTimeIn(new Date(), ZONE))).toBeLessThanOrEqual(1);
	});
});

describe('day order', () => {
	it('weekly and range listings order by start, legacy rows by their local creation time', async () => {
		await clearEntries();
		const day = '2026-11-30'; // a Monday
		await createEntry({ date: day, duration: '9:00-10:00', description: 'range-0900' });
		const overridden = (await createEntry({ date: day, duration: '16:00-17:00', description: 'total-1600' })).body.entry;
		await patchEntry(overridden.id, { duration: '30m' });
		await createEntry({ date: day, duration: '1h', startTime: '12:00:00', description: 'total-1200' });
		// A legacy total (no start), made at 13:05:09 UTC: 08:05 in New York, 13:05 in London
		await database.insert(timeEntries).values({
			userId: fixture.ownerId,
			contractId: fixture.research.id,
			date: day,
			durationMinutes: 15,
			description: null,
			createdAt: new Date('2026-11-30T13:05:09.000Z')
		});

		const weekly = await call(weeklyRoute.GET as AnyHandler, { method: 'GET', path: `/api/time-entries/weekly?weeks=${day}` });
		const monday = weekly.body.weeks[0].days[0];
		expect(monday.entries.map((entry: { description: string | null }) => entry.description ?? 'legacy')).toEqual([
			'legacy',
			'range-0900',
			'total-1200',
			'total-1600'
		]);
		expect(monday.totalMinutes).toBe(60 + 30 + 60 + 15);

		const inLondon = await call(timeEntriesRoute.GET as AnyHandler, {
			method: 'GET',
			path: `/api/time-entries?from=${day}&to=${day}`,
			timezone: 'Europe/London'
		});
		expect(inLondon.body.entries.map((entry: { description: string | null }) => entry.description ?? 'legacy')).toEqual([
			'range-0900',
			'total-1200',
			'legacy',
			'total-1600'
		]);
	});
});

describe('timers', () => {
	it('saving a stopped timer with a total keeps its start, and it is no longer a timer', async () => {
		await clearEntries();
		const started = await call(timerStartRoute.POST as AnyHandler, {
			path: '/api/timer/start',
			body: { contractId: fixture.research.id, date: '2026-12-04', startTime: '10:00:00', confirmed: true }
		});
		expect(started.status).toBe(201);
		await call(timerStopRoute.POST as AnyHandler, { path: '/api/timer/stop', body: { endTime: '10:20:00' } });
		const saved = await call(timerSaveRoute.POST as AnyHandler, {
			path: '/api/timer/save',
			body: {
				entryId: started.body.id,
				contractId: fixture.research.id,
				durationMinutes: 90,
				endTime: null,
				expectedStartedAt: '2026-12-04T10:00:00'
			}
		});
		expect(saved.status).toBe(200);
		expect(saved.body).toMatchObject({ startTime: '10:00:00', endTime: null, durationMinutes: 90, isDraft: false });
		expect(await getRunningTimer(fixture.ownerId)).toBeNull();
	});

	it('PATCH refuses to change a timer draft’s times (a stopped one would read as running)', async () => {
		await clearEntries();
		const started = await call(timerStartRoute.POST as AnyHandler, {
			path: '/api/timer/start',
			body: { contractId: fixture.research.id, date: '2026-12-04', startTime: '11:00:00', confirmed: true }
		});
		await call(timerStopRoute.POST as AnyHandler, { path: '/api/timer/stop', body: { endTime: '11:30:00' } });

		const refused = await patchEntry(started.body.id, { duration: '1h' });
		expect(refused.status).toBe(409);
		expect(refused.body.code).toBe('entry_is_timer');
		expect(await getRunningTimer(fixture.ownerId)).toMatchObject({ startTime: '11:00:00', endTime: '11:30:00', isDraft: true });

		// Other fields still change on a draft (the widget saves its description this way)
		expect((await patchEntry(started.body.id, { description: 'Still a timer' })).status).toBe(200);
		await clearEntries();
	});
});
