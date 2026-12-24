import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeCodes, sharpenForReading } from '../src/lib/awb-check.ts';

test('the parcel\'s own AWB counts, forward or RTO, whatever the case or spacing', () => {
	assert.deepEqual(judgeCodes(['153500000012345'], ['153500000012345', null]), { state: 'match', code: '153500000012345' });
	assert.deepEqual(judgeCodes(['ORDER-77', '*7d100000001*'], ['7D100000001']), { state: 'match', code: '7D100000001' });
	assert.deepEqual(judgeCodes(['515000000001'], ['372000000001', '515000000001']), { state: 'match', code: '515000000001' });
	assert.deepEqual(judgeCodes(['{"awb":"153500000012345","pin":"400705"}'], ['153500000012345']), { state: 'match', code: '153500000012345' });
});

test('another code is not a match, and the longest one is named', () => {
	assert.deepEqual(judgeCodes(['400705', '153500000099999'], ['153500000012345']), { state: 'other', code: '153500000099999' });
	assert.deepEqual(judgeCodes(['1234567'], ['1234']), { state: 'other', code: '1234567' }); // short numbers must match exactly
});

test('nothing read, or empty codes', () => {
	assert.deepEqual(judgeCodes([], ['153500000012345']), { state: 'none' });
	assert.deepEqual(judgeCodes(['', '  ', null], ['153500000012345']), { state: 'none' });
	assert.deepEqual(judgeCodes(['153500000012345'], [null, undefined, '']), { state: 'other', code: '153500000012345' });
});

test('sharpening makes an edge steeper, keeps flat areas and see-through values', () => {
	const w = 24, h = 6, px = new Uint8ClampedArray(w * h * 4);
	const soft = (x: number) => Math.min(200, Math.max(60, 60 + (x - 8) * 20)); // dark to light over 8 pixels
	for (let i = 0; i < w * h; i++) px.set([soft(i % w), soft(i % w), soft(i % w), 255], i * 4);
	const at = (x: number) => px[(2 * w + x) * 4];
	const before = at(13) - at(10);
	sharpenForReading(px, w, h);
	assert.equal(at(1), 60);
	assert.equal(at(22), 200);
	assert.ok(at(8) < 60 && at(15) > 200, `${at(8)} ${at(15)}`);
	assert.ok(at(13) - at(10) >= before);
	assert.equal(px[3], 255);
});
