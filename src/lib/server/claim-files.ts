import { db } from './supabase.ts';
import { driveMeta, smallCopies, type DriveMeta } from './drive.ts';
import { fileSig } from './file-sig.ts';
import type { PackingRecord } from './droppy.ts';
import type { AwbFlag, ClaimFile, FileWhat } from '#lib/claim-files.ts';

const KINDS: Record<string, FileWhat> = { unboxing_video: 'unboxing', collage: 'collage', front: 'front', back: 'back', label: 'label' };

/** Every file this parcel's claim can attach, with sizes: from DRC's own media rows, plus the packing video from DROPPY-Log. */
export async function claimFiles(rtoId: string, packing: PackingRecord | null): Promise<ClaimFile[]> {
	const { data, error: e } = await db().from('rto_media').select('kind, drive_file_id, mime_type, size_bytes, uploaded_at').eq('rto_id', rtoId).is('trashed_at', null).order('uploaded_at', { ascending: false });
	if (e) throw new Error(`rto_media: ${e.message}`);
	const found = new Map<FileWhat, { id: string; size: number | null; mime: string | null }>(); // newest of each kind
	for (const m of data ?? []) {
		const what = KINDS[m.kind as string];
		if (what && !found.has(what)) found.set(what, { id: m.drive_file_id, size: m.size_bytes, mime: m.mime_type });
	}
	// the collage holds front and back already; the label is also kept at full size
	if (found.has('collage')) for (const w of ['front', 'back'] as const) found.delete(w);
	const live = !!packing?.videoFileId && !packing.filesDeleted;
	if (live) found.set('packing', { id: packing.videoFileId, size: null, mime: null });
	if (live && packing.labelPhotoId) found.set('pack_label', { id: packing.labelPhotoId, size: null, mime: null });

	// Drive tells the sizes DRC does not know, and which small copies there are. If it doesn't answer, the list still comes.
	const ask = <T,>(p: Promise<T>, what: string): Promise<T | null> => p.catch((err) => (console.error(`${what} skipped`, err), null));
	const [small, ...metas] = await Promise.all([
		ask(smallCopies(rtoId), 'small copies'),
		...[...found].map(([what, f]): Promise<[FileWhat, DriveMeta | null]> => (f.size ? Promise.resolve([what, null]) : ask(driveMeta(f.id), `size of ${what}`).then((m) => [what, m])))
	]);
	for (const [what, m] of metas) if (m) Object.assign(found.get(what)!, { size: m.size, mime: m.mime });
	// DROPPY deletes old packing videos; the small copy in the claim folder stays usable
	if (!live && packing?.videoFileId && small?.some((x) => x.of === packing.videoFileId)) found.set('packing', { id: packing.videoFileId, size: null, mime: null });

	return Promise.all(
		[...found].map(async ([what, f]): Promise<ClaimFile> => {
			const s = (small ?? []).find((x) => x.of === f.id);
			const awb: AwbFlag = s?.awb === 'yes' || s?.awb === 'no' ? s.awb : null;
			return { what, ...f, sig: await fileSig(f.id), small: s ? { id: s.id, size: s.size, mime: s.mime, sig: await fileSig(s.id), awb } : null };
		})
	);
}
