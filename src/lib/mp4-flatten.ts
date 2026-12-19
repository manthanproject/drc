// Chrome's in-app recorder (MediaRecorder) writes "fragmented" MP4: an empty header whose duration is 0, then the
// video in small moof + mdat pieces. Phones and Drive play it, but upload checkers that read the header (Shiprocket's
// claim form) see a 0-second video. flattenMp4 rebuilds it as a normal MP4 (one moov with the full sample tables,
// then one mdat) without re-encoding: same frames, same size, ~1 s on a phone.
//
// It only plans the new file: `head` (ftyp + moov + mdat header) plus byte ranges of the original to copy after it,
// so the browser can build the result as a Blob of slices without holding two copies in memory.

type Box = { type: string; start: number; body: number; end: number };
type Sample = { size: number; duration: number; flags: number; cts: number };
type Chunk = { track: number; offset: number; size: number; samples: Sample[] };
type Track = {
	id: number;
	handler: string;
	tkhd: Uint8Array;
	mdhd: Uint8Array;
	hdlr: Uint8Array;
	minfKeep: Uint8Array[]; // vmhd / smhd / dinf …
	stsd: Uint8Array;
	timescale: number;
	start: number | null; // first baseMediaDecodeTime
	next: number | null; // decode time where the next fragment should start
	last: Sample | null; // last sample read, to absorb small gaps between fragments
	trex: { dur: number; size: number; flags: number };
};

export type FlatPlan = { head: Uint8Array; ranges: [number, number][]; duration: number };

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const i32 = (b: Uint8Array, i: number) => u32(b, i) | 0;
const u64 = (b: Uint8Array, i: number) => u32(b, i) * 2 ** 32 + u32(b, i + 4);
const tag = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

function* boxes(b: Uint8Array, from: number, to: number): Generator<Box> {
	let i = from;
	while (i + 8 <= to) {
		let size = u32(b, i);
		let body = i + 8;
		if (size === 1) {
			size = u64(b, i + 8);
			body = i + 16;
		} else if (size === 0) size = to - i;
		if (size < 8 || i + size > to) throw new Error('bad box');
		yield { type: tag(b, i + 4), start: i, body, end: i + size };
		i += size;
	}
}
const kids = (b: Uint8Array, box: Box) => [...boxes(b, box.body, box.end)];
const find = (list: Box[], type: string) => list.find((x) => x.type === type);

// ---------- writing ----------
const be32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const cat = (parts: Uint8Array[]) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let i = 0;
	for (const p of parts) {
		out.set(p, i);
		i += p.length;
	}
	return out;
};
const ascii = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
const box = (type: string, ...parts: Uint8Array[]) => {
	const body = cat(parts);
	return cat([be32(body.length + 8), ascii(type), body]);
};
const full = (type: string, version: number, flags: number, ...parts: Uint8Array[]) => box(type, new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
const words = (ns: number[]) => {
	const out = new Uint8Array(ns.length * 4);
	const v = new DataView(out.buffer);
	ns.forEach((n, k) => v.setUint32(k * 4, n >>> 0));
	return out;
};

/** True when the file is a fragmented MP4 (a moov with mvex, or moof boxes). Works on just the first part of a file:
 *  recorders write the small moov first, so the first few hundred KB are enough. */
export function isFragmentedMp4(b: Uint8Array): boolean {
	try {
		for (let i = 0; i + 8 <= b.length; ) {
			let size = u32(b, i);
			let body = i + 8;
			const type = tag(b, i + 4);
			if (size === 1) {
				if (i + 16 > b.length) return false;
				size = u64(b, i + 8);
				body = i + 16;
			} else if (size === 0) size = b.length - i;
			if (size < 8) return false;
			if (type === 'moof') return true;
			if (type === 'moov') return i + size <= b.length && [...boxes(b, body, i + size)].some((x) => x.type === 'mvex');
			i += size;
		}
		return false;
	} catch {
		return false;
	}
}

/** Plan a normal (non-fragmented) copy of a fragmented MP4. null = not fragmented / not something we understand. */
export function flattenMp4(b: Uint8Array): FlatPlan | null {
	const top = [...boxes(b, 0, b.length)];
	const moov = find(top, 'moov');
	if (!moov || !top.some((x) => x.type === 'moof')) return null;
	const moovKids = kids(b, moov);
	const mvhd = find(moovKids, 'mvhd');
	const mvex = find(moovKids, 'mvex');
	if (!mvhd || !mvex) return null;

	const tracks = new Map<number, Track>();
	for (const trak of moovKids.filter((x) => x.type === 'trak')) {
		const tk = kids(b, trak);
		const tkhd = find(tk, 'tkhd');
		const mdia = find(tk, 'mdia');
		if (!tkhd || !mdia) return null;
		const md = kids(b, mdia);
		const mdhd = find(md, 'mdhd');
		const hdlr = find(md, 'hdlr');
		const minf = find(md, 'minf');
		if (!mdhd || !hdlr || !minf) return null;
		const mi = kids(b, minf);
		const stbl = find(mi, 'stbl');
		if (!stbl) return null;
		const st = kids(b, stbl);
		const stsd = find(st, 'stsd');
		const stsz = find(st, 'stsz');
		if (!stsd) return null;
		if (stsz && u32(b, stsz.body + 8) > 0) return null; // samples already in moov: not a plain recorder file
		const tv = b[tkhd.body];
		const id = u32(b, tkhd.body + (tv === 1 ? 20 : 12));
		const mv = b[mdhd.body];
		tracks.set(id, {
			id,
			handler: tag(b, hdlr.body + 8),
			tkhd: b.subarray(tkhd.start, tkhd.end),
			mdhd: b.subarray(mdhd.start, mdhd.end),
			hdlr: b.subarray(hdlr.start, hdlr.end),
			minfKeep: mi.filter((x) => x.type !== 'stbl').map((x) => b.subarray(x.start, x.end)),
			stsd: b.subarray(stsd.start, stsd.end),
			timescale: u32(b, mdhd.body + (mv === 1 ? 20 : 12)),
			start: null,
			next: null,
			last: null,
			trex: { dur: 0, size: 0, flags: 0 }
		});
	}
	for (const trex of kids(b, mvex).filter((x) => x.type === 'trex')) {
		const t = tracks.get(u32(b, trex.body + 4));
		if (t) t.trex = { dur: u32(b, trex.body + 12), size: u32(b, trex.body + 16), flags: u32(b, trex.body + 20) };
	}
	if (!tracks.size) return null;

	// ---------- read every fragment ----------
	const chunks: Chunk[] = [];
	for (const moof of top.filter((x) => x.type === 'moof')) {
		let prevEnd = moof.start;
		for (const traf of kids(b, moof).filter((x) => x.type === 'traf')) {
			const tf = kids(b, traf);
			const tfhd = find(tf, 'tfhd');
			if (!tfhd) return null;
			const flags = u32(b, tfhd.body) & 0xffffff;
			const t = tracks.get(u32(b, tfhd.body + 4));
			if (!t) return null;
			let p = tfhd.body + 8;
			let base = prevEnd;
			if (flags & 0x1) {
				base = u64(b, p);
				p += 8;
			} else if (flags & 0x20000) base = moof.start;
			if (flags & 0x2) p += 4; // sample description index (one stsd entry in recorder files)
			let dDur = t.trex.dur, dSize = t.trex.size, dFlags = t.trex.flags;
			if (flags & 0x8) (dDur = u32(b, p)), (p += 4);
			if (flags & 0x10) (dSize = u32(b, p)), (p += 4);
			if (flags & 0x20) (dFlags = u32(b, p)), (p += 4);
			const tfdt = find(tf, 'tfdt');
			if (tfdt) {
				const time = b[tfdt.body] === 1 ? u64(b, tfdt.body + 4) : u32(b, tfdt.body + 4);
				if (t.start === null) t.start = time;
				// the recorder leaves a few ms between fragments: stretch (or trim) the previous sample so every
				// fragment starts exactly where the recorder put it, as players of the original file do
				if (t.last && t.next !== null && t.last.duration + (time - t.next) >= 1) t.last.duration += time - t.next;
				t.next = time;
			}
			let cursor = base;
			for (const trun of tf.filter((x) => x.type === 'trun')) {
				const v = b[trun.body];
				const rf = u32(b, trun.body) & 0xffffff;
				const n = u32(b, trun.body + 4);
				let q = trun.body + 8;
				if (rf & 0x1) (cursor = base + i32(b, q)), (q += 4);
				let first: number | null = null;
				if (rf & 0x4) (first = u32(b, q)), (q += 4);
				const samples: Sample[] = [];
				const at = cursor;
				for (let k = 0; k < n; k++) {
					const s: Sample = { duration: dDur, size: dSize, flags: k === 0 && first !== null ? first : dFlags, cts: 0 };
					if (rf & 0x100) (s.duration = u32(b, q)), (q += 4);
					if (rf & 0x200) (s.size = u32(b, q)), (q += 4);
					if (rf & 0x400) (s.flags = u32(b, q)), (q += 4);
					if (rf & 0x800) (s.cts = v === 1 ? i32(b, q) : u32(b, q)), (q += 4);
					samples.push(s);
					cursor += s.size;
					if (t.next !== null) t.next += s.duration;
					t.last = s;
				}
				if (cursor > b.length) return null; // truncated file
				if (n) chunks.push({ track: t.id, offset: at, size: cursor - at, samples });
			}
			prevEnd = cursor;
		}
	}
	if (!chunks.length) return null;
	chunks.sort((x, y) => x.offset - y.offset); // keep the recorder's audio/video interleaving

	// ---------- build moov ----------
	const mvVer = b[mvhd.body];
	const movieScale = u32(b, mvhd.body + (mvVer === 1 ? 20 : 12));
	const perTrack = [...tracks.values()].map((t) => {
		const mine = chunks.filter((c) => c.track === t.id);
		const samples = mine.flatMap((c) => c.samples);
		const mediaDur = samples.reduce((n, s) => n + s.duration, 0);
		const startMv = Math.round(((t.start ?? 0) * movieScale) / t.timescale);
		const durMv = Math.round((mediaDur * movieScale) / t.timescale);
		return { t, mine, samples, mediaDur, startMv, durMv };
	});
	const movieDur = Math.max(...perTrack.map((x) => x.startMv + x.durMv));

	const patchDur = (src: Uint8Array, v0At: number, v1At: number, dur: number) => {
		const out = src.slice();
		const v = new DataView(out.buffer);
		if (out[8] === 1) {
			v.setUint32(v1At, Math.floor(dur / 2 ** 32));
			v.setUint32(v1At + 4, dur >>> 0);
		} else v.setUint32(v0At, dur >>> 0);
		return out;
	};

	const buildMoov = (chunkOffset: (c: Chunk) => number) =>
		box(
			'moov',
			patchDur(b.subarray(mvhd.start, mvhd.end), 24, 32, movieDur), // mvhd duration: 8 hdr + 4 ver + 4+4 times + 4 scale
			...perTrack
				.filter((x) => x.samples.length)
				.map(({ t, mine, samples, mediaDur, startMv, durMv }) => {
					// stts
					const stts: number[] = [];
					for (const s of samples) {
						if (stts.length && stts[stts.length - 1] === s.duration) stts[stts.length - 2]++;
						else stts.push(1, s.duration);
					}
					// ctts (only if any sample has a composition offset)
					const ctts: number[] = [];
					if (samples.some((s) => s.cts !== 0)) {
						for (const s of samples) {
							if (ctts.length && ctts[ctts.length - 1] === s.cts) ctts[ctts.length - 2]++;
							else ctts.push(1, s.cts);
						}
					}
					// stss (video only, and only when not every frame is a key frame)
					const sync = samples.map((s, k) => ((s.flags & 0x10000) === 0 ? k + 1 : 0)).filter(Boolean);
					const needStss = t.handler === 'vide' && sync.length < samples.length;
					// stsc: one chunk per trun
					const stsc: number[] = [];
					mine.forEach((c, k) => {
						if (!stsc.length || stsc[stsc.length - 2] !== c.samples.length) stsc.push(k + 1, c.samples.length, 1);
					});
					const stbl = box(
						'stbl',
						t.stsd,
						full('stts', 0, 0, words([stts.length / 2, ...stts])),
						...(ctts.length ? [full('ctts', samples.some((s) => s.cts < 0) ? 1 : 0, 0, words([ctts.length / 2, ...ctts]))] : []),
						...(needStss ? [full('stss', 0, 0, words([sync.length, ...sync]))] : []),
						full('stsc', 0, 0, words([stsc.length / 3, ...stsc])),
						full('stsz', 0, 0, words([0, samples.length, ...samples.map((s) => s.size)])),
						full('stco', 0, 0, words([mine.length, ...mine.map(chunkOffset)]))
					);
					// tkhd duration: 8 hdr + 4 ver + creation, modification, track id, reserved (4 each in v0)
					const tkhd = patchDur(t.tkhd, 28, 36, startMv + durMv);
					const lang = t.mdhd[8] === 1 ? t.mdhd.subarray(40, 42) : t.mdhd.subarray(28, 30);
					const mdhd = full('mdhd', 0, 0, words([0, 0, t.timescale, mediaDur]), lang, new Uint8Array(2));
					// a track that starts late (audio priming) keeps its start with an empty edit
					const edts = startMv > 0 ? [box('edts', full('elst', 0, 0, words([2, startMv, 0xffffffff, 0x10000, durMv, 0, 0x10000])))] : [];
					return box('trak', tkhd, ...edts, box('mdia', mdhd, t.hdlr, box('minf', ...t.minfKeep, stbl)));
				})
		);

	const ftyp = box('ftyp', ascii('isom'), be32(512), ascii('isomiso2avc1mp41'));
	const dataSize = chunks.reduce((n, c) => n + c.size, 0);
	const moovSize = buildMoov(() => 0).length;
	let at = ftyp.length + moovSize + 8;
	if (at + dataSize > 0xffffffff) return null; // over 4 GB: not a phone recording
	const newOffset = new Map<Chunk, number>();
	for (const c of chunks) {
		newOffset.set(c, at);
		at += c.size;
	}
	const moovOut = buildMoov((c) => newOffset.get(c)!);
	const head = cat([ftyp, moovOut, be32(dataSize + 8), ascii('mdat')]);

	const ranges: [number, number][] = [];
	for (const c of chunks) {
		const last = ranges[ranges.length - 1];
		if (last && last[1] === c.offset) last[1] = c.offset + c.size;
		else ranges.push([c.offset, c.offset + c.size]);
	}
	return { head, ranges, duration: movieScale ? movieDur / movieScale : 0 };
}
