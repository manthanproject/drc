import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe as say } from '../src/lib/history.ts';
import { chasedToday } from '../src/lib/dashboard.ts';
import { gmailCompose, VELOCITY_SUPPORT_EMAIL } from '../src/lib/followups.ts';

test('history: our email counted as a follow-up, their reply pausing it', () => {
	const ours = say({ id: 1, source: 'system', kind: 'mail_follow_up', received_at: '2026-12-19T06:45:00Z',
		payload: { n: 2, courier: 'velocity', ticket_no: '133292', subject: 'Panel disputes in review since 9 Dec' } });
	assert.equal(ours.text, 'Followed up by email to Velocity (2nd time) on ticket 133292: "Panel disputes in review since 9 Dec"');
	assert.equal(ours.who, 'Gmail');
	const theirs = say({ id: 2, source: 'system', kind: 'mail_reply_wait', received_at: '2026-12-19T06:45:00Z',
		payload: { courier: 'shiprocket', ticket_no: '10721222', kind: 'in_progress', next: '2026-12-21T06:45:00Z' } });
	assert.equal(theirs.text, 'Shiprocket replied with it is in progress on ticket 10721222: next follow-up 21 Dec');
	assert.equal(theirs.muted, true);
});

test('"Followed up today" pill uses the IST day', () => {
	const now = Date.parse('2026-12-19T13:00:00Z'); // 6:30 pm IST, 19 Dec
	assert.equal(chasedToday({ chasedAt: '2026-12-18T19:00:00Z' }, now), true, '00:30 IST on 19 Dec is today');
	assert.equal(chasedToday({ chasedAt: '2026-12-18T18:00:00Z' }, now), false, '11:30 pm IST on 18 Dec is not');
	assert.equal(chasedToday({ chasedAt: null }, now), false);
});

test('New ticket "Write in Gmail" goes to Velocity\'s ticket inbox', () => {
	assert.equal(VELOCITY_SUPPORT_EMAIL, 'support.shipping@velocity.in');
	assert.match(gmailCompose(VELOCITY_SUPPORT_EMAIL, 'S', 'B'), /to=support.shipping%40velocity\.in&su=S&body=B$/);
});
