import { json } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { db } from '#lib/server/supabase.ts';
import { findPacking, type PackingRecord } from '#lib/server/droppy.ts';
import { claimFiles } from '#lib/server/claim-files.ts';
import type { PackingInfo } from '#lib/claim-files.ts';
import type { RequestHandler } from './$types';

/** Packing video from DROPPY-Log (read only): found / missing / purged. With ?files=1 also every file the claim can attach. */
export const GET: RequestHandler = async ({ request, params, cookies, url }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	const { data } = await db().from('rtos').select('id, forward_awb').eq('id', params.id).maybeSingle();
	let info: PackingInfo = { state: 'missing' };
	let p: PackingRecord | null = null;
	if (data?.forward_awb) {
		try {
			p = await findPacking(data.forward_awb);
			if (p?.videoFileId) info = p.filesDeleted ? { state: 'purged' } : { state: 'found', url: `https://drive.google.com/file/d/${encodeURIComponent(p.videoFileId)}/view` };
		} catch (e) {
			console.error('packing lookup failed', e);
			info = { state: 'error' };
		}
	}
	if (data && url.searchParams.get('files') === '1') {
		try {
			info.files = await claimFiles(data.id, p);
		} catch (e) {
			console.error('claim files failed', e); // the card falls back to its plain list
		}
	}
	return json(info);
};
