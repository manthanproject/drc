import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleClaim, arrivedTicketText } from '../src/lib/stale-claim.ts';

test('a scanned parcel with an open not-received claim is stale; others are not', () => {
	const c = (reason: string, status: string) => ({ id: reason + status, reason, status });
	const scanned = { scanned_at: '2026-12-10T06:50:00Z' };
	assert.equal(staleClaim([c('mdnd', 'raised')], scanned)?.id, 'mdndraised');
	assert.equal(staleClaim([c('lost', 'escalated')], scanned)?.id, 'lostescalated');
	assert.equal(staleClaim([c('mdnd', 'draft')], scanned)?.id, 'mdnddraft');
	assert.equal(staleClaim([c('mdnd', 'raised')], { scanned_at: null }), null); // not here yet
	assert.equal(staleClaim([c('wrong_product', 'raised')], scanned), null); // a real RTO claim stays
	assert.equal(staleClaim([c('mdnd', 'approved')], scanned), null); // approved: money side, not withdrawn here
	assert.equal(staleClaim([c('mdnd', 'closed')], scanned), null);
});

test('one ticket message: arrived parcels to close, missing ones to keep chasing', () => {
	const t = arrivedTicketText('#128281', [{ orderName: '#Dropy-9248E', awb: '7D144210969' }, { orderName: '#Dropy-1625F', awb: '7D144209661' }], [{ orderName: '#Dropy-5063', awb: '7D144179895' }]);
	assert.equal(t.split('\n')[0], 'Update on ticket #128281: 7D144210969 (#Dropy-9248E) and 7D144209661 (#Dropy-1625F) have now reached our warehouse, please close them. 7D144179895 (#Dropy-5063) is still not received, please continue on it.');
	assert.match(t, /Team Dropy \| Dropy\.in \| support@dropy\.in$/);
	const one = arrivedTicketText('128486', [{ orderName: '#Dropy-5855', awb: '' }], []);
	assert.equal(one.split('\n')[0], 'Update on ticket #128486: #Dropy-5855 has now reached our warehouse, please close it.');
	const three = arrivedTicketText('10521702', [{ orderName: 'A', awb: '1' }, { orderName: 'B', awb: '2' }, { orderName: 'C', awb: '3' }], [{ orderName: 'D', awb: '4' }, { orderName: 'E', awb: '5' }]);
	assert.match(three, /1 \(A\), 2 \(B\) and 3 \(C\) have now reached our warehouse, please close them\. 4 \(D\) and 5 \(E\) are still not received, please continue on them\./);
	assert.ok(!/costech/i.test(t));
});

test('a parcel arrives while its ticket has no number yet', () => {
	const t = arrivedTicketText('9001 pending', [{ orderName: '#Dropy-9001', awb: '7D100000001' }], []);
	assert.equal(t.split('\n')[0], 'Update on our ticket: 7D100000001 (#Dropy-9001) has now reached our warehouse, please close it.');
});
