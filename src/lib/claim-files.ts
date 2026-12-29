// Which files go into the courier's claim form, and do they fit? (29 Dec 2026, pure, tested)
// Velocity's form takes 5 files, 20 MB together. Shiprocket takes about 10 MB per video. A packing video is 48–145 MB.
import { CLAIM_VIDEO_MAX } from './claims.ts';

const MB = 1024 * 1024;
/** Files come through DRC's server in pieces: one Vercel answer holds 4.5 MB at most. */
export const PIECE = 4_000_000;

export type FileWhat = 'unboxing' | 'packing' | 'pack_label' | 'collage' | 'front' | 'back' | 'label';
/** One file in Drive. sig: DRC's own proof that this browser may ask for it (server/file-sig.ts). */
export interface DriveFile {
	id: string;
	size: number | null;
	mime: string | null;
	sig: string;
}
/** 'yes': the barcode reader found this parcel's AWB in the small copy. null: not checked. */
export type AwbFlag = 'yes' | 'no' | null;
export interface ClaimFile extends DriveFile {
	what: FileWhat;
	/** the small copy that goes into the form instead of the full video */
	small?: (DriveFile & { awb: AwbFlag }) | null;
}
/** Answer of /api/rto/[id]/packing: the packing video, and every file this claim can attach. */
export interface PackingInfo {
	state: 'found' | 'missing' | 'purged' | 'error' | 'loading';
	url?: string;
	files?: ClaimFile[];
}

export const FILE_LABEL: Record<FileWhat, string> = {
	unboxing: 'Unboxing video',
	packing: 'Packing video',
	pack_label: 'Label photo from packing',
	collage: 'Photo collage',
	front: 'Front photo',
	back: 'Back photo',
	label: 'Label photo'
};
const ORDER: FileWhat[] = ['unboxing', 'packing', 'pack_label', 'collage', 'front', 'back', 'label'];
export const isVideo = (w: FileWhat) => w === 'unboxing' || w === 'packing';

/** Together (Velocity, seen 28 Dec 2026) or each video on its own (Shiprocket, tested 19 Dec 2026). */
export const FORM_LIMIT = {
	velocity: { together: 20 * MB, files: 5 },
	shiprocket: { each: 10 * MB }
} as const;

/** Room left over, so a form that counts a little differently still takes the files. */
const SPARE = 0.5 * MB;
/** A packing copy is never squeezed below this (the label stops being readable) and never made bigger than needed. */
const PACKING_LEAST = 5 * MB, PACKING_MOST = 12 * MB;

export interface FileRow {
	what: FileWhat;
	label: string;
	/** the file that goes into the form: the small copy when there is one */
	use: DriveFile;
	size: number | null;
	awb: AwbFlag;
	isSmall: boolean;
	/** too big for this form: make a small copy */
	big: boolean;
	/** how big a small copy may be */
	max: number;
}
export interface FormPlan {
	rows: FileRow[];
	/** all sizes known */
	known: boolean;
	total: number;
	fits: boolean;
	/** "3 files, 16.3 of 20 MB" */
	text: string;
	/** 0…1 for the bar; null when the courier has no limit for all files together */
	used: number | null;
}

const oneDecimal = (n: number) => (n / MB).toFixed(1);

export function formPlan(files: ClaimFile[], courier: string | null | undefined): FormPlan {
	// the label photo taken at packing only helps when the AWB can't be read in the small packing copy
	const unread = files.some((f) => f.what === 'packing' && f.small?.awb === 'no');
	const list = files.filter((f) => f.what !== 'pack_label' || unread).sort((a, b) => ORDER.indexOf(a.what) - ORDER.indexOf(b.what));
	const size = (f: ClaimFile | undefined) => (f ? (f.small?.size ?? f.size) : null);
	const of = (w: FileWhat) => list.find((f) => f.what === w);
	const together = courier === 'shiprocket' ? null : FORM_LIMIT.velocity.together;
	const known = list.every((f) => size(f) !== null);
	const total = list.reduce((n, f) => n + (size(f) ?? 0), 0);
	const photos = list.filter((f) => !isVideo(f.what)).reduce((n, f) => n + (size(f) ?? 0), 0);

	const unboxing = size(of('unboxing')) ?? 0;
	const packing = size(of('packing')) ?? 0;
	const over = together !== null && total > together;
	// the unboxing video is the main proof: it is only made small when a small packing copy would not be enough
	const unboxingBig = together === null ? unboxing > CLAIM_VIDEO_MAX : over && unboxing > CLAIM_VIDEO_MAX && unboxing + photos + Math.min(packing, PACKING_LEAST) + SPARE > together;
	const packingMax = together === null ? CLAIM_VIDEO_MAX : Math.min(PACKING_MOST, Math.max(PACKING_LEAST, together - SPARE - photos - (unboxingBig ? CLAIM_VIDEO_MAX : unboxing)));
	const packingBig = together === null ? packing > CLAIM_VIDEO_MAX : over && packing > packingMax;

	const rows = list.map((f): FileRow => ({
		what: f.what,
		label: FILE_LABEL[f.what],
		use: f.small ?? f,
		size: size(f),
		awb: f.small?.awb ?? null,
		isSmall: !!f.small,
		big: f.what === 'unboxing' ? unboxingBig : f.what === 'packing' ? packingBig || (size(f) === null && !f.small) : false,
		max: f.what === 'packing' ? Math.floor(packingMax) : CLAIM_VIDEO_MAX
	}));
	const n = `${rows.length} file${rows.length === 1 ? '' : 's'}`;
	return {
		rows,
		known,
		total,
		fits: known && (together === null ? !rows.some((r) => r.big) : !over),
		text: !known ? n : together === null ? `${n}, ${oneDecimal(total)} MB` : `${n}, ${oneDecimal(total)} of ${together / MB} MB`,
		used: together === null || !known ? null : Math.min(1, total / together)
	};
}

/** Name the file gets on the PC: 'Dropy-9001_packing.mp4'. */
export function downloadName(orderNo: string | null | undefined, what: FileWhat, mime: string | null | undefined): string {
	const order = String(orderNo ?? '').replace(/^#?(dropy-)?/i, '').replace(/[^\w-]+/g, '_') || 'claim';
	const ext = /quicktime/.test(mime ?? '') ? 'mov' : /webm/.test(mime ?? '') ? 'webm' : /png/.test(mime ?? '') ? 'png' : /webp/.test(mime ?? '') ? 'webp' : isVideo(what) ? 'mp4' : 'jpg';
	return `Dropy-${order}_${what === 'collage' ? 'photos' : what}.${ext}`;
}

/** The pieces a file is fetched in: [from, to] in bytes, both included. */
export function pieces(size: number, piece = PIECE): [number, number][] {
	const out: [number, number][] = [];
	for (let a = 0; a < size; a += piece) out.push([a, Math.min(size, a + piece) - 1]);
	return out;
}
