// Gmail's getPlainBody() hard-wraps HTML-only mails, so courier phrases arrive split over two lines (23 Dec 2026:
// #0975B and #3286L rejections were filed as plain updates). Same reading at every line width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, replyByOf, parseMail, unwrap, type MailKind } from '../src/lib/ticket-mail.ts';
import { askList, asksPodRemarks, awbNotVisible, lateRejection, wantsNewTicket } from '../src/lib/reply-drafts.ts';

const wrap = (s: string, w: number) =>
	s.split('\n').map((p) => {
		const out: string[] = [];
		let l = '';
		for (const x of p.split(' ')) {
			if (l && `${l} ${x}`.length > w) { out.push(l); l = x; } else l = l ? `${l} ${x}` : x;
		}
		return [...out, l].join('\n');
	}).join('\n');
const WIDTHS = Array.from({ length: 31 }, (_, i) => 60 + i);

const MAILS: [MailKind, string][] = [
	['rejected', 'Dear Seller,\n\nGreetings from Shiprocket!\n\nAs the POD is not available, we regret to inform you that we are unable to escalate this concern further with the courier partner.\n\nWarm Regards,\nTeam Shiprocket'],
	['rejected', 'Dear Seller,\n\nWe requested you to share the POD with negative remarks on 3rd December, but you failed to provide the required document within the given timeline. Therefore, we regret to inform you that we will not be able to process the claim in your favour.'],
	['rejected', 'Dear Seller,\n\nSince no evidence of tampering was observed, we are unable to establish that the product was missing from the shipment at the time of delivery. Based on our investigation, we are unable to assist you further in this case.'],
	['rejected', 'Dear Seller,\n\nUpon reviewing the case, we found that the concern was reported beyond the prescribed timeline. As per our policy, disputes must be raised within 48–72 hours.'],
	['needs_reply', 'Dear Seller,\n\nUpon reviewing the shared image, we noticed that the AWB number of the RTO shipment is still not clearly visible.\n\nWe request you to kindly reshare a clear image of the RTO shipment with the AWB number clearly visible for further verification.'],
	['ack', "Hi Dropy India, Thanks for reaching out to us! We hope we were able to help you out. We'd love to hear your thoughts on your experience with us."],
	['update', 'Dear Seller,\n\nPlease find the latest updates regarding your shipments. We will keep you posted.']
];

test('every kind reads the same at any line width', () => {
	for (const [kind, text] of MAILS) for (const w of WIDTHS) assert.equal(kindOf(wrap(text, w), []), kind, `${kind} at ${w}: ${text.slice(20, 80)}`);
});

test('deadline and draft signals survive the wrap', () => {
	const at = '2026-12-23T10:48:16.000Z';
	const ask = 'To ensure we are able to resolve your issue smoothly, we would request you to share the required details within the next 48 hours. Please note that the ticket will be closed.';
	for (const w of WIDTHS) {
		assert.equal(replyByOf(wrap(ask, w), 'needs_reply', at), '2026-12-25T10:48:16.000Z');
		assert.ok(awbNotVisible(wrap(MAILS[4][1], w)));
		assert.ok(lateRejection(wrap(MAILS[3][1], w)));
		assert.ok(wantsNewTicket(wrap('We would like to inform you that this ticket was previously resolved and closed. Kindly create a new ticket for the same concern.', w)));
		assert.ok(asksPodRemarks(wrap('Kindly confirm if there were any negative remarks mentioned on the proof of delivery while accepting the shipment.', w)));
	}
});

test('a numbered list keeps its items when long lines are wrapped; closing words stay out', () => {
	const list = 'Dear Seller,\n\nPlease share the below details within 24 hours:\n1) An unboxing video of the RTO parcel in which the AWB label can be seen before the parcel is opened\n2) Were there any negative remarks that your team had mentioned on the POD while accepting the shipment?\n3) Images of the label\n\nRegards,\nTeam Shiprocket';
	for (const w of WIDTHS) {
		const a = askList(wrap(list, w));
		assert.deepEqual(a.map((x) => [x.n, x.item]), [[1, 'unboxing'], [2, 'pod_remarks'], [3, 'photos_label']], `width ${w}`);
		assert.doesNotMatch(a[2].text, /Regards/);
	}
	assert.equal(unwrap('Hi Team,\nshort line\n\nnext'), 'Hi Team,\nshort line\n\nnext');
});

test('the closing survey is dropped even when wrapped', () => {
	const m = { id: 's', thread_id: 't', date: '2026-12-22T09:27:21Z', from: 'support@shiprocket.com', to: 'admin@dropy.in', subject: 'DELIVERY DISPUTE', html: '', text: 'Thanks for reaching out to us! We hope we were able to help\nyou out' };
	assert.equal(parseMail(m as never), null);
});
