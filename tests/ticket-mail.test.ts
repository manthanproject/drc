import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMail, mailState, ticketNoOf, replyText, awbRows, awbTextRows, kindOf, rowTone, adoptThreadMail, type MailRow } from '../src/lib/ticket-mail.ts';

// shapes copied from real admin@dropy.in mails (9 Dec 2026), trimmed
const VEL_TAG = (n: string) => `<span title="fd_tkt_identifier" style='font-size:0px'>${n}:3889684</span>`;
const SR_TAG = (n: string) => `<span title="os_tkt_identifier" data-ticket-id="NA-ID:[#${n}#]" style="font-size: 0px;"></span>`;
const velAck = {
	id: 'm1', thread_id: 't1', date: '2026-12-05T16:41:10Z', from: 'Velocity Shipping Email <support.shipping@velocity.in>', to: 'admin@dropy.in',
	subject: 'Re: POD Dispute — Mark Delivered But Not Delivered(MDND) — RTO delivered but not received; POD/lost settlement',
	text: ' Dear Customer, Thank you for reaching out to us. We have received your email. However, our team is currently unavailable due to non-working hours / holidays. Regards, Customer Support Team Velocity Shipping\n\n                            On\n\n                            Sat, 5 Dec at 10:11 PM\n\n , Admin <admin@dropy.in> wrote:\n\n Issue: RTO delivered but not received 7D144207421',
	html: `<div>Dear Customer…</div>${VEL_TAG('128281')}`
};
const velTable = {
	id: 'm2', thread_id: 't1', date: '2026-12-07T05:10:00Z', from: 'Velocity Shipping Email <support.shipping@velocity.in>',
	subject: velAck.subject,
	text: 'Dear Seller, We have reviewed the shipment(s) shared on this ticket. The current status of each AWB, with the reason, is below. AWBCurrent StatusUpdate / Reason In progress (4 AWBs) 7D144179895 In progress Being raised with DTDC Summary: 4 AWBs – In progress. Regards, Neha Sharma Velocity Shipping — Customer Support',
	html: `<table><thead><tr><th>AWB</th><th>Current Status</th><th>Update / Reason</th></tr></thead><tbody>
<tr><td colspan="3">In progress (4 AWBs)</td></tr>
<tr><td style="x">7D144179895</td><td>In progress</td><td>Being raised with DTDC</td></tr>
<tr><td>7D144207421</td><td>In progress</td><td>Being raised with DTDC</td></tr></tbody></table>${VEL_TAG('128281')}`
};
const velRejected = {
	id: 'm3', thread_id: 't2', date: '2026-11-03T10:47:00Z', from: 'Velocity Shipping Email <support.shipping@velocity.in>', subject: 'Re: [#115678]',
	text: 'Dear Seller, Please find the current status of the POD cases raised. For the cases with the remark “Rejected | Beyond TAT,” … AWB Operation Remarks 7D139886863 Rejected | Beyond TAT In view of the above, we will be considering this matter as resolved from our end. If you are not satisfied with the resolution provided, please reopen the ticket within 48 hours with valid reasons and proof. Regards, Barnali Maiti \n\n                            On\n\n                            Thu, 29 Oct at 11:52 AM\n\n , Velocity wrote: Dear Seller, We have escalated this case',
	html: `<table><tr><td>AWB</td><td>Operation Remarks</td></tr><tr><td>7D139886863</td><td>Rejected | Beyond TAT</td></tr><tr><td>7D140807659</td><td>Rejected | Beyond TAT</td></tr></table>`
};
const velProgressNoTable = {
	id: 'm4', thread_id: 't2', date: '2026-10-29T06:22:48Z', from: 'support.shipping@velocity.in', subject: 'Re: [#115678]',
	text: 'Dear Seller, We have escalated this case to the courier partner for POD Verification of shipment 7D139886863. Kindly allow us 7-10 working days for any closure update. Please note, we have received this concern after 48 hours from the time of delivery and this may lead to dispute rejection.',
	html: '<div>…</div>'
};
const srAck = {
	id: 's1', thread_id: 'st', date: '2026-12-05T17:17:11Z', from: 'support@shiprocket.com', subject: 'DELIVERY DISPUTE ESCALATION - AWB 153508464163655',
	text: 'Dear Seller,\n\nWe would like to acknowledge that we have received your request and a ticket with ID 10296299 has been created.',
	html: `<div>…<strong>10296299</strong></div>${SR_TAG('10296299')}`
};
const srAsk = {
	id: 's2', thread_id: 'st', date: '2026-12-06T04:26:12Z', from: 'support@shiprocket.com', subject: srAck.subject,
	text: 'Dear Seller,\n\nGreetings from Shiprocket.\n\nTo help us proceed with the investigation, we request you to kindly share the below details within 24 hours:\n\n1) Unboxing video of the RTO delivered shipment with the AWB/shipping label clearly visible.',
	html: SR_TAG('10296299')
};
const srClosed = {
	id: 's3', thread_id: 'st', date: '2026-12-09T06:21:36Z', from: 'support@shiprocket.com', subject: srAck.subject,
	text: 'Dear Seller,\n\nAs we have not received a response from you regarding support ticket 10296299, we are proceeding to close this ticket.',
	html: SR_TAG('10296299')
};
const srSurvey = { ...srClosed, id: 's4', text: 'SHIPROCKET Hi Dropy India, Thanks for reaching out to us! We hope we were able to help you out' };
const ours = {
	id: 'o1', thread_id: 'st', date: '2026-12-09T14:00:00Z', from: 'Dropy India <admin@dropy.in>', to: 'support@shiprocket.com', subject: 'Re: ' + srAck.subject,
	text: "Hi Team,\n\nPlease reopen ticket 10296299.\n\nTeam Dropy | Dropy.in | support@dropy.in\n\nOn Wed, 9 Dec 2026 at 11:51, <support@shiprocket.com> wrote:\n\n> Dear Seller,", html: ''
};

test('ticket no.: hidden Freshdesk / Shiprocket tag, subject, text', () => {
	assert.equal(ticketNoOf(velAck), '128281');
	assert.equal(ticketNoOf(srAsk), '10296299');
	assert.equal(ticketNoOf({ subject: 'Re: [#115678]', html: '', text: '' }), '115678');
	assert.equal(ticketNoOf({ subject: 'x', html: '', text: 'regarding your support ticket 10546698 is awaiting' }), '10546698');
	assert.equal(ticketNoOf({ subject: 'NDR — AWB 7D144204681', html: '', text: 'Reattempt delivery' }), null);
});

test('reply text: quoted history cut, spaces squeezed', () => {
	assert.equal(replyText(velAck.text).endsWith('Velocity Shipping'), true);
	assert.doesNotMatch(replyText(velAck.text), /Admin|7D144207421/);
	assert.equal(replyText(ours.text), 'Hi Team,\n\nPlease reopen ticket 10296299.\n\nTeam Dropy | Dropy.in | support@dropy.in');
});

test('awbs: every AWB in the mail, quoted part too, never the ticket no.', () => {
	assert.deepEqual(parseMail(velAck)!.awbs, ['7D144207421']);
	assert.deepEqual(parseMail(srAck)!.awbs, ['153508464163655']);
	assert.deepEqual(parseMail(velTable)!.awbs, ['7D144179895', '7D144207421']);
});

test('AWB table rows with tone', () => {
	assert.deepEqual(awbRows(velTable.html), [
		{ awb: '7D144179895', status: 'In progress · Being raised with DTDC', tone: 'warn' },
		{ awb: '7D144207421', status: 'In progress · Being raised with DTDC', tone: 'warn' }
	]);
	assert.deepEqual(awbRows(velRejected.html).map((r) => r.tone), ['bad', 'bad']);
});

test('kinds', () => {
	const k = (m: typeof velAck) => parseMail(m)!.kind;
	assert.equal(k(velAck), 'ack');
	assert.equal(k(velTable), 'in_progress');
	assert.equal(k(velRejected), 'rejected');
	assert.equal(k(velProgressNoTable), 'in_progress', '"may lead to dispute rejection" is not a rejection');
	assert.equal(k(srAck), 'ack');
	assert.equal(k(srAsk), 'needs_reply');
	assert.equal(k(srClosed), 'closed');
	assert.equal(parseMail(ours)!.kind, 'ours');
	assert.equal(parseMail(ours)!.direction, 'out');
	assert.equal(parseMail(ours)!.courier, 'shiprocket');
	assert.equal(parseMail(srSurvey), null, 'surveys skipped');
	assert.equal(parseMail({ ...velAck, from: 'someone@gmail.com' }), null, 'not a courier');
	assert.equal(kindOf('Your claims have been approved.', []), 'approved');
});

test('deadlines: reopen window and share-within', () => {
	assert.equal(parseMail(velRejected)!.reply_by, '2026-11-05T10:47:00.000Z');
	assert.equal(parseMail(srAsk)!.reply_by, '2026-12-07T04:26:12.000Z');
	assert.equal(parseMail(velTable)!.reply_by, null);
});

test('mailState: needs reply until we answer, closed by courier, unseen, latest status per AWB', () => {
	const rows = [srAck, srAsk, srClosed].map((m) => parseMail(m)!) as MailRow[];
	const now = Date.parse('2026-12-09T12:00:00Z');
	let s = mailState(rows, now);
	assert.equal(s.lastIn!.kind, 'closed');
	assert.equal(s.needsReply, true);
	assert.equal(s.unseen, 2, 'auto-ack not counted');
	s = mailState([...rows, parseMail(ours)! as MailRow], now);
	assert.equal(s.answered, true);
	assert.equal(s.needsReply, false);
	assert.equal(s.messages[0].kind, 'ours', 'newest first');

	const v = [velProgressNoTable, velRejected].map((m) => parseMail(m)!) as MailRow[];
	assert.equal(mailState(v, Date.parse('2026-11-04T12:00:00Z')).needsReply, true, 'rejected, reopen window open');
	assert.equal(mailState(v, Date.parse('2026-11-04T12:00:00Z')).replyBy, Date.parse('2026-11-05T10:47:00Z'));
	assert.equal(mailState(v, Date.parse('2026-11-06T12:00:00Z')).needsReply, false, 'window passed: nothing to answer');
	const t = mailState([velTable, velRejected].map((m) => parseMail(m)!) as MailRow[], Date.parse('2026-12-08T00:00:00Z'));
	assert.equal(t.awbStatus['7D144179895'].tone, 'warn');
	assert.equal(t.awbStatus['7D139886863'].status, 'Rejected | Beyond TAT');
	assert.equal(mailState(v.map((r) => ({ ...r, seen_at: '2026-11-04T00:00:00Z' })), 0).unseen, 0);
});

test('a request for proof wins over an in-progress table', () => {
	const rows = awbRows('<table><tr><td>7D144222239</td><td>Rejected | POD available</td></tr><tr><td>7D144178483</td><td>In progress</td></tr></table>');
	assert.equal(kindOf('Dear Seller, kindly share the warehouse CCTV footage within 24 hours so we can dispute the POD.', rows), 'needs_reply');
	assert.equal(kindOf('Dear Seller, please find the status below.', rows), 'in_progress');
});

test('our later email counts as reading theirs', () => {
	const now = Date.parse('2026-12-09T15:00:00Z');
	const rows = [velTable, { ...ours, id: 'o9', thread_id: 't1', to: 'support.shipping@velocity.in', date: '2026-12-09T05:00:00Z' }]
		.map(parseMail).filter((r): r is MailRow => r !== null);
	const st = mailState(rows, now);
	assert.equal(st.answered, true);
	assert.equal(st.unseen, 0);
	assert.equal(st.needsReply, false);
});

test('claim → Gmail thread: ticket no. first, else an email naming the AWB, same courier only', async () => {
	const { claimThreads } = await import('../src/lib/ticket-mail.ts');
	const rows = [
		{ courier: 'shiprocket', ticket_no: '10721222', thread_id: 'T-new', received_at: '2026-12-19T05:10:00Z', awbs: ['14326362309730'] },
		{ courier: 'shiprocket', ticket_no: '10482787', thread_id: 'T-old', received_at: '2026-12-12T06:15:00Z', awbs: ['14326362309730'] },
		{ courier: 'velocity', ticket_no: '128400', thread_id: 'T-vel', received_at: '2026-12-16T12:19:00Z', awbs: ['VELR1306032483'] }
	];
	assert.deepEqual(claimThreads([{ id: 'a', courier: 'shiprocket', ticket_ref: '#10482787' }], rows, '14326362309730'), { a: 'T-old' }, 'its own ticket wins');
	assert.deepEqual(claimThreads([{ id: 'b', courier: 'shiprocket', ticket_ref: null }], rows, '14326362309730'), { b: 'T-new' }, 'no ticket: newest email with the AWB');
	assert.deepEqual(claimThreads([{ id: 'c', courier: 'velocity', ticket_ref: null }], rows, '14326362309730'), {}, 'other courier ignored');
	assert.deepEqual(claimThreads([{ id: 'd', courier: 'velocity', ticket_ref: '128400' }], rows, null), { d: 'T-vel' });
});

test('"not approved", late-window and "RTO Approved" scans are not approvals', () => {
	// Velocity #133292: one AWB turned down as late, the other still under investigation
	const v133292 =
		'Dear Seller, Greetings from Velocity! With regard to your concerns about the below-mentioned waybills, please find the latest updates: AWB: 7D144184948 – The claim has not been approved by the courier partner as it was raised beyond the stipulated TAT. Hence, the case has been closed. AWB: 153897250033922 – The shipment is currently under investigation. Once the investigation is completed, the final closure will be updated directly on your seller panel. Thank you for your patience and understanding.';
	const rows = awbTextRows(v133292);
	assert.deepEqual(rows.map((r) => [r.awb, r.tone]), [['7D144184948', 'bad'], ['153897250033922', 'warn']]);
	assert.equal(kindOf(v133292, rows), 'in_progress');
	assert.equal(kindOf('AWB 7D144184948: the claim has not been approved as it was raised beyond the stipulated TAT.', []), 'rejected');
	// Velocity #133354: "RTO Approved" is a scan name
	assert.equal(kindOf('Hi team, RTO was initiated for AWB 7D146858255 on 19 Dec 2026. The latest available RTO scan was “RTO Approved” at Bhandup Branch, Mumbai, on 19 Dec 2026.', []), 'update');
	// Shiprocket: reported beyond the prescribed timeline
	assert.equal(kindOf('Upon reviewing the case, we found that the concern was reported beyond the prescribed timeline. Since the request was received after this timeline, we are unable to proceed further with the investigation.', []), 'rejected');
	// Velocity: raised after the courier's 72-hour escalation window
	assert.equal(rowTone("Raised after the escalation window This request was raised after the courier's 72-hour escalation window from delivery"), 'bad');
	// Velocity #4977: closed in our favour
	assert.equal(kindOf('the case is being processed for closure in your favor, and the same is expected to be completed within the next 48–72 working hours.', []), 'approved');
	assert.equal(kindOf('The shipment will be closed in your favour within the next 48–72 working hours.', []), 'approved');
	assert.equal(kindOf('Your claims have been approved.', []), 'approved', 'a real approval still counts');
});

test('Velocity reply under a new ticket no. in the same thread counts for the DRC ticket (121174 ← [#133343])', () => {
	const row = (gmail_id: string, thread_id: string, ticket_no: string | null, direction: 'in' | 'out', received_at: string, kind: MailRow['kind'] = 'update', courier: MailRow['courier'] = 'velocity'): MailRow => ({
		gmail_id, thread_id, courier, ticket_no, direction, sender: null, subject: null, received_at, body: '', kind, awb_rows: [], awbs: [], reply_by: null
	});
	const ours = row('o1', 'T1', '121174', 'out', '2026-12-19T06:43:25Z', 'ours');
	const child = row('c1', 'T1', '133343', 'in', '2026-12-19T13:10:00Z', 'update');
	const otherDrc = row('d1', 'T1', '129615', 'in', '2026-12-19T14:00:00Z'); // a DRC ticket of its own: stays put
	const shiprocket = row('s1', 'T1', '999', 'in', '2026-12-19T15:00:00Z', 'update', 'shiprocket'); // other courier: never
	const known = new Set(['121174', '129615']);
	// thread T1 holds one DRC ticket (121174): Velocity's [#133343] reply joins it; the Shiprocket row never does
	const got = adoptThreadMail([ours], [ours, child, shiprocket], known);
	assert.deepEqual(got.map((r) => [r.gmail_id, r.ticket_no]), [['c1', '121174']]);
	// two DRC tickets in one thread: nothing is guessed
	assert.deepEqual(adoptThreadMail([ours, otherDrc], [ours, child, otherDrc], known), []);
	// after adoption, the ticket reads as answered by Velocity, not waiting on them
	const st = mailState([ours, ...got], Date.parse('2026-12-21T16:00:00Z'));
	assert.equal(st.lastIn?.gmail_id, 'c1');
	assert.equal(st.answered, false);
	assert.equal(adoptThreadMail([ours], [], new Set(['121174'])).length, 0);
});

test('Velocity 60-day lifecycle closure reads as in our favour', () => {
	const rows = awbTextRows('AWB: 253897460004034 – The return shipment has been successfully delivered to the origin. AWB: 253897460004038 – As per your concern, please note that the shipment has completed its 60-day lifecycle, calculated from the pickup date of 22nd October. Hence, the case has been closed as per the shipment lifecycle policy.');
	assert.deepEqual(rows.map((r) => [r.awb, r.tone]), [['253897460004034', 'mute'], ['253897460004038', 'ok']]);
});

test('"kindly reshare a clear image" is a request for proof, not an update (#0729G, #7759J 21 Dec)', () => {
	const body = 'Dear Seller, Upon reviewing the shared image, we noticed that the AWB number of the RTO shipment is still not clearly visible. We request you to kindly reshare a clear image of the RTO shipment with the AWB number clearly visible.';
	assert.equal(kindOf(body, []), 'needs_reply');
	assert.equal(kindOf('Kindly re-share the unboxing video.', []), 'needs_reply');
	assert.equal(kindOf('Please find the latest updates regarding your shipments.', []), 'update');
});

test('Shiprocket "unable to assist you further" is a rejection; the closing survey is not news (#0729G, 22 Dec)', () => {
	const rej = 'Dear Seller, After a detailed review of the available evidence, we found that the shipment was delivered in good condition, with no visible signs of damage or tampering. The shipment was delivered in its original sealed packaging, which was found intact upon delivery. Since no evidence of tampering was observed, we are unable to establish that the product was missing from the shipment at the time of delivery. Based on our investigation, we are unable to assist you further in this case.';
	const csat = "SHIPROCKET Hi Dropy India, Thanks for reaching out to us! We hope we were able to help you out. We'd love to hear your thoughts on your experience with us — and how we can make it even better!";
	assert.equal(kindOf(rej, []), 'rejected');
	assert.equal(kindOf(csat, []), 'ack');
	// the survey lands a second after the rejection: the rejection stays the last word
	const row = (gmail_id: string, received_at: string, body: string): MailRow => ({
		gmail_id, thread_id: 'T', courier: 'shiprocket', ticket_no: '10932262', direction: 'in', sender: null, subject: null, received_at, body,
		kind: kindOf(body, []), awb_rows: [], awbs: [], reply_by: null
	});
	const st = mailState([row('r', '2026-12-22T09:22:04Z', rej), row('s', '2026-12-22T09:22:05Z', csat)], Date.parse('2026-12-23T00:00:00Z'));
	assert.equal(st.lastIn?.kind, 'rejected');
});

test('more Shiprocket closings read as rejections (#3286L, #0975B 22–23 Dec); a reminder that "may be unable to assist" does not', () => {
	assert.equal(kindOf('We requested you to share the POD with negative remarks on 3rd December, but you failed to provide the required document within the given timeline. Therefore, we regret to inform you that we will not be able to process the claim in your favour.', []), 'rejected');
	assert.equal(kindOf('Greetings from Shiprocket! As the POD is not available, we regret to inform you that we are unable to escalate this concern further with the courier partner.', []), 'rejected');
	assert.equal(kindOf('Please note that if we do not hear back within this time, the ticket will be closed automatically, and we may be unable to assist further on this request.', []), 'update');
});

test('an adopted reply keeps the courier\'s own ticket no. (via_ticket)', () => {
	const row = (gmail_id: string, ticket_no: string, direction: 'in' | 'out'): MailRow => ({
		gmail_id, thread_id: 'T', courier: 'shiprocket', ticket_no, direction, sender: null, subject: null, received_at: '2026-12-22T09:59:14Z', body: '', kind: 'rejected', awb_rows: [], awbs: [], reply_by: null
	});
	const got = adoptThreadMail([row('o', '10296299', 'out')], [row('o', '10296299', 'out'), row('r', '11024278', 'in')], new Set(['10296299']));
	assert.deepEqual(got.map((r) => [r.ticket_no, r.via_ticket]), [['10296299', '11024278']]);
});
