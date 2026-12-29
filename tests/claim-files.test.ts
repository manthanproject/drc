import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formPlan, downloadName, pieces, type ClaimFile, type FileWhat } from '../src/lib/claim-files.ts';
import { lookPlan } from '../src/lib/video-awb.ts';

const MB = 1024 * 1024;
const f = (what: FileWhat, mb: number | null, small?: number, awb: 'yes' | 'no' | null = 'yes'): ClaimFile => ({
	what, id: `id-${what}`, size: mb === null ? null : Math.round(mb * MB), mime: what === 'unboxing' || what === 'packing' ? 'video/mp4' : 'image/jpeg', sig: 's',
	small: small === undefined ? null : { id: `small-${what}`, size: Math.round(small * MB), mime: 'video/mp4', sig: 't', awb }
});
const row = (p: ReturnType<typeof formPlan>, w: FileWhat) => p.rows.find((r) => r.what === w)!;

test('Velocity: a 56 MB packing video is too big, and the copy gets what is left of the 20 MB', () => {
	const p = formPlan([f('collage', 0.9), f('packing', 56.2), f('unboxing', 8.3)], 'velocity');
	assert.deepEqual(p.rows.map((r) => r.what), ['unboxing', 'packing', 'collage']);
	assert.equal(p.text, '3 files, 65.4 of 20 MB');
	assert.equal(p.fits, false);
	assert.equal(p.used, 1);
	assert.deepEqual(p.rows.map((r) => r.big), [false, true, false]);
	assert.ok(Math.abs(row(p, 'packing').max / MB - 10.3) < 0.01, String(row(p, 'packing').max / MB)); // 20 - 0.5 - 0.9 - 8.3
});

test('Velocity: with the small copy everything fits, whatever size the copy was allowed', () => {
	for (const [unboxing, photos] of [[8.9, 0.9], [12.2, 0.9], [2, 4], [8.9, 5]] as const) {
		const before = formPlan([f('unboxing', unboxing), f('packing', 145), f('collage', photos)], 'velocity');
		const allowed = row(before, 'packing').max / MB;
		assert.ok(allowed >= 5 && allowed <= 12, String(allowed));
		const after = formPlan([f('unboxing', unboxing), f('packing', 145, allowed), f('collage', photos)], 'velocity');
		assert.equal(after.fits, true, `${unboxing} + ${photos}: ${after.text}`);
		assert.equal(after.rows.some((r) => r.big), false);
		assert.equal(row(after, 'packing').use.id, 'small-packing');
		assert.equal(row(after, 'packing').awb, 'yes');
	}
});

test('Velocity: an old heavy unboxing video needs a small copy too, a 12 MB one does not', () => {
	const heavy = formPlan([f('unboxing', 38), f('packing', 60), f('collage', 1)], 'velocity');
	assert.deepEqual(heavy.rows.map((r) => r.big), [true, true, false]);
	assert.equal(row(heavy, 'unboxing').max, 9 * MB);
	const both = formPlan([f('unboxing', 38, 9), f('packing', 60, row(heavy, 'packing').max / MB), f('collage', 1)], 'velocity');
	assert.equal(both.fits, true, both.text);
	assert.deepEqual(formPlan([f('unboxing', 12.2), f('packing', 60), f('collage', 1)], 'velocity').rows.map((r) => r.big), [false, true, false]);
	assert.equal(formPlan([f('unboxing', 38)], 'velocity').rows[0].big, true, 'alone it is over 20 MB');
	assert.equal(formPlan([f('unboxing', 15), f('collage', 1)], 'velocity').fits, true, 'nothing to do under 20 MB');
});

test('a small copy that no longer fits may be made again, smaller', () => {
	const p = formPlan([f('unboxing', 12), f('packing', 60, 11), f('collage', 1)], 'velocity');
	assert.equal(p.fits, false);
	assert.equal(row(p, 'packing').big, true);
	assert.ok(row(p, 'packing').max < 11 * MB);
});

test('Shiprocket counts every video on its own, about 10 MB each', () => {
	const p = formPlan([f('unboxing', 8.7), f('packing', 48), f('collage', 1), f('label', 2)], 'shiprocket');
	assert.equal(p.text, '4 files, 59.7 MB');
	assert.equal(p.used, null);
	assert.deepEqual(p.rows.map((r) => r.big), [false, true, false, false]);
	assert.equal(row(p, 'packing').max, 9 * MB);
	assert.equal(formPlan([f('unboxing', 8.7), f('packing', 48, 8.9), f('collage', 1)], 'shiprocket').fits, true);
});

test('the label photo from packing is only offered when the AWB cannot be read in the small packing copy', () => {
	const label = f('pack_label', 1.5);
	assert.deepEqual(formPlan([f('packing', 60), label], 'velocity').rows.map((r) => r.what), ['packing']);
	assert.deepEqual(formPlan([f('packing', 60, 7, 'yes'), label], 'velocity').rows.map((r) => r.what), ['packing']);
	const no = formPlan([f('collage', 1), f('unboxing', 8), f('packing', 60, 7, 'no'), label], 'velocity');
	assert.deepEqual(no.rows.map((r) => r.what), ['unboxing', 'packing', 'pack_label', 'collage']);
	assert.equal(no.text, '4 files, 17.5 of 20 MB');
});

test('a size Drive did not tell: no verdict, but the packing video can still be made small', () => {
	const p = formPlan([f('unboxing', 8), f('packing', null)], 'velocity');
	assert.equal(p.known, false);
	assert.equal(p.fits, false);
	assert.equal(p.text, '2 files');
	assert.equal(row(p, 'packing').big, true);
	assert.deepEqual(formPlan([], 'velocity').rows, []);
});

test('names on the PC', () => {
	assert.equal(downloadName('9001', 'packing', 'video/mp4'), 'Dropy-9001_packing.mp4');
	assert.equal(downloadName('#Dropy-9001N', 'collage', 'image/jpeg'), 'Dropy-9001N_photos.jpg');
	assert.equal(downloadName('Offline 9005/x', 'unboxing', 'video/quicktime'), 'Dropy-Offline_9005_x_unboxing.mov');
	assert.equal(downloadName(null, 'label', null), 'Dropy-claim_label.jpg');
});

test('pieces cover the file once, without gaps', () => {
	const p = pieces(10_000_001, 4_000_000);
	assert.deepEqual(p, [[0, 3_999_999], [4_000_000, 7_999_999], [8_000_000, 10_000_000]]);
	assert.deepEqual(pieces(4_000_000, 4_000_000), [[0, 3_999_999]]);
	assert.deepEqual(pieces(0, 4), []);
});

test('the AWB is looked for at the end of a packing video first, at the start of an unboxing video', () => {
	assert.deepEqual(lookPlan(60, 'end'), [[50, 60, 1], [35, 50, 2], [0, 35, 4]]);
	assert.deepEqual(lookPlan(60, 'start'), [[0, 10, 1], [10, 25, 2], [25, 60, 4]]);
	assert.deepEqual(lookPlan(8, 'end'), [[0, 8, 1]]);
	assert.deepEqual(lookPlan(12, 'start'), [[0, 10, 1], [10, 12, 2]]);
});
