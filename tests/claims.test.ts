import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe as say } from '../src/lib/history.ts';
import { REASONS, reasonOf, velocityDisputeType, claimRemarks, isDummyItem, mediaFileName, extOf, dateLong, claimStatus, mdndRemarks, bulkSameMinute, dateTimeLong, shiprocketDispute, shiprocketDeadline, shiprocketRemarks, shiprocketMdndRemarks, fitRemarks, carrierShort } from '../src/lib/claims.ts';

test('every reason maps to a Velocity dispute type (same mapping as create_rto_claim)', () => {
	const want: Record<string, string> = { wrong: 'wrong_product', damaged: 'damaged', missing: 'missing_items', leak: 'damaged', empty: 'missing_items', near_expiry: 'wrong_product' };
	for (const r of REASONS) {
		assert.equal(r.claimReason, want[r.key], r.key);
		assert.ok(velocityDisputeType(r.claimReason), r.key);
	}
	assert.equal(velocityDisputeType('wrong_product'), 'Wrong Product Received');
	assert.equal(velocityDisputeType('damaged'), 'Damaged Product Received');
	assert.equal(velocityDisputeType('missing_items'), 'Missing items in package');
	assert.equal(velocityDisputeType('mdnd'), 'MDND');
	assert.equal(velocityDisputeType('lost'), null);
	assert.equal(reasonOf('nope'), undefined);
});

test('remarks: order, AWB, delivered date, finding, items, links, value', () => {
	const t = claimRemarks({
		order_no: '3379', forward_awb: '7D139889794', order_value: '3100.4', rto_delivered_at: '2026-10-03T20:30:00Z', received_at: '2026-10-05T06:00:00Z',
		reason: 'wrong', items: [{ title: 'Cream  A ', qty: 1 }, { title: 'Serum B', qty: 2 }],
		links: { packing: 'https://p', unboxing: 'https://u', folder: 'https://f' }
	});
	assert.equal(t, [
		'RTO for order #Dropy-3379 (AWB 7D139889794) was delivered back to our warehouse on 4 Oct 2026. On opening it, we found a different product inside, not the item we shipped.',
		'Affected items: Cream A (qty 1); Serum B (qty 2).',
		'Pre-dispatch packing video with label: https://p',
		'Unboxing video showing all sides and the label: https://u',
		'Photo collage (label, front, back and all 4 sides) and videos: https://f',
		'Claim value ₹3,100 (full order value). Please approve and issue a credit note.'
	].join('\n'));
	assert.ok(!/costech/i.test(t));
});

test('remarks: no courier date → scan date; missing links dropped; suffix order kept', () => {
	const t = claimRemarks({ order_no: '1642-1', forward_awb: 'X1', order_value: 999, rto_delivered_at: null, received_at: '2026-10-06T06:00:00Z',
		reason: 'leak', items: [{ title: 'Toner', qty: 1 }], links: { unboxing: 'https://u' } });
	assert.match(t, /#Dropy-1642-1 \(AWB X1\) was received back at our warehouse on 6 Oct 2026\. On opening it, the product had leaked/);
	assert.match(t, /^Affected item: Toner \(qty 1\)\.$/m);
	assert.ok(!t.includes('packing video'));
	assert.ok(!t.includes('Photo collage'));
});

test('Pay on Delivery dummy line is not a product', () => {
	assert.equal(isDummyItem({ sku: null, title: 'Pay on Delivery' }), true);
	assert.equal(isDummyItem({ sku: '', title: 'pay on delivery charges' }), true);
	assert.equal(isDummyItem({ sku: 'Dropy-B01', title: 'Pay on Delivery' }), false);
	assert.equal(isDummyItem({ sku: null, title: 'Foaming cleanser sample' }), false);
});

test('media file names are safe and in IST', () => {
	assert.equal(mediaFileName('3379', 'front', 'JPG', Date.parse('2026-10-06T06:12:00Z')), '3379_front_20261006-1142.jpg');
	assert.equal(mediaFileName('1642-1-1', 'unboxing_video', 'webm', Date.parse('2026-10-06T20:00:00Z')), '1642-1-1_unboxing_video_20261007-0130.webm');
	assert.equal(mediaFileName('Krishna 1005/x', 'label', '', 0), 'Krishna_1005_x_label_19700101-0530.bin');
	assert.equal(extOf('IMG_1.HEIC', 'image/heic'), 'heic');
	assert.equal(extOf('blob', 'video/webm;codecs=vp9,opus'), 'webm');
	assert.equal(extOf('', 'image/jpeg'), 'jpg');
	assert.equal(extOf(null, 'video/quicktime'), 'mov');
	assert.equal(dateLong('2026-10-03T19:00:00Z'), '4 Oct 2026');
});

test('claim status words', () => {
	assert.deepEqual(claimStatus('draft'), { label: 'Draft, not raised', tone: 'bad' });
	assert.equal(claimStatus('raised').label, 'Raised');
	assert.equal(claimStatus('weird').label, 'weird');
});

test('history wording for claims', () => {
	const ev = (payload: any) => ({ id: 1, source: 'user', kind: 'stage_change', payload, received_at: '2026-10-06T06:00:00Z' });
	assert.equal(say(ev({ action: 'claim', to: 'claim', claim: { reason: 'wrong', n_items: 1, n_restock: 2 }, args: { scanned: true } })).text,
		'Scanned · RTO claim: Wrong product (1 item), saved as Draft · 2 items to Ready Stock');
	assert.equal(say(ev({ action: 'claim_raised', to: 'claim', args: { ticket_ref: '#106500' } })).text, 'Claim marked raised (ref #106500)');
	assert.equal(say(ev({ action: 'claim_raised', to: 'claim', args: {}, undone: true })).text, 'Claim marked raised (undone)');
});

test('MDND remarks: delivered time + place, packing link, full value; bulk line only when it helps', () => {
	const base = { order_no: '3136', forward_awb: '7D139886865', carrier_name: 'DTDC Standard 250G', order_value: '4175.00', rto_delivered_at: '2026-10-05T16:02:00Z', last_event_text: 'Return - Delivered', last_event_location: 'VASHI BRANCH , MUMBAI' };
	assert.equal(mdndRemarks({ ...base, packing: 'https://p' }), [
		'RTO for order #Dropy-3136 (AWB 7D139886865, DTDC) is marked "Return - Delivered" on 5 Oct 2026 at 9:32 pm at VASHI BRANCH, MUMBAI, but it has not been received at our warehouse.',
		'Pre-dispatch packing video with label: https://p',
		'Please share the POD (receiver signature / delivery photo / receiver name and ID) within 48 hours, or treat the shipment as lost and settle the claim for the full order value of ₹4,175.'
	].join('\n'));
	const noPlace = mdndRemarks({ ...base, last_event_text: 'RTO FDM Prepared', bulk: { count: 3, at: '2026-09-29T15:31:00Z' } });
	assert.match(noPlace, /Delivered" on 5 Oct 2026 at 9:32 pm, but/);
	assert.match(noPlace, /^DTDC marked 3 of our RTOs as delivered in the same minute \(29 Sep 2026 at 9:01 pm\)/m);
	assert.equal(dateTimeLong('2026-10-07T06:35:00Z'), '7 Oct 2026 at 12:05 pm');
	assert.match(mdndRemarks({ ...base, last_event_location: ' , ' }), /Delivered" on 5 Oct 2026 at 9:32 pm, but/, 'empty DTDC place dropped');
});

test('bulk same-minute evidence: 3+ same courier in one minute, none received', () => {
	const at = '2026-09-29T15:31:20Z';
	const t = { id: 'a', carrier_name: 'DTDC Standard', rto_delivered_at: at };
	const others = [
		{ id: 'b', carrier_name: 'DTDC Standard 250G', rto_delivered_at: '2026-09-29T15:31:05Z' },
		{ id: 'c', carrier_name: 'DTDC', rto_delivered_at: '2026-09-29T15:31:59Z' },
		{ id: 'd', carrier_name: 'Delhivery', rto_delivered_at: at },
		{ id: 'e', carrier_name: 'DTDC', rto_delivered_at: '2026-09-29T15:32:00Z' }
	];
	assert.deepEqual(bulkSameMinute(t, [t, ...others]), { count: 3, at });
	assert.equal(bulkSameMinute(t, [t, others[0]]), null, 'only 2: not convincing');
	assert.equal(bulkSameMinute(t, [t, others[0], { ...others[1], scanned_at: '2026-10-01T05:00:00Z' }]), null, 'one of them arrived: skip');
	assert.equal(bulkSameMinute({ ...t, rto_delivered_at: null }, others), null);
});

test('evidence progress: new collage claims and old photo claims', async () => {
	const { evidenceProgress } = await import('../src/lib/claims.ts');
	assert.deepEqual(evidenceProgress([]), { have: 0, need: 2 });
	assert.deepEqual(evidenceProgress(['unboxing_video', 'collage']), { have: 2, need: 2 });
	assert.deepEqual(evidenceProgress(['unboxing_video', 'front', 'back']), { have: 3, need: 4 });
	assert.deepEqual(evidenceProgress(['unboxing_video', 'front', 'back', 'label', 'packing_shortcut']), { have: 4, need: 4 });
});

test('Shiprocket dispute option per reason + 72 h window', () => {
	for (const r of REASONS) assert.ok(shiprocketDispute(r.claimReason), r.key);
	assert.deepEqual(shiprocketDispute('mdnd'), { concern: 'Order Not Delivered', pick: null });
	assert.equal(shiprocketDispute('wrong_product')?.pick, 'Wrong Product Received');
	assert.equal(shiprocketDispute('damaged')?.concern, 'Wrong / Damaged / Partial / Empty Package Delivered');
	assert.equal(shiprocketDispute('lost'), null);
	assert.equal(shiprocketDeadline('2026-10-20T09:04:00Z'), '2026-10-23T09:04:00.000Z');
	assert.equal(shiprocketDeadline(null), null);
});

test('Shiprocket remarks fit the 255-character box', () => {
	const base = { order_no: '8247623497', forward_awb: '153508463592228', order_value: 14676, rto_delivered_at: '2026-10-20T09:04:00Z', received_at: '2026-10-21T06:00:00Z', reason: 'wrong' as const };
	const long = shiprocketRemarks({ ...base, items: [{ title: 'Thorne Womens Multi 50 Plus Comprehensive Daily Multivitamin Without Iron And Copper For Postmenopausal Support 180 Caps', qty: 1 }],
		links: { packing: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/view' } });
	assert.ok(long.length <= 255, String(long.length));
	assert.match(long, /^RTO #Dropy-8247623497 \(AWB 153508463592228\) delivered back 20 Oct 2026\. On opening: a different product inside, not what we shipped\. Item: Thorne Womens/);
	assert.match(long, /Packing video: https:\/\/drive\.google\.com\/file\/d\/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456\/view$/);
	const short = shiprocketRemarks({ ...base, items: [{ title: 'Serum', qty: 1 }], links: {} });
	assert.equal(short, 'RTO #Dropy-8247623497 (AWB 153508463592228) delivered back 20 Oct 2026. On opening: a different product inside, not what we shipped. Item: Serum. Unboxing video and AWB photo attached.');
});

test('a full-size label photo next to the collage keeps the new evidence count (0033)', async () => {
	const { evidenceProgress } = await import('../src/lib/claims.ts');
	assert.deepEqual(evidenceProgress(['unboxing_video', 'collage', 'label']), { have: 2, need: 2 });
	assert.deepEqual(evidenceProgress(['collage', 'label']), { have: 1, need: 2 });
});

// ---------- Shiprocket's box keeps 255 characters and cuts the rest, links too (29 Dec 2026) ----------
const LINK = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/view';
const NOT_BACK = { order_no: '9001N', forward_awb: 'SH100000001IN', carrier_name: 'India Post-Business Parcel Prepaid_2.0', order_value: 1999, rto_delivered_at: '2026-12-27T06:45:00Z', last_event_text: 'Return - Delivered', last_event_location: 'Hilltown S.O' };

test('Shiprocket "not received" remarks: facts, request and the whole link in 255 characters', () => {
	const t = shiprocketMdndRemarks({ ...NOT_BACK, packing: LINK });
	assert.equal(t, `RTO #Dropy-9001N (AWB SH100000001IN) marked delivered 27 Dec, 12:15 pm at Hilltown S.O, but never reached our warehouse. Please share the POD or settle Rs 1,999. Packing video: ${LINK}`);
	assert.ok(t.length <= 255, String(t.length));
	assert.doesNotMatch(t, /\n|₹/); // one line, plain letters
});

test('Shiprocket "not received" remarks: never over 255, never half a link, whatever comes in', () => {
	const places = ['Hilltown S.O', 'NAVI MUMBAI TURBHE MIDC SECTOR 19 PARCEL HUB AND DISTRIBUTION CENTRE , MAHARASHTRA', '', ' , '];
	const orders = ['9001N', '9000000001', 'Offline 9005', '9006-1-1'];
	for (const last_event_location of places)
		for (const order_no of orders)
			for (const packing of [LINK, null])
				for (const bulk of [null, { count: 4, at: '2026-12-27T06:45:00Z' }]) {
					const t = shiprocketMdndRemarks({ ...NOT_BACK, order_no, last_event_location, packing, bulk });
					assert.ok(t.length <= 255, `${t.length}: ${t}`);
					assert.match(t, /never reached our warehouse\./);
					assert.match(t, /Please share the POD or settle Rs 1,999\./);
					if (t.includes('http')) assert.ok(t.includes(LINK), t);
				}
	// a long place is shortened before the link goes
	assert.match(shiprocketMdndRemarks({ ...NOT_BACK, last_event_location: 'HILLTOWN BRANCH , NEW HILLTOWN', packing: LINK }), /at HILLTOWN BRANCH, but never reached our warehouse\. .*\/view$/);
	// 4 parcels "delivered" in one minute say more than the packing video
	assert.match(shiprocketMdndRemarks({ ...NOT_BACK, packing: LINK, bulk: { count: 4, at: '2026-12-27T06:45:00Z' } }), /4 of our RTOs were marked delivered in the same minute, none arrived\./);
});

test('an old long draft is shortened when the card opens: same facts, whole link', () => {
	const old = mdndRemarks({ ...NOT_BACK, packing: LINK });
	assert.ok(old.length > 255);
	const t = fitRemarks(old);
	assert.ok(t.length <= 255, String(t.length));
	assert.match(t, /^RTO #Dropy-9001N \(AWB SH100000001IN\) marked delivered 27 Dec, 12:15 pm at Hilltown S\.O, but never reached our warehouse\./);
	assert.ok(t.includes('Please share the POD or settle Rs 1,999.'));
	assert.ok(t.includes(LINK), t);
	const many = fitRemarks(mdndRemarks({ ...NOT_BACK, packing: LINK, bulk: { count: 4, at: '2026-12-27T06:45:00Z' } }));
	assert.ok(many.length <= 255 && many.includes('POD') && (many.includes(LINK) || many.includes('4 of our RTOs were marked delivered in the same minute, none arrived.')), many);
	assert.equal(fitRemarks(t), t, 'a text that fits is left alone');
	assert.equal(fitRemarks('Short text.\nSecond line.'), 'Short text.\nSecond line.');
});

test('a text typed by hand is shortened by whole sentences, never through a link', () => {
	const typed = `Wrong product came back. ${'The box was sealed and we opened it on camera. '.repeat(5)}Packing video: ${LINK} Please approve the claim.`;
	const t = fitRemarks(typed);
	assert.ok(t.length <= 255, String(t.length));
	assert.ok(t.startsWith('Wrong product came back.'));
	assert.ok(t.includes(LINK));
	assert.ok(t.includes('Please approve the claim.'));
	// an old wrong-product text: what was found inside stays, before any link
	const wrong = fitRemarks(claimRemarks({ order_no: '9001', forward_awb: '100000000000001', order_value: 1999, rto_delivered_at: '2026-12-27T06:45:00Z', received_at: '2026-12-28T10:03:00Z', reason: 'wrong', items: [{ title: 'Daily Multivitamin 180 Caps', qty: 1 }], links: { packing: LINK, unboxing: LINK, folder: LINK } }));
	assert.ok(wrong.length <= 255 && wrong.includes('we found a different product inside, not the item we shipped.'), wrong);
	const one = fitRemarks('word '.repeat(80));
	assert.ok(one.length <= 255 && one.endsWith('…'), one);
	// the request stays, even when the second sentence would fill the box
	const ask = fitRemarks('RTO #Dropy-9001N (AWB SH100000001IN) shows "Delivered" on 27 Dec 2026, but nobody came to our warehouse that day and nothing was handed over to us. Our CCTV of the whole day shows no courier at the gate, we checked it twice. Please share the POD (receiver signature, delivery photo, receiver name and ID) or approve the claim for Rs 1,999.');
	assert.ok(ask.length <= 255 && ask.endsWith('Please share the POD or approve the claim for Rs 1,999.'), ask);
	const linkOnly = fitRemarks(`${'x'.repeat(200)} ${LINK}`);
	assert.ok(linkOnly.length <= 255 && (!linkOnly.includes('http') || linkOnly.includes(LINK)), linkOnly);
});

test('India Post keeps its full name', () => {
	assert.equal(carrierShort('India Post-Business Parcel Prepaid_2.0'), 'India Post');
	assert.equal(carrierShort('DTDC Standard 250G'), 'DTDC');
	assert.equal(carrierShort(null), 'the courier');
});
