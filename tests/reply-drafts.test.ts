import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReply, askList, isNeed, isPlan, lateRejection, wantsNewTicket, awbNotVisible, asksPodRemarks, draftLink, fromRemarks, type DraftInput, type DraftParcel } from '../src/lib/reply-drafts.ts';
import { mailState, type MailRow } from '../src/lib/ticket-mail.ts';

const NOW = Date.parse('2026-12-21T09:00:00Z');
const H = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

const mail = (p: Partial<MailRow> & Pick<MailRow, 'gmail_id' | 'direction' | 'kind' | 'body'>): MailRow => ({
	thread_id: 't1', courier: 'shiprocket', ticket_no: '10908471', sender: 'support@shiprocket.com', subject: 'Wrong product received in RTO - AWB 153508464556057 (#Dropy-3286L) - earlier ticket 10203349',
	received_at: iso(NOW - 10 * H), awb_rows: [], awbs: [], reply_by: null, seen_at: null, ...p
} as MailRow);

const parcel = (p: Partial<DraftParcel> = {}): DraftParcel => ({
	claimId: 'c1', orderName: '#Dropy-3286L', awb: '153508464556057', carrier: 'Delhivery', reason: 'wrong_product', status: 'escalated',
	raisedAt: '2026-12-02T08:00:00Z', rtoDeliveredAt: '2026-12-01T10:00:00Z', lastMoveAt: null, podRemarks: null, product: "Stila Heaven's Hue highlighter",
	links: { unboxing: 'https://drive.google.com/file/d/UNBOX/view', photos: 'https://drive.google.com/file/d/COLLAGE/view', packing: 'https://drive.google.com/file/d/PACK/view' },
	...p
});

const input = (rows: MailRow[], p: Partial<DraftInput> = {}): DraftInput => ({
	courier: 'shiprocket', ref: '#10908471', ticketNo: '10908471', state: 'reply_now', parcels: [parcel()], mail: mailState(rows, NOW), lastFollowAt: null, now: NOW, ...p
});

const ANY_TWO = `Dear Seller,
Thank you for reaching out, and we're sorry for the trouble with this shipment.
To start our investigation, please share any two of the following:
1) An unboxing video of the package
2) A copy of the Proof of Delivery (POD)
3) Photos of the delivered package with the AWB or shipping label clearly visible
4) Photos of the shipment's contents, showing what was inside the package
Please send at least 2 of these within 24 hours so we can move quickly on your case.`;

test('reads the courier\'s numbered list', () => {
	assert.deepEqual(askList(ANY_TWO).map((a) => [a.n, a.item]), [[1, 'unboxing'], [2, 'pod_copy'], [3, 'photos_label'], [4, 'photos_contents']]);
	const one = askList('1) Unboxing video of the RTO delivered shipment with the AWB/shipping label clearly visible.\n2) Please confirm whether negative remarks were mentioned on the POD while accepting the RTO shipment.');
	assert.deepEqual(one.map((a) => a.item), ['unboxing', 'pod_remarks']);
});

test('signals in courier wording', () => {
	assert.ok(asksPodRemarks('Please confirm whether negative remarks were mentioned on the POD while accepting the RTO shipment.'));
	assert.ok(awbNotVisible('We have reviewed the unboxing video; however, the AWB number is not clearly visible in the video.'));
	assert.ok(wantsNewTicket('Your ticket 10296299 related to this email trail was previously resolved and closed, we therefore request you to create a new ticket'));
	assert.ok(lateRejection('we found that the concern was reported beyond the prescribed timeline'));
	assert.ok(lateRejection("This request was raised after the courier's 72-hour escalation window from delivery"));
	assert.ok(!lateRejection('The claim was rejected as the POD shows delivery.'));
});

test('"share any two": evidence reply in their numbering, POD copy left to them, packing video added', () => {
	const p = planReply(input([mail({ gmail_id: 'm1', direction: 'in', kind: 'needs_reply', body: ANY_TWO })]));
	assert.ok(isPlan(p));
	assert.equal(p.purpose, 'evidence');
	assert.equal(p.threadId, 't1');
	assert.equal(p.replyTo, 'm1');
	assert.equal(p.to, 'support@shiprocket.com');
	assert.match(p.subject, /^Re: Wrong product received in RTO/);
	assert.match(p.body, /Ticket 10908471 · AWB 153508464556057 · Order #Dropy-3286L/);
	assert.match(p.body, /1\) Unboxing video of the RTO parcel:\nhttps:\/\/drive.google.com\/file\/d\/UNBOX\/view/);
	assert.match(p.body, /3\) Photos of the parcel, label and all sides:\nhttps:\/\/drive.google.com\/file\/d\/COLLAGE\/view/);
	assert.doesNotMatch(p.body, /clearly visible/, 'DRC never claims the label is readable');
	assert.match(p.body, /4\) What was inside: shown in the unboxing video above\./);
	assert.doesNotMatch(p.body, /2\)/, 'no POD copy claimed');
	assert.match(p.body, /Packing video before dispatch, showing the correct item \(Stila Heaven's Hue highlighter\):\nhttps:\/\/drive.google.com\/file\/d\/PACK\/view/);
	assert.match(p.body, /Please take the claim forward\.\n\nTeam Dropy \| Dropy\.in \| support@dropy\.in$/);
	assert.deepEqual(p.missing, []);
	assert.equal(p.key, 'evidence:m1');
	assert.equal(p.summary, 'unboxing video · collage · packing video');
	// with the full-size label photo too: it follows the collage under the same number
	const l = planReply(input([mail({ gmail_id: 'm1', direction: 'in', kind: 'needs_reply', body: ANY_TWO })], { parcels: [parcel({ links: { ...parcel().links, label: 'https://drive.google.com/file/d/LABEL/view' } })] }));
	assert.ok(isPlan(l));
	assert.match(l.body, /3\) Photos of the parcel, label and all sides:\n\S+COLLAGE\S+\n\nAWB label, full size:\n\S+LABEL\S+/);
	assert.equal(l.summary, 'unboxing video · label photo (full size) · collage · packing video');
});

test('POD remarks question: asks JD once, then answers with what he said', () => {
	const ask = mail({
		gmail_id: 'm2', direction: 'in', kind: 'needs_reply', subject: 'DELIVERY DISPUTE ESCALATION - AWB 153508464725912',
		body: 'Dear Seller,\nTo help us proceed with the investigation, we request you to kindly share the below details within 24 hours:\n1) Please confirm whether negative remarks were mentioned on the POD while accepting the RTO shipment.'
	});
	const need = planReply(input([ask]));
	assert.ok(isNeed(need));
	assert.equal(need.need, 'pod_remarks');
	assert.deepEqual(need.claimIds, ['c1']);

	const p = planReply(input([ask], { parcels: [parcel({ podRemarks: 'none', orderName: '#Dropy-0975B', awb: '153508464725912' })] }));
	assert.ok(isPlan(p));
	assert.equal(p.purpose, 'pod_answer');
	assert.match(p.body, /No negative remarks were written on the POD\. The RTO parcel came back sealed/);
	assert.match(p.body, /The wrong product was found only when we opened it\./);
	assert.equal(p.summary.startsWith('POD: no remarks'), true);

	const w = planReply(input([ask], { parcels: [parcel({ podRemarks: 'written', reason: 'damaged' })] }));
	assert.ok(isPlan(w));
	assert.match(w.body, /Yes\. We wrote negative remarks on the POD/);
	assert.doesNotMatch(w.body, /came back sealed/);
});

test('"AWB not clearly visible": the full-size label photo only; a second complaint never gets the same photos back', () => {
	const first = mail({ gmail_id: 'm3', direction: 'in', kind: 'needs_reply', received_at: iso(NOW - 50 * H), body: 'We have reviewed the unboxing video; however, the AWB number is not clearly visible in the video. Kindly share a clear image of the AWB.' });
	const LABEL = 'https://drive.google.com/file/d/LABEL/view';
	// first time, no label photo on the claim (claims before this update): the collage, worded plainly
	const p = planReply(input([first]));
	assert.ok(isPlan(p));
	assert.match(p.body, /Photos of the RTO parcel, label and all sides:\nhttps:\/\/drive.google.com\/file\/d\/COLLAGE\/view/);
	assert.doesNotMatch(p.body, /clearly visible|Unboxing video|Packing video/, 'no claim it is readable; not the video they could not read');
	assert.equal(p.summary, 'collage');
	// first time, with the full-size label photo: that, not the collage
	const withLabel = { parcels: [parcel({ links: { ...parcel().links, label: LABEL } })] };
	const q = planReply(input([first], withLabel));
	assert.ok(isPlan(q));
	assert.match(q.body, /Close-up photo of the AWB label on the RTO parcel \(full size\):\nhttps:\/\/drive.google.com\/file\/d\/LABEL\/view/);
	assert.doesNotMatch(q.body, /COLLAGE/);
	assert.equal(q.summary, 'label photo (full size)');

	// we answered with the collage, they say it again (real #0729G / #7759J wording): JD replies himself with a new close-up
	const ours = mail({ gmail_id: 'o3', direction: 'out', kind: 'ours', received_at: iso(NOW - 40 * H), body: 'Hi Team, photos: https://drive.google.com/file/d/COLLAGE/view' });
	const again = mail({ gmail_id: 'm5', direction: 'in', kind: 'update', received_at: iso(NOW - 2 * H), body: 'Dear Seller, Upon reviewing the shared image, we noticed that the AWB number of the RTO shipment is still not clearly visible. We request you to kindly reshare a clear image of the RTO shipment with the AWB number clearly visible.' });
	const n = planReply(input([first, ours, again]));
	assert.ok(isNeed(n));
	assert.equal(n.need, 'label_photo');
	assert.match(n.text, /Shiprocket still can't read the AWB/);
	// "still not visible" alone (first mail elsewhere) counts as a repeat too
	assert.ok(isNeed(planReply(input([again]))));
	// a full-size label photo they have not had yet: drafted
	const r = planReply(input([first, ours, again], withLabel));
	assert.ok(isPlan(r));
	assert.match(r.body, /LABEL/);
	// …but once sent, not again
	const ours2 = mail({ gmail_id: 'o4', direction: 'out', kind: 'ours', received_at: iso(NOW - 3 * H), body: `Close-up: ${LABEL}` });
	assert.ok(isNeed(planReply(input([first, ours, ours2, again], withLabel))));
});

test('Shiprocket closed the ticket: a new email with everything and the old ticket no.', () => {
	const closed = mail({ gmail_id: 'm4', direction: 'in', kind: 'update', body: 'Dear Dropy India, Your ticket 10203349 related to this email trail was previously resolved and closed, we therefore request you to create a new ticket from your seller panel for quicker resolution or write to us.' });
	const p = planReply(input([closed], { ref: '#10203349', ticketNo: '10203349' }));
	assert.ok(isPlan(p));
	assert.equal(p.purpose, 'new_ticket');
	assert.equal(p.threadId, null, 'a new email, not a reply');
	assert.equal(p.subject, 'Wrong product in RTO - AWB 153508464556057 (#Dropy-3286L) - earlier ticket 10203349');
	assert.match(p.body, /We first raised it on 2 Dec 2026 as ticket 10203349\. That ticket is now closed and you asked us to raise a new one\./);
	assert.match(p.body, /https:\/\/drive.google.com\/file\/d\/UNBOX\/view/);
});

test('rejected as late: push back only when DRC can show it was raised in time', () => {
	const late = mail({ gmail_id: 'm5', direction: 'in', kind: 'rejected', subject: 'Re: DELIVERY DISPUTE ESCALATION - AWB 14326362309730', body: 'Upon reviewing the case, we found that the concern was reported beyond the prescribed timeline. As per our policy, delivery-related disputes must be raised within 48–72 hours from the date of delivery.' });
	// RTO back 6 Dec 10:00, raised 8 Dec 13:33 IST (08:03Z) = 46 h later: inside 72 h
	const ok = planReply(input([late], { ref: '#10721222', ticketNo: '10721222', parcels: [parcel({ orderName: '#Dropy-5573', awb: '14326362309730', rtoDeliveredAt: '2026-12-06T10:00:00Z', raisedAt: '2026-12-08T08:03:00Z' })] }));
	assert.ok(isPlan(ok));
	assert.equal(ok.purpose, 'pushback');
	assert.match(ok.body, /This was not raised late\. The RTO was delivered back on 6 Dec 2026 and we raised it on 8 Dec 2026, 46 hours later, inside the 72-hour window\./);
	assert.equal(ok.subject, 'Re: DELIVERY DISPUTE ESCALATION - AWB 14326362309730');
	// raised 5 days after the RTO: nothing to argue
	const no = planReply(input([late], { parcels: [parcel({ rtoDeliveredAt: '2026-12-01T10:00:00Z', raisedAt: '2026-12-06T10:00:00Z' })] }));
	assert.equal(no, null);
	// #4204Z: DRC knows it as 10296299, Shiprocket answered as 11024278 — the draft quotes the live ticket and the first one
	const moved = planReply(input([late], { ref: '#10296299', ticketNo: '11024278', firstTicket: '10296299', parcels: [parcel({ orderName: '#Dropy-4204Z', awb: '153508464163655', rtoDeliveredAt: '2026-12-04T03:00:00Z', raisedAt: '2026-12-05T14:00:00Z' })] }));
	assert.ok(isPlan(moved));
	assert.match(moved.body, /^Hi Team,\n\nTicket 11024278 \(first raised as 10296299\) · AWB 153508464163655 · Order #Dropy-4204Z\n/);
});

test('follow-up due: a short nudge; lost past 60 days asks to close in our favour', () => {
	const ours = mail({ gmail_id: 'o1', direction: 'out', kind: 'ours', courier: 'velocity', sender: 'Dropy Support Team', subject: 'Re: [#133309] Reopened Ticket: 121167RTO delay', received_at: '2026-12-19T06:30:25Z', body: 'Hi Vani, AWB 372181028419 …' });
	const x = input([ours], {
		courier: 'velocity', ref: '#133309', ticketNo: '133309', state: 'follow_now',
		parcels: [parcel({ orderName: '#Dropy-1708-2', awb: '372181028419', carrier: 'Xpressbees', reason: 'lost', status: 'raised', lastMoveAt: '2026-09-29T10:00:00Z', links: {} })]
	});
	const p = planReply(x);
	assert.ok(isPlan(p));
	assert.equal(p.purpose, 'follow_up');
	assert.equal(p.to, 'support.shipping@velocity.in');
	assert.equal(p.replyTo, 'o1');
	assert.equal(p.subject, 'Re: [#133309] Reopened Ticket: 121167RTO delay');
	assert.match(p.body, /Following up on our mail of 19 Dec 2026\. The parcel has had no scan since 29 Sep 2026, well past your 60-day lifecycle\. Please close it in our favour and share the credit note\./);

	// an ordinary claim: one plain request
	const q = planReply({ ...x, parcels: [parcel({ status: 'raised', courier: 'velocity' } as Partial<DraftParcel>)] });
	assert.ok(isPlan(q));
	assert.match(q.body, /Please take the claim forward and share the outcome\./);
	// only approved claims left: ask for the credit note
	const c = planReply({ ...x, parcels: [parcel({ status: 'approved' })] });
	assert.ok(isPlan(c));
	assert.match(c.body, /Please share the credit note for these\./);
	// not due yet: nothing
	assert.equal(planReply({ ...x, state: 'waiting' }), null);
});

test('nothing to draft: we answered already, they asked for something DRC does not keep, or no evidence saved', () => {
	const ask = mail({ gmail_id: 'm6', direction: 'in', kind: 'needs_reply', body: ANY_TWO, received_at: iso(NOW - 10 * H) });
	const ours = mail({ gmail_id: 'o2', direction: 'out', kind: 'ours', body: 'Here are the details', received_at: iso(NOW - 2 * H) });
	assert.equal(planReply(input([ask, ours])), null, 'answered');
	const cctv = mail({ gmail_id: 'm7', direction: 'in', kind: 'needs_reply', body: 'Dear Seller, kindly share the warehouse CCTV footage within 24 hours so we can dispute the POD.' });
	assert.equal(planReply(input([cctv])), null);
	const none = planReply(input([ask], { parcels: [parcel({ links: {} })] }));
	assert.ok(isNeed(none));
	assert.equal(none.need, 'no_evidence');
});

test('draft links', () => {
	assert.equal(draftLink('t9', 'x'), 'https://mail.google.com/mail/?authuser=admin@dropy.in#all/t9');
	assert.equal(draftLink(null, '18c0ffee'), 'https://mail.google.com/mail/?authuser=admin@dropy.in#drafts?compose=18c0ffee');
});

test('packing link and product from the claim remarks (Velocity and Shiprocket formats)', () => {
	const vel = 'RTO for order #Dropy-0321R (AWB 7D144220107) was marked delivered back to our warehouse on 10 Dec 2026. On opening it, we found a different product inside.\nAffected item: E.l.f. Sheer For It Blush Tint Maple Latte 6.8 Millilitre (qty 1).\nPre-dispatch packing video with label: https://drive.google.com/file/d/1f993d6cIOE0J8EHqcKu7Y1uuKxpoPSOy/view\nUnboxing video showing all sides and the label: https://drive.google.com/file/d/1J0t/view';
	assert.deepEqual(fromRemarks(vel), { packing: 'https://drive.google.com/file/d/1f993d6cIOE0J8EHqcKu7Y1uuKxpoPSOy/view', product: 'E.l.f. Sheer For It Blush Tint Maple Latte 6.8 Millilitre' });
	const sr = 'RTO #Dropy-0975B (AWB 153508464725912) delivered back 19 Dec 2026. On opening: a different product inside, not what we shipped. Item: Gas-X Extra Strength Gas Relief S… Packing video: https://drive.google.com/file/d/1DmhO99Rs23F_VSxkiighAB2svGfhG6lH/view';
	assert.deepEqual(fromRemarks(sr), { packing: 'https://drive.google.com/file/d/1DmhO99Rs23F_VSxkiighAB2svGfhG6lH/view', product: 'Gas-X Extra Strength Gas Relief S…' });
	assert.deepEqual(fromRemarks(null), { packing: null, product: null });
});
