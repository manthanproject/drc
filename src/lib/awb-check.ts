// "Can the courier read the AWB on this label photo?" (pure, tested). The barcode reader gives the codes it found in the
// photo; this decides what they mean for the parcel in hand.

export type AwbVerdict =
	| { state: 'match'; code: string } // this parcel's AWB was read
	| { state: 'other'; code: string } // something was read, but not this parcel's AWB (another parcel, or an order barcode)
	| { state: 'none' }; // nothing could be read: blurred, too far or cut off

const plain = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** codes: what the reader found. awbs: every AWB this parcel may carry (forward and RTO). */
export function judgeCodes(codes: (string | null | undefined)[], awbs: (string | null | undefined)[]): AwbVerdict {
	const found = codes.map(plain).filter(Boolean);
	for (const raw of awbs) {
		const awb = plain(raw);
		// a QR code can hold the AWB among other things; short numbers would match by accident
		if (awb && found.some((c) => c === awb || (awb.length >= 8 && c.includes(awb)))) return { state: 'match', code: awb };
	}
	const other = found.sort((a, b) => b.length - a.length)[0];
	return other ? { state: 'other', code: other.slice(0, 24) } : { state: 'none' };
}

/**
 * A sharper, grey copy of RGBA pixels (in place), only for the barcode reader: it reads a slightly soft label far more
 * often this way, and a person can still read that label. The photo that is saved and sent is never changed.
 */
export function sharpenForReading(px: Uint8ClampedArray, w: number, h: number, amount = 1.6) {
	const grey = new Float32Array(w * h);
	for (let i = 0; i < grey.length; i++) grey[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
	const soft = blur(blur(grey, w, h), w, h);
	for (let i = 0; i < grey.length; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = grey[i] + (grey[i] - soft[i]) * amount;
}

/** Average over 5 x 5 pixels, edges repeated. */
function blur(src: Float32Array, w: number, h: number): Float32Array {
	const mid = new Float32Array(src.length), out = new Float32Array(src.length);
	const line = (from: Float32Array, to: Float32Array, start: number, step: number, n: number) => {
		const at = (k: number) => from[start + step * (k < 0 ? 0 : k >= n ? n - 1 : k)];
		let sum = at(-2) + at(-1) + at(0) + at(1) + at(2);
		for (let k = 0; k < n; k++) {
			to[start + step * k] = sum / 5;
			sum += at(k + 3) - at(k - 2);
		}
	};
	for (let y = 0; y < h; y++) line(src, mid, y * w, 1, w);
	for (let x = 0; x < w; x++) line(mid, out, x, w, h);
	return out;
}
