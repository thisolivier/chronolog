/**
 * E2E: `POST /api/time-entries/[id]/split`, splitting a saved entry in one transaction. The entry
 * keeps its id as the first part, a new entry is the second; note links follow the descriptions;
 * a retry replays; stale, draft, duration-only and out-of-range requests write nothing.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import './test-init';
import { authGet, authPost } from './helpers';

const runTag = Date.now().toString(36);
// A fixed day well away from today's timer tests
const day = '2026-03-10';
let contractId = '';
let noteId = '';

type Entry = { id: string; date: string; startTime: string | null; endTime: string | null; durationMinutes: number; description: string | null; contractId: string };

async function createEntry(fields: Record<string, unknown>): Promise<string> {
	const response = await authPost('/api/time-entries', { date: day, contractId, ...fields });
	expect(response.status).toBe(201);
	return (await response.json()).entry.id;
}

async function dayEntries(): Promise<Entry[]> {
	const { entries } = await (await authGet(`/api/time-entries?from=${day}&to=${day}`)).json();
	return entries;
}

async function linkedEntryIds(): Promise<string[]> {
	const { timeEntries } = await (await authGet(`/api/notes/${noteId}/time-entries`)).json();
	return timeEntries.map((link: { timeEntryId: string }) => link.timeEntryId);
}

const minutesOf = (entries: Entry[]) => entries.reduce((total, entry) => total + entry.durationMinutes, 0);

beforeAll(async () => {
	const contracts = await (await authGet('/api/contracts')).json();
	contractId = contracts.find((contract: { name: string }) => contract.name === 'General').id;
	const created = await authPost('/api/notes', { contractId });
	noteId = (await created.json()).note.id;
});

describe('POST /api/time-entries/[id]/split', () => {
	it('splits a saved entry in two, keeps the total and moves the note link with its description; a retry settles once', async () => {
		const entryId = await createEntry({
			startTime: '09:00',
			endTime: '11:00',
			durationMinutes: 120,
			description: `Split me ${runTag} [[${noteId}]]`
		});
		expect(await linkedEntryIds()).toContain(entryId);
		const totalBefore = minutesOf(await dayEntries());

		const body = {
			clientRequestId: `split-entry-${runTag}`,
			expectedStartedAt: `${day}T09:00`,
			expectedEndedAt: `${day}T11:00:00`,
			boundary: `${day}T10:15`,
			// The note link moves to the second part (as after a Flip)
			first: { contractId, description: `First ${runTag}` },
			second: { contractId, description: `Second ${runTag} [[${noteId}]]` }
		};
		const response = await authPost(`/api/time-entries/${entryId}/split`, body);
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(result.replayed).toBe(false);
		expect(result.first).toMatchObject({ id: entryId, date: day, startTime: '09:00:00', endTime: '10:15:00', durationMinutes: 75, description: `First ${runTag}` });
		expect(result.second).toMatchObject({ date: day, startTime: '10:15:00', endTime: '11:00:00', durationMinutes: 45, isDraft: false });
		expect(result.second.contractName).toBe('General');

		const entries = await dayEntries();
		expect(minutesOf(entries)).toBe(totalBefore);
		const links = await linkedEntryIds();
		expect(links).toContain(result.second.id);
		expect(links).not.toContain(entryId);

		// The same request again (a lost answer): the first outcome, no third entry
		const retry = await authPost(`/api/time-entries/${entryId}/split`, body);
		expect(retry.status).toBe(200);
		const replay = await retry.json();
		expect(replay.replayed).toBe(true);
		expect(replay.second.id).toBe(result.second.id);
		expect(minutesOf(await dayEntries())).toBe(totalBefore);

		// A new request from a screen that still shows 09:00-11:00: refused, nothing written
		const stale = await authPost(`/api/time-entries/${entryId}/split`, { ...body, clientRequestId: `split-entry-stale-${runTag}` });
		expect(stale.status).toBe(409);
		expect((await stale.json()).code).toBe('entry_changed');
		expect(minutesOf(await dayEntries())).toBe(totalBefore);
	});

	it('moves the outer From / To in the same request and measures both parts', async () => {
		const entryId = await createEntry({ startTime: '13:00', endTime: '14:00', durationMinutes: 60, description: `Outer ${runTag}` });
		const response = await authPost(`/api/time-entries/${entryId}/split`, {
			clientRequestId: `split-entry-outer-${runTag}`,
			expectedStartedAt: `${day}T13:00:00`,
			expectedEndedAt: `${day}T14:00:00`,
			start: `${day}T12:45`,
			boundary: `${day}T13:30`,
			end: `${day}T14:20`,
			first: { contractId, description: 'Earlier' },
			second: { contractId, description: 'Later' }
		});
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(result.first).toMatchObject({ startTime: '12:45:00', endTime: '13:30:00', durationMinutes: 45 });
		expect(result.second).toMatchObject({ startTime: '13:30:00', endTime: '14:20:00', durationMinutes: 50 });
	});

	it('the same split sent twice at once is made once', async () => {
		const entryId = await createEntry({ startTime: '15:00', endTime: '16:00', durationMinutes: 60, description: `Race ${runTag}` });
		const body = {
			clientRequestId: `split-entry-race-${runTag}`,
			expectedStartedAt: `${day}T15:00`,
			expectedEndedAt: `${day}T16:00`,
			boundary: `${day}T15:20`,
			first: { contractId },
			second: { contractId, description: `Race second ${runTag}` }
		};
		const answers = await Promise.all([authPost(`/api/time-entries/${entryId}/split`, body), authPost(`/api/time-entries/${entryId}/split`, body)]);
		expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
		const results = await Promise.all(answers.map((answer) => answer.json()));
		expect(results.map((result) => result.replayed).sort()).toEqual([false, true]);
		expect(results[0].second.id).toBe(results[1].second.id);
		const copies = (await dayEntries()).filter((entry) => entry.description === `Race second ${runTag}`);
		expect(copies).toHaveLength(1);
	});

	it('refuses what cannot be split, writing nothing', async () => {
		const entryId = await createEntry({ startTime: '17:00', endTime: '18:00', durationMinutes: 60, description: `Refused ${runTag}` });
		const base = {
			clientRequestId: `split-entry-refused-${runTag}`,
			expectedStartedAt: `${day}T17:00`,
			expectedEndedAt: `${day}T18:00`,
			boundary: `${day}T17:30`,
			first: { contractId },
			second: { contractId }
		};
		const refusals: Array<[Record<string, unknown>, number, string]> = [
			[{ boundary: `${day}T17:00` }, 400, 'boundary_outside'],
			[{ boundary: `${day}T18:30` }, 400, 'boundary_outside'],
			[{ second: { description: 'no contract' } }, 400, 'contract_required'],
			[{ second: { contractId: '00000000-0000-4000-8000-000000000000' } }, 403, 'contract_forbidden'],
			[{ expectedEndedAt: `${day}T18:05` }, 409, 'entry_changed']
		];
		for (const [change, status, code] of refusals) {
			const response = await authPost(`/api/time-entries/${entryId}/split`, { ...base, ...change });
			expect(response.status, code).toBe(status);
			expect((await response.json()).code).toBe(code);
		}
		const untouched = (await dayEntries()).find((entry) => entry.id === entryId);
		expect(untouched).toMatchObject({ startTime: '17:00:00', endTime: '18:00:00', durationMinutes: 60 });

		const durationOnly = await createEntry({ durationMinutes: 30, description: `No range ${runTag}` });
		const noRange = await authPost(`/api/time-entries/${durationOnly}/split`, { ...base, clientRequestId: `split-entry-norange-${runTag}` });
		expect(noRange.status).toBe(400);
		expect((await noRange.json()).code).toBe('no_time_range');

		const missing = await authPost('/api/time-entries/00000000-0000-4000-8000-000000000000/split', base);
		expect(missing.status).toBe(404);
	});

	it('refuses the timer draft (it has its own split)', async () => {
		const { timer } = await (await authGet('/api/timer/status')).json();
		if (timer) await authPost('/api/timer/discard', { entryId: timer.id, expectedStartedAt: `${timer.date}T${timer.startTime}` });
		const now = new Date(Date.now() - 30 * 60_000);
		const pad = (value: number) => String(value).padStart(2, '0');
		const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
		const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:00`;
		const started = await authPost('/api/timer/start', { contractId, date, startTime: time, confirmed: true });
		const draftId = (await started.json()).id;
		await authPost('/api/timer/stop', { endTime: `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}:${pad(new Date().getSeconds())}` });
		const response = await authPost(`/api/time-entries/${draftId}/split`, {
			clientRequestId: `split-entry-draft-${runTag}`,
			expectedStartedAt: `${date}T${time}`,
			expectedEndedAt: `${date}T${time}`,
			boundary: `${date}T${time}`,
			first: { contractId },
			second: { contractId }
		});
		expect(response.status).toBe(409);
		expect((await response.json()).code).toBe('is_draft');
		await authPost('/api/timer/discard', { entryId: draftId, expectedStartedAt: `${date}T${time}` });
	});
});
