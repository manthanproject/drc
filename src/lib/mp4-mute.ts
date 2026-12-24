// Claim videos carry no sound (24 Dec 2026). DRC's own recorder never opens the microphone; a video from the camera
// app or the gallery comes with a sound track, which is taken out here before the upload.
//
// No re-encode: every "soun" track in the file's index (moov) is renamed to "free", a box players skip. The file keeps
// its exact size, so no offset moves. The unused sound bytes stay inside mdat, but no track points to them any more.

const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const tag = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

type Box = { type: string; start: number; body: number; end: number };

/** One box header; `b` needs 16 bytes from the box start (8 when the file ends there). `end` = where the parent ends. */
export function boxAt(b: Uint8Array, i: number, end: number, base = 0): Box | null {
	if (i + 8 > b.length) return null;
	let size = u32(b, i);
	let head = 8;
	if (size === 1) {
		if (i + 16 > b.length) return null;
		size = u32(b, i + 8) * 2 ** 32 + u32(b, i + 12);
		head = 16;
	} else if (size === 0) size = end - (base + i); // runs to the end of the file
	if (size < head || base + i + size > end) return null;
	return { type: tag(b, i + 4), start: base + i, body: base + i + head, end: base + i + size };
}

function kids(b: Uint8Array, box: Box): Box[] {
	const out: Box[] = [];
	for (let i = box.body; i + 8 <= box.end; ) {
		const x = boxAt(b, i, box.end);
		if (!x) break; // e.g. the 4 zero bytes QuickTime puts at the end of a list
		out.push(x);
		i = x.end;
	}
	return out;
}

/** `moov` (the whole box) without its sound tracks, same length. Null = nothing to take out, or a file it must not touch. */
export function muteMoov(moov: Uint8Array): Uint8Array | null {
	const root = boxAt(moov, 0, moov.length);
	if (!root || root.type !== 'moov') return null;
	const top = kids(moov, root);
	if (top.some((x) => x.type === 'mvex')) return null; // fragmented: later pieces still name the sound track
	const traks = top.filter((x) => x.type === 'trak');
	const sound = traks.filter((t) => {
		const mdia = kids(moov, t).find((x) => x.type === 'mdia');
		const hdlr = mdia && kids(moov, mdia).find((x) => x.type === 'hdlr');
		return !!hdlr && tag(moov, hdlr.body + 8) === 'soun';
	});
	if (!sound.length || sound.length === traks.length) return null; // no sound, or nothing but sound
	const out = moov.slice();
	for (const t of sound) out.set([0x66, 0x72, 0x65, 0x65], t.start + 4); // 'free'
	return out;
}

/** The same MP4 / MOV without sound. Reads only the box headers and the index, so a big file is fine. Anything else
 *  (WebM, no sound track, an unknown layout) comes back as it is. */
export async function muteMp4(f: File): Promise<File> {
	try {
		for (let at = 0; at + 8 <= f.size; ) {
			const x = boxAt(new Uint8Array(await f.slice(at, at + 16).arrayBuffer()), 0, f.size, at);
			if (!x) return f;
			if (x.type === 'moov') {
				if (x.end - x.start > 64 * 1048576) return f;
				const muted = muteMoov(new Uint8Array(await f.slice(x.start, x.end).arrayBuffer()));
				return muted ? new File([f.slice(0, x.start), muted as BlobPart, f.slice(x.end)], f.name, { type: f.type }) : f;
			}
			at = x.end;
		}
	} catch {
		/* unreadable: upload it as it is */
	}
	return f;
}
