import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boxAt, muteMoov, muteMp4 } from '../src/lib/mp4-mute.ts';
import { flattenMp4 } from '../src/lib/mp4-flatten.ts';

const read = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const silent = read('normal.mp4'); // a normal MP4 without sound
const frag = read('fragmented.mp4'); // video + tone, as Chrome's recorder writes it
const plan = flattenMp4(frag)!;
const normal = new Uint8Array(await new Blob([plan.head as BlobPart, ...plan.ranges.map(([s, e]) => frag.slice(s, e) as BlobPart)]).arrayBuffer()); // video + tone, a normal MP4

function moovOf(b: Uint8Array): Uint8Array {
	for (let i = 0; i < b.length; ) {
		const x = boxAt(b, i, b.length)!;
		if (x.type === 'moov') return b.slice(x.start, x.end);
		i = x.end;
	}
	throw new Error('no moov');
}
const text = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const count = (b: Uint8Array, s: string) => text(b).split(s).length - 1;
const file = (b: Uint8Array, name = 'a.mp4', type = 'video/mp4') => new File([b as BlobPart], name, { type });
const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer());

test('muteMoov: the sound track is taken out of the index, the video track and the length stay', () => {
	const moov = moovOf(normal);
	assert.equal(count(moov, 'trak'), 2);
	const out = muteMoov(moov)!;
	assert.equal(out.length, moov.length);
	assert.equal(count(out, 'trak'), 1);
	assert.ok(text(out).slice(text(out).indexOf('trak')).includes('vide'));
	assert.equal(muteMoov(out), null, 'already mute: nothing to do');
});

test('muteMp4: same size, only the sound track\'s name changes, every other byte is the original', async () => {
	const out = await bytes(await muteMp4(file(normal, 'box.mp4')));
	assert.equal(out.length, normal.length);
	const diff = [...out.keys()].filter((i) => out[i] !== normal[i]);
	assert.equal(diff.length, 3, "'trak' → 'free' (the r stays)");
	assert.equal(text(normal.slice(diff[0], diff[0] + 4)), 'trak');
	assert.equal(text(out.slice(diff[0], diff[0] + 4)), 'free');
});

test('muteMp4: keeps name and type, finds an index at the end of the file and behind a 64-bit mdat', async () => {
	const moov = moovOf(normal);
	const ftyp = normal.slice(0, boxAt(normal, 0, normal.length)!.end);
	const big = new Uint8Array(16 + 40); // mdat with a 64-bit size
	new DataView(big.buffer).setUint32(0, 1);
	big.set([0x6d, 0x64, 0x61, 0x74], 4);
	new DataView(big.buffer).setUint32(12, big.length);
	const f = await muteMp4(new File([ftyp as BlobPart, big as BlobPart, moov as BlobPart], 'IMG_1.MOV', { type: 'video/quicktime' }));
	assert.equal(f.name, 'IMG_1.MOV');
	assert.equal(f.type, 'video/quicktime');
	assert.equal(count(await bytes(f), 'trak'), 1);
});

test('muteMp4: a recorder file is left alone until its header is fixed, then the sound goes', async () => {
	const f = file(frag);
	assert.equal(await muteMp4(f), f);
	const out = await muteMp4(file(normal));
	assert.equal(out.size, normal.length);
	assert.equal(count(moovOf(await bytes(out)), 'trak'), 1);
});

test('muteMp4: a silent video, or anything it does not understand, comes back as the same file', async () => {
	for (const b of [silent, new Uint8Array(0), new Uint8Array([1, 2, 3]), new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0]), normal.slice(0, 200)]) {
		const f = file(b);
		assert.equal(await muteMp4(f), f);
	}
});
