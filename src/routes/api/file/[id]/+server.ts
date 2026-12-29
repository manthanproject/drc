import { error } from '@sveltejs/kit';
import { requireUser, SESSION_COOKIE } from '#lib/server/session.ts';
import { okFileSig } from '#lib/server/file-sig.ts';
import { drivePiece, DriveError } from '#lib/server/drive.ts';
import { PIECE } from '#lib/claim-files.ts';
import type { RequestHandler } from './$types';

/**
 * One piece of a claim file in Drive: ?s=<DRC's proof>&from=<first byte>. Drive has no CORS for a browser, and a Vercel
 * answer holds 4.5 MB at most, so the browser asks piece by piece (drive-files.ts). The original is only read.
 */
export const GET: RequestHandler = async ({ request, params, url, cookies }) => {
	await requireUser(request, cookies.get(SESSION_COOKIE));
	if (!/^[\w-]{10,200}$/.test(params.id) || !(await okFileSig(params.id, url.searchParams.get('s')))) error(404, 'File not found');
	const from = Number(url.searchParams.get('from') ?? 0);
	if (!Number.isSafeInteger(from) || from < 0) error(400, 'Bad piece');
	try {
		const { bytes, total } = await drivePiece(params.id, from, from + PIECE - 1);
		if (bytes.byteLength > PIECE) error(502, 'Google Drive sent too much. Try again.');
		return new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'x-total': String(total), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
	} catch (e) {
		if (!(e instanceof DriveError)) throw e;
		console.error('file piece failed', e);
		error(502, `Google Drive did not answer (${e.code}). Try again.`);
	}
};
