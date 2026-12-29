// Barcode reading in the browser, shared by the Scan screen and the claim photos.
import { fitInside, loadImage, type Rect } from './collage.ts';
import { judgeCodes, sharpenForReading, type AwbVerdict } from './awb-check.ts';

const FORMATS = ['code_128', 'code_39', 'code_93', 'codabar', 'itf', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code', 'data_matrix', 'pdf417'];

type Found = { rawValue: string; boundingBox?: { x: number; y: number; width: number; height: number } };
export type Detector = { detect: (v: HTMLVideoElement | HTMLCanvasElement) => Promise<Found[]> };

/** Native reader where the phone has one (Android Chrome), else a WebAssembly reader (iPhone, Windows). */
export async function getDetector(): Promise<Detector> {
	const Native = (globalThis as any).BarcodeDetector;
	if (Native?.getSupportedFormats) {
		try {
			const have: string[] = await Native.getSupportedFormats();
			if (have.includes('code_128')) return new Native({ formats: FORMATS.filter((f) => have.includes(f)) });
		} catch {
			/* fall through */
		}
	}
	const { BarcodeDetector } = await import('barcode-detector/ponyfill');
	return new BarcodeDetector({ formats: FORMATS as any }) as unknown as Detector;
}

let shared: Promise<Detector> | null = null;
/** Load the reader ahead of time, so the check after a photo is instant. */
export const warmUp = () => {
	shared ??= getDetector();
	shared.catch(() => (shared = null));
};

export type PhotoCheck = (AwbVerdict | { state: 'unknown' }) & { zoom?: string };

/** Is this parcel's AWB readable in the picture? null: the reader did not load. A picture it stumbles over counts as "no". */
export async function readsAwb(c: HTMLCanvasElement, awbs: (string | null | undefined)[]): Promise<boolean | null> {
	warmUp();
	const detector = await shared?.catch(() => null);
	if (!detector) return null;
	const found = await detector.detect(c).catch(() => []);
	return judgeCodes(found.map((f) => f.rawValue), awbs).state === 'match';
}

/**
 * Reads the label at the size it has inside the collage, so the answer is about what the courier will see.
 * `part`: only this piece of the image (the label tile of a finished collage). 'unknown' = the reader did not load
 * or took too long: a person has to look. `zoom` = a close-up of the AWB that was read.
 */
export async function checkAwbPhoto(file: Blob, awbs: (string | null | undefined)[], box: { w: number; h: number }, part?: Rect): Promise<PhotoCheck> {
	const work = async (): Promise<PhotoCheck> => {
		warmUp();
		const detector = await shared!;
		const img = await loadImage(file);
		const src = part ?? { x: 0, y: 0, w: img.width, h: img.height };
		const r = fitInside(src.w, src.h, { x: 0, y: 0, ...box });
		const c = document.createElement('canvas');
		c.width = r.w;
		c.height = r.h;
		const g = c.getContext('2d')!;
		g.imageSmoothingQuality = 'high';
		g.drawImage(img, src.x, src.y, src.w, src.h, 0, 0, r.w, r.h);
		if ('close' in img) (img as ImageBitmap).close();
		let verdict: AwbVerdict = { state: 'none' };
		for (const again of [false, true]) {
			const found = await detector.detect(again ? sharpened(c) : c);
			const v = judgeCodes(found.map((f) => f.rawValue), awbs);
			if (v.state === 'match') {
				const hit = found.find((f) => judgeCodes([f.rawValue], [v.code]).state === 'match')?.boundingBox;
				return { ...v, zoom: hit && hit.width > 0 ? closeUp(c, hit) : undefined };
			}
			if (verdict.state === 'none') verdict = v;
		}
		return verdict;
	};
	try {
		return await Promise.race([work(), new Promise<PhotoCheck>((res) => setTimeout(() => res({ state: 'unknown' }), 9_000))]);
	} catch {
		return { state: 'unknown' };
	}
}

function sharpened(c: HTMLCanvasElement): HTMLCanvasElement {
	const o = document.createElement('canvas');
	o.width = c.width;
	o.height = c.height;
	const g = o.getContext('2d', { willReadFrequently: true })!;
	g.drawImage(c, 0, 0);
	const d = g.getImageData(0, 0, o.width, o.height);
	sharpenForReading(d.data, o.width, o.height);
	g.putImageData(d, 0, 0);
	return o;
}

/** The barcode with the number printed above or below it, as a small picture. */
function closeUp(c: HTMLCanvasElement, b: { x: number; y: number; width: number; height: number }): string {
	const x = Math.max(0, b.x - b.width * 0.3), y = Math.max(0, b.y - Math.max(b.height, 60) * 0.8);
	const w = Math.min(c.width - x, b.width * 1.6), h = Math.min(c.height - y, Math.max(b.height, 60) * 2.6);
	const o = document.createElement('canvas');
	o.width = Math.round(w);
	o.height = Math.round(h);
	o.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, o.width, o.height);
	return o.toDataURL('image/jpeg', 0.9);
}
