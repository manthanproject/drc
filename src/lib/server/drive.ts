import { DRC_UPLOADER_URL, DRC_UPLOADER_TOKEN } from '$app/env/private';

const ROOT_NAME = 'DRC Claims Media';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3/files';

let cached: { token: string; until: number } | null = null;
let asking: Promise<string> | null = null; // one question to the uploader at a time, however many Drive calls wait for it
let rootId: string | null = null;

/** Drive call failed: the HTTP status (401, 403, 502…) is shown to staff so problems can be told apart. */
export class DriveError extends Error {
	constructor(public code: string, message: string) {
		super(message);
	}
}

/**
 * Short-lived Drive token for warhawkchaos, vended by the DRC Uploader Apps Script. Server only.
 * Apps Script hands out the account's CURRENT token, which may already be part-used, so it is kept
 * for 10 minutes only, and any 401 from Drive throws it away and fetches a fresh one (see withToken).
 */
async function driveToken(fresh = false): Promise<string> {
	if (!fresh && cached && Date.now() < cached.until) return cached.token;
	return (asking ??= askToken().finally(() => (asking = null)));
}
async function askToken(): Promise<string> {
	if (!DRC_UPLOADER_URL || !DRC_UPLOADER_TOKEN) throw new DriveError('env', 'DRC Uploader env vars missing');
	let last: unknown;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const r = await fetch(DRC_UPLOADER_URL, {
				method: 'POST',
				headers: { 'content-type': 'text/plain' },
				body: JSON.stringify({ token: DRC_UPLOADER_TOKEN, action: 'token' })
			});
			const text = await r.text();
			let j: { ok?: boolean; accessToken?: string; error?: string };
			try {
				j = JSON.parse(text);
			} catch {
				throw new DriveError(`uploader ${r.status}`, `Uploader returned non-JSON (HTTP ${r.status}): ${text.slice(0, 120)}`);
			}
			if (!j.ok || !j.accessToken) throw new DriveError('uploader', `Uploader: ${j.error ?? 'no token'}`);
			cached = { token: j.accessToken, until: Date.now() + 10 * 60 * 1000 };
			return j.accessToken;
		} catch (e) {
			last = e;
			if (e instanceof DriveError && e.code === 'uploader') throw e; // wrong secret etc.: retrying won't help
		}
	}
	throw last instanceof DriveError ? last : new DriveError('uploader', String(last));
}

/** Runs a Drive request; on 401 (token expired) gets a fresh token and tries once more. */
async function withToken(run: (token: string) => Promise<Response>): Promise<Response> {
	let r = await run(await driveToken());
	if (r.status === 401) {
		cached = null;
		r = await run(await driveToken(true));
	}
	return r;
}

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
	const r = await withToken((token) =>
		fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } })
	);
	if (!r.ok) throw new DriveError(`Drive ${r.status}`, `Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
	return r.json() as Promise<T>;
}

const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function findOrCreateFolder(name: string, parent: string): Promise<string> {
	const query = `name = '${q(name)}' and '${parent}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`;
	const found = await api<{ files: { id: string }[] }>(
		`${API}?q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`
	);
	if (found.files[0]) return found.files[0].id;
	const made = await api<{ id: string }>(`${API}?fields=id`, {
		method: 'POST',
		body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] })
	});
	return made.id;
}

/** Claim folder `Dropy-<order> (<awb>)` inside "DRC Claims Media". */
export async function claimFolder(orderNo: string, awb: string): Promise<{ id: string; url: string }> {
	rootId ??= await findOrCreateFolder(ROOT_NAME, 'root');
	const id = await findOrCreateFolder(`Dropy-${orderNo} (${awb})`, rootId);
	return { id, url: `https://drive.google.com/drive/folders/${id}` };
}

/** Starts a resumable upload the phone can PUT to directly (CORS allowed for `origin`). properties: small notes kept on the file. */
export async function startUpload(
	folderId: string,
	name: string,
	mimeType: string,
	size: number,
	origin: string,
	properties?: Record<string, string>
): Promise<string> {
	const r = await withToken((token) =>
		fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType', {
			method: 'POST',
			headers: {
				authorization: `Bearer ${token}`,
				'content-type': 'application/json; charset=UTF-8',
				'x-upload-content-type': mimeType || 'application/octet-stream',
				'x-upload-content-length': String(size),
				origin
			},
			body: JSON.stringify({ name, parents: [folderId], ...(properties ? { properties } : {}) })
		})
	);
	const location = r.headers.get('location');
	if (!r.ok || !location) throw new DriveError(`Drive ${r.status}`, `Upload session ${r.status}: ${(await r.text()).slice(0, 200)}`);
	return location;
}

/** 0 MB shortcut to a file we can only view (e.g. a DROPPY packing video). */
export async function addShortcut(folderId: string, targetId: string, name: string) {
	return api<{ id: string; name: string }>(`${API}?fields=id,name`, {
		method: 'POST',
		body: JSON.stringify({
			name,
			mimeType: 'application/vnd.google-apps.shortcut',
			parents: [folderId],
			shortcutDetails: { targetId }
		})
	});
}

/** Anyone with the link can VIEW (needed so Velocity can open the evidence links). Safe to repeat. */
export async function shareAnyoneReader(fileId: string) {
	return api<{ id: string }>(`${API}/${encodeURIComponent(fileId)}/permissions?fields=id&sendNotificationEmail=false`, {
		method: 'POST',
		body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false })
	});
}

/** Adds the shortcut only if the folder does not already hold one with that name. */
export async function ensureShortcut(folderId: string, targetId: string, name: string): Promise<{ id: string; created: boolean }> {
	const query = `name = '${q(name)}' and '${folderId}' in parents and trashed = false`;
	const found = await api<{ files: { id: string }[] }>(`${API}?q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`);
	if (found.files[0]) return { id: found.files[0].id, created: false };
	const made = await addShortcut(folderId, targetId, name);
	return { id: made.id, created: true };
}

export interface DriveMeta {
	id: string;
	name: string;
	size: number | null;
	mime: string | null;
}
const FIELDS = 'id,name,size,mimeType';
const meta = (f: { id: string; name: string; size?: string; mimeType?: string }): DriveMeta => ({ id: f.id, name: f.name, size: Number(f.size) > 0 ? Number(f.size) : null, mime: f.mimeType ?? null });

/** Size and type of one file (also a DROPPY packing video we can only view). */
export const driveMeta = async (id: string): Promise<DriveMeta> =>
	meta(await api(`${API}/${encodeURIComponent(id)}?fields=${FIELDS}&supportsAllDrives=true`));

/** Bytes from…to (both included) of a file, and its full size. */
export async function drivePiece(id: string, from: number, to: number): Promise<{ bytes: ArrayBuffer; total: number }> {
	const r = await withToken((token) =>
		fetch(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { headers: { authorization: `Bearer ${token}`, range: `bytes=${from}-${to}` } })
	);
	if (!r.ok) throw new DriveError(`Drive ${r.status}`, `Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
	// "bytes 0-3999999/58980509"; without it Drive sent the whole file
	const total = Number(r.headers.get('content-range')?.split('/')[1]) || Number(r.headers.get('content-length')) || 0;
	return { bytes: await r.arrayBuffer(), total };
}

/** Small copies made for a courier's form say in their name what they are, and in their notes which video they come from. */
export const SMALL_NAME = /_small_\d{8}/;
export interface SmallCopy extends DriveMeta {
	of: string; // Drive id of the full video
	awb: string; // 'yes' | 'no' | ''
}
/** The small copies DRC keeps for this parcel, newest first. */
export async function smallCopies(rtoId: string): Promise<SmallCopy[]> {
	const query = `properties has { key='drc_small' and value='${q(rtoId)}' } and trashed = false`;
	const list = await api<{ files: { id: string; name: string; size?: string; mimeType?: string; properties?: Record<string, string> }[] }>(
		`${API}?q=${encodeURIComponent(query)}&fields=files(${FIELDS},properties)&orderBy=${encodeURIComponent('createdTime desc')}&pageSize=20`
	);
	return list.files.map((f) => ({ ...meta(f), of: f.properties?.drc_of ?? '', awb: f.properties?.drc_awb ?? '' }));
}

/**
 * After a claim is saved: files DRC put in the claim folder that the claim does NOT use (retakes, failed tries)
 * go to Drive's Trash (30-day undo, never deleted). Only names DRC made (`<order>_…`), never shortcuts.
 */
export async function trashUnused(folderId: string, keepIds: string[], prefix: string): Promise<number> {
	const query = `'${folderId}' in parents and trashed = false`;
	const list = await api<{ files: { id: string; name: string; mimeType?: string }[] }>(
		`${API}?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType)&pageSize=100`
	);
	const keep = new Set(keepIds);
	let n = 0;
	for (const f of list.files) {
		if (keep.has(f.id) || !f.name.startsWith(prefix) || f.mimeType === 'application/vnd.google-apps.shortcut' || / \(shortcut\)$/.test(f.name) || SMALL_NAME.test(f.name)) continue;
		await api(`${API}/${encodeURIComponent(f.id)}?fields=id`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) });
		n++;
	}
	return n;
}
