import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTokens, planRow, matchToken, deskTicketText, followUpText, buildTicketDesk, ticketStateLabel, parcelStatus, isPaidClaim, type DeskClaim } from '../src/lib/ticket-desk.ts';
import { buildTat, leftText, leftTone, MISSED_DAYS } from '../src/lib/tat.ts';
import { DEFAULT_RULES, type Rto } from '../src/lib/dashboard.ts';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const H = 3_600_000;
const DAY = 24 * H;
const iso = (hAgo: number) => new Date(NOW - hAgo * H).toISOString();
const RULES = { ...DEFAULT_RULES, windowDays: 2, mdndHours: 24, mdndHoursDtdc: 24 };
const rto = (id: string, p: Partial<Rto> = {}) =>
	({ id, courier: 'velocity', carrier_name: 'DTDC Standard', order_no: id, order_name: null, forward_awb: `7D${id}`, rto_awb: null, scanned_code: null,
		payment_mode: 'cod', order_value: 1000, customer_name: null, customer_phone10: null, stage: 'awaiting_receipt', courier_status: 'rto_delivered',
		rto_delivered_at: null, last_movement_at: null, last_event_at: null, legacy_source: null, scanned_at: null, kind: 'rto', ...p }) as Rto;
const claim = (id: string, rto_id: string, p: Partial<DeskClaim> = {}) =>
	({ id, rto_id, courier: 'velocity', reason: 'mdnd', status: 'raised', channel: 'support_ticket', ticket_ref: null, claimed_amount: 1000, ...p }) as DeskClaim;

test('parseTokens: AWBs and order nos out of pasted text', () => {
	assert.deepEqual(parseTokens('7D144222239 (#Dropy-2567Z), 7D144215501 (#Dropy-9860M)\n5552; dropy-6709-ALL-1 | 48h 3–5 Dec'), [
		'7D144222239', '2567Z', '7D144215501', '9860M', '5552', '6709-ALL-1'
	]);
	assert.deepEqual(parseTokens('7d144222239 7D144222239'), ['7D144222239'], 'de-duplicated, upper-cased');
	assert.deepEqual(parseTokens(''), []);
});

test('matchToken: AWB first, else every parcel with that order no', () => {
	const rs = [rto('2265', { forward_awb: 'VELR1' }), rto('2265b', { order_no: '2265', forward_awb: '253897460003123' }), rto('5552', { forward_awb: '7D144208231' })];
	assert.deepEqual(matchToken('7D144208231', rs).map((r) => r.id), ['5552']);
	assert.deepEqual(matchToken('2265', rs).map((r) => r.id), ['2265', '2265b']);
	assert.deepEqual(matchToken('9999', rs), []);
});

test('planRow: every case', () => {
	const ref = '900615';
	assert.equal(planRow(rto('a', { rto_delivered_at: iso(30) }), null, ref, 'velocity').action, 'new_mdnd');
	assert.equal(planRow(rto('b', { stage: 'in_flight', last_movement_at: iso(300) }), null, ref, 'velocity').action, 'new_lost');
	assert.match(planRow(rto('c', { stage: 'lost' }), null, ref, 'velocity').what, /courier says lost/);
	const sc = planRow(rto('d', { stage: 'scanned', scanned_at: iso(5) }), null, ref, 'velocity');
	assert.equal(sc.action, 'skip');
	assert.equal(sc.ok, false);
	assert.match(sc.what, /scanned in/);
	assert.equal(planRow(rto('e', { stage: 'closed' }), null, ref, 'velocity').what, 'Closed: nothing to claim');
	assert.match(planRow(rto('f', { courier: 'shiprocket' }), null, ref, 'velocity').what, /Shiprocket/);
	assert.equal(planRow(rto('g', { forward_awb: null }), null, ref, null).action, 'skip');

	const r = rto('h', { stage: 'claim', scanned_at: iso(40) });
	assert.equal(planRow(r, claim('1', 'h', { status: 'draft', reason: 'wrong_product', channel: 'panel_dispute' }), ref, 'velocity').action, 'raise_draft');
	assert.equal(planRow(r, claim('2', 'h', { status: 'approved', ticket_ref: '#400' }), ref, 'velocity').what, 'Approved, credit note not paid → chase it on this ticket (was #400)');
	assert.equal(planRow(r, claim('3', 'h', { ticket_ref: null }), ref, 'velocity').action, 'add_ref');
	assert.equal(planRow(r, claim('3', 'h', { ticket_ref: '9001 pending' }), ref, 'velocity').action, 'add_ref', 'a stand-in is replaced by the number, not escalated');
	const mv = planRow(r, claim('4', 'h', { channel: 'panel_dispute', reason: 'wrong_product' }), ref, 'velocity');
	assert.equal(mv.action, 'move');
	assert.match(mv.what, /was the panel dispute/);
	assert.equal(planRow(r, claim('5', 'h', { ticket_ref: '#900281' }), ref, 'velocity').what, 'MDND claim → escalated to this ticket (was #900281)');
	const same = planRow(r, claim('6', 'h', { ticket_ref: '#900615' }), '#900615', 'velocity');
	assert.equal(same.action, 'same');
	assert.equal(same.ok, false);
});

test('planRow: a parcel the courier already paid is left out; an open claim on it still wins', () => {
	const r = rto('p', { stage: 'in_flight', last_movement_at: iso(1500) });
	const paid = claim('1', 'p', { status: 'closed', close_result: 'credited_full', reason: 'lost', ticket_ref: '#900008' });
	const row = planRow(r, null, '900123', 'velocity', paid);
	assert.deepEqual([row.action, row.ok, row.what], ['skip', false, 'Already paid on ticket #900008: nothing to claim']);
	assert.equal(planRow(r, null, '900123', 'velocity', { ...paid, ticket_ref: null }).what, 'Already paid: nothing to claim');
	assert.equal(planRow(r, claim('2', 'p', { status: 'approved', ticket_ref: '#900009' }), '900123', 'velocity', paid).action, 'credit_chase');
	assert.deepEqual(['credited_full', 'short_paid_accepted', 'rejected_final', 'written_off', 'withdrawn', null].map((close_result) => isPaidClaim({ status: 'closed', close_result })),
		[true, true, false, false, false, false]);
	assert.equal(isPaidClaim({ status: 'raised', close_result: null }), false);
});

test('deskTicketText: one block per kind, each with its own request, signed Team Dropy', () => {
	const rows = [
		planRow(rto('2567Z', { rto_delivered_at: '2026-12-05T16:42:00Z', order_value: 1498 }), null, '1', 'velocity'),
		planRow(rto('5942', { stage: 'in_flight', last_movement_at: '2026-11-25T06:00:00Z', last_event_text: 'RTO In Transit', order_value: 5639 }), null, '1', 'velocity'),
		planRow(rto('6709', { stage: 'claim', scanned_at: '2026-12-03T10:00:00Z' }), claim('x', '6709', { status: 'draft', reason: 'wrong_product' }), '1', 'velocity'),
		planRow(rto('9106', { stage: 'scanned', scanned_at: iso(2) }), null, '1', 'velocity') // skipped: not in the text
	];
	const t = deskTicketText(rows);
	assert.equal(t.subject, 'RTO marked delivered, not received / RTO stuck / lost / Wrong / damaged product in RTO: 3 shipments');
	assert.match(t.body, /1\. #Dropy-2567Z \| AWB 7D2567Z \(DTDC\) \| marked delivered 5 Dec 2026 at 10:12 pm \| ₹1,498/);
	assert.match(t.body, /1\. #Dropy-5942 \| AWB 7D5942 \(DTDC\) \| last update 25 Nov 2026 "RTO In Transit" \| ₹5,639/);
	assert.match(t.body, /1\. #Dropy-6709 \| AWB 7D6709 \(DTDC\) \| wrong product \| ₹1,000/);
	assert.match(t.body, /signed POD for each, or settle them as lost\./);
	assert.match(t.body, /trace and deliver them back/);
	assert.match(t.body, /review and approve these claims/);
	assert.doesNotMatch(t.body, /9106|Costech/);
	assert.match(t.body, /Team Dropy \| Dropy\.in \| support@dropy\.in$/);
	const one = deskTicketText([rows[0]]);
	assert.equal(one.subject, 'RTO marked delivered, not received: AWB 7D2567Z | #Dropy-2567Z');
});

test('buildTicketDesk: groups by courier + ticket, state, value, next follow-up', () => {
	const rtos = [rto('1'), rto('2'), rto('3'), rto('4'), rto('5')];
	const claims = [
		claim('a', '1', { ticket_ref: '#129615', raised_at: iso(3), claimed_amount: 1498, expected_amount: 1498 }),
		claim('b', '2', { ticket_ref: '#129615', raised_at: iso(3), reason: 'lost', claimed_amount: 5639, expected_amount: 2500 }),
		claim('c', '3', { ticket_ref: '#115678', raised_at: iso(1000), status: 'closed', close_result: 'rejected_final' }),
		claim('d', '4', { ticket_ref: '#128281', raised_at: iso(100), next_follow_up_at: iso(1), follow_ups: 2, last_follow_up_at: iso(49) }),
		claim('e', '5', { ticket_ref: '#400', status: 'approved', approved_amount: 2208 }),
		claim('f', '5', { ticket_ref: null }) // no ticket: not listed
	];
	const d = buildTicketDesk(claims, rtos, RULES, NOW);
	assert.deepEqual(d.map((t) => [t.ref, t.state]), [['#128281', 'follow_now'], ['#129615', 'waiting'], ['#400', 'credit_due'], ['#115678', 'closed']]);
	const t = d.find((x) => x.ref === '#129615')!;
	assert.equal(t.openN, 2);
	assert.equal(t.value, 3998, 'expected amounts (capped)');
	assert.equal(t.nextFollowAt, NOW - 3 * H + 48 * H, 'raised + 48 h follow-up rule');
	assert.equal(ticketStateLabel(t, NOW).label, 'Follow up in 2 d');
	assert.equal(ticketStateLabel(d[0], NOW).label, 'Follow up now');
	assert.equal(parcelStatus(d[3].parcels[0]), 'Rejected');
	// a claim moved onto a ticket counts from when it joined (escalated_at), not its old raised date
	const moved = buildTicketDesk([...claims, claim('g', '1', { ticket_ref: '#129615', status: 'escalated', raised_at: iso(200), escalated_at: iso(1) })], rtos, RULES, NOW);
	assert.equal(moved.find((x) => x.ref === '#129615')!.raisedAt, iso(3), 'ticket date = earliest join, not the moved claim\'s old date');
	const onlyMoved = buildTicketDesk([claim('h', '1', { ticket_ref: '#9', status: 'escalated', raised_at: iso(200), escalated_at: iso(1) })], rtos, RULES, NOW);
	assert.equal(onlyMoved[0].raisedAt, iso(1));
	const f = followUpText(t);
	assert.match(f, /Following up on ticket #129615 \(raised 9 Dec 2026\)/);
	assert.match(f, /7D2 \(#Dropy-2\)\n7D1 \(#Dropy-1\)/, "highest value first");
	assert.match(f, /signed POD for each, or settle them as lost/);
	assert.match(followUpText(d[2]), /issue the credit notes/);
});

test('buildTat: 48 h from the courier scan, check then raise, missed to tickets', () => {
	const rtos = [
		rto('3296B', { rto_delivered_at: iso(20), order_value: 1739 }), // inside wait → check warehouse
		rto('5552', { rto_delivered_at: iso(30) }), // past 24 h → raise
		rto('6709', { stage: 'claim', rto_delivered_at: iso(40), scanned_at: iso(30) }), // wrong item draft, 8 h left
		rto('2567Z', { rto_delivered_at: iso(60), order_value: 1498 }), // missed
		rto('old', { rto_delivered_at: iso((MISSED_DAYS + 1) * 24) }), // older than a month: not counted
		rto('paid', { rto_delivered_at: iso(60) }), // settled
		rto('scanned', { rto_delivered_at: iso(5), scanned_at: iso(1) }),
		rto('Praveen', { rto_delivered_at: iso(5) }), // not a Dropy order
		rto('ret', { rto_delivered_at: iso(5), kind: 'customer_return' }),
		rto('raised', { rto_delivered_at: iso(5) })
	];
	const claims = [
		{ id: 'c1', rto_id: '6709', reason: 'wrong_product', status: 'draft', close_result: null },
		{ id: 'c2', rto_id: 'paid', reason: 'mdnd', status: 'closed', close_result: 'credited_full' },
		{ id: 'c3', rto_id: 'raised', reason: 'mdnd', status: 'raised', close_result: null }
	];
	const t = buildTat(rtos, claims, RULES, NOW);
	assert.deepEqual(t.rows.map((r) => [r.label, r.what, r.phase]), [
		['#6709', 'Wrong product', 'raise'],
		['#5552', 'Not received', 'raise'],
		['#3296B', 'Not received', 'check']
	]);
	assert.equal(t.rows[0].deadline, NOW + 8 * H);
	assert.deepEqual(t.missed, { n: 1, value: 1498, awbs: ['7D2567Z'], byCourier: [{ courier: 'velocity', n: 1, value: 1498, awbs: ['7D2567Z'] }] });
	const two = buildTat([...rtos, rto('6139F', { courier: 'shiprocket', forward_awb: '153508463798616', rto_delivered_at: iso(100), order_value: 3169 })], claims, RULES, NOW);
	assert.deepEqual(two.missed.byCourier.map((g) => [g.courier, g.n, g.awbs.join()]), [['velocity', 1, '7D2567Z'], ['shiprocket', 1, '153508463798616']], 'one ticket per courier');
	assert.equal(leftText(NOW + 8 * H + 5 * 60_000, NOW), '8h 05m left');
	assert.equal(leftText(NOW + 31 * H, NOW), '31h left');
	assert.equal(leftText(NOW + 45 * 60_000, NOW), '45m left');
	assert.equal(leftTone(NOW + 8 * H, NOW), 'bad');
	assert.equal(leftTone(NOW + 20 * H, NOW), 'warn');
	assert.equal(leftTone(NOW + 30 * H, NOW), 'ok');
	assert.equal(buildTat(rtos, claims, { ...RULES, windowDays: 7 }, NOW).missed.n, 0, 'window follows the setting');
	void DAY;
});

test('a ticket whose number is missing: the follow-up says so instead of naming a number', () => {
	const p = { claimId: '1', rtoId: 'a', label: '#9001', orderName: '#Dropy-9001', awb: '7D100000001', carrier: 'DTDC', reason: 'lost', status: 'raised', closeResult: null, open: true, amount: 1999, raisedAt: null, scannedAt: null };
	const f = followUpText({ ref: '9001 pending', raisedAt: '2026-12-09T06:30:00Z', parcels: [p] });
	assert.match(f, /^Hi Team,\nFollowing up on the ticket we raised on 9 Dec 2026 \(its number has not reached us\)\. No resolution yet for:\n7D100000001 \(#Dropy-9001\)/);
	assert.doesNotMatch(f, /pending/i);
});
