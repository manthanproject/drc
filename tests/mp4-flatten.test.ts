import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flattenMp4, isFragmentedMp4 } from '../src/lib/mp4-flatten.ts';

// fragmented.mp4: 2 s test pattern + tone, fragmented the way Chrome's recorder writes it (50 video, 95 audio samples)
const frag = new Uint8Array(readFileSync(new URL('./fixtures/fragmented.mp4', import.meta.url)));
const normal = new Uint8Array(readFileSync(new URL('./fixtures/normal.mp4', import.meta.url)));

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const tag = (b: Uint8Array, i: number) => String.fromCharCode(...b.subarray(i + 4, i + 8));
function top(b: Uint8Array) {
	const out: { type: string; start: number; end: number }[] = [];
	for (let i = 0; i < b.length; ) {
		const size = u32(b, i);
		out.push({ type: tag(b, i), start: i, end: i + size });
		i += size;
	}
	return out;
}
/** All boxes of a type anywhere inside [from, to). */
function all(b: Uint8Array, type: string, from = 0, to = b.length): number[] {
	const found: number[] = [];
	for (let i = from; i < to; ) {
		const size = u32(b, i);
		const t = tag(b, i);
		if (t === type) found.push(i);
		if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(t)) found.push(...all(b, type, i + 8, i + size));
		i += size;
	}
	return found;
}
const build = (src: Uint8Array) => {
	const plan = flattenMp4(src)!;
	const parts = [plan.head, ...plan.ranges.map(([s, e]) => src.subarray(s, e))];
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let i = 0;
	for (const p of parts) (out.set(p, i), (i += p.length));
	return { plan, out };
};

test('spots a recorder (fragmented) MP4 and leaves normal ones alone', () => {
	assert.equal(isFragmentedMp4(frag), true);
	assert.equal(isFragmentedMp4(normal), false);
	assert.equal(flattenMp4(normal), null);
	assert.equal(isFragmentedMp4(new Uint8Array([1, 2, 3])), false);
});

test('flattened file: ftyp, moov, mdat only, real duration, every sample kept', () => {
	const { plan, out } = build(frag);
	assert.deepEqual(top(out).map((x) => x.type), ['ftyp', 'moov', 'mdat']);
	assert.ok(Math.abs(plan.duration - 2) < 0.1, `duration ${plan.duration}`);
	const mvhd = all(out, 'mvhd')[0];
	assert.ok(u32(out, mvhd + 24) > 1900, 'header duration is no longer 0');
	assert.equal(all(out, 'mvex').length, 0);
	const counts = all(out, 'stsz').map((i) => u32(out, i + 16)).sort((a, b) => a - b);
	assert.deepEqual(counts, [50, 95]);
	// mdat holds exactly the copied media, and the chunk offsets point inside it
	const mdat = top(out).find((x) => x.type === 'mdat')!;
	assert.equal(mdat.end - mdat.start - 8, plan.ranges.reduce((n, [s, e]) => n + e - s, 0));
	for (const stco of all(out, 'stco')) {
		const n = u32(out, stco + 12);
		for (let k = 0; k < n; k++) {
			const off = u32(out, stco + 16 + k * 4);
			assert.ok(off >= mdat.start + 8 && off < mdat.end, `chunk offset ${off} inside mdat`);
		}
	}
	// key frames listed for video (GOP 10 → 5 key frames in 50)
	const stss = all(out, 'stss');
	assert.equal(stss.length, 1);
	assert.equal(u32(out, stss[0] + 12), 5);
});

test('first sample of the video chunk table is the first video frame of the original', () => {
	const { out } = build(frag);
	// the original's first moof → first trun data is the first sample; the flat file must start its mdat with it
	const mdat = top(out).find((x) => x.type === 'mdat')!;
	const firstChunk = Math.min(...all(out, 'stco').map((i) => u32(out, i + 16)));
	assert.equal(firstChunk, mdat.start + 8);
});

test('the quick check works on just the start of a file', () => {
	assert.equal(isFragmentedMp4(frag.subarray(0, 4096)), true);
	assert.equal(isFragmentedMp4(normal.subarray(0, 2048)), false);
});
