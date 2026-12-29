// Browser side of the claim files: fetch one from Drive through DRC, save it on this device, put a new one into Drive.
import { pieces, PIECE, type DriveFile } from './claim-files.ts';

/** Answers worth a second try: DRC or Drive was busy, or the line dropped. */
const again = (status: number) => status === 0 || status === 429 || status >= 500;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The whole file, fetched in pieces, three at a time. onProgress: 0…1. */
export async function fetchDriveFile(f: DriveFile, name: string, onProgress: (p: number) => void = () => {}, signal?: AbortSignal): Promise<File> {
	const get = async (from: number): Promise<{ bytes: ArrayBuffer; total: number }> => {
		for (let i = 1; ; i++) {
			let status = 0, message = '';
			try {
				const r = await fetch(`/api/file/${encodeURIComponent(f.id)}?s=${encodeURIComponent(f.sig)}&from=${from}`, { signal });
				if (r.ok) return { bytes: await r.arrayBuffer(), total: Number(r.headers.get('x-total')) || 0 };
				status = r.status;
				message = (await r.json().catch(() => null))?.message ?? '';
			} catch (e) {
				if (signal?.aborted) throw e;
			}
			if (i >= 4 || !again(status)) throw new Error(status ? message || `The file did not load (${status}). Try again.` : 'No connection. Try again.');
			await wait(600 * i);
		}
	};
	const first = await get(0);
	const total = first.total || first.bytes.byteLength;
	const list = pieces(total, PIECE);
	const got: ArrayBuffer[] = [first.bytes];
	let have = first.bytes.byteLength;
	onProgress(Math.min(1, have / total));
	let next = 1;
	await Promise.all(
		Array.from({ length: Math.min(3, Math.max(0, list.length - 1)) }, async () => {
			while (next < list.length) {
				const i = next++;
				got[i] = (await get(list[i][0])).bytes;
				have += got[i].byteLength;
				onProgress(Math.min(1, have / total));
			}
		})
	);
	if (have !== total) throw new Error('The file did not load completely. Try again.');
	return new File(got, name, { type: f.mime || 'application/octet-stream' });
}

/** Save a file on this phone or PC. */
export function saveFile(f: Blob, name: string) {
	const url = URL.createObjectURL(f);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Straight from this device to Drive, with an upload link from /api/rto/[id]/media-session. Answers with Drive's file. */
export function putToDrive(url: string, f: Blob, type: string, onpct: (p: number) => void, signal?: AbortSignal): Promise<{ id: string; size?: string; mimeType?: string }> {
	return new Promise((resolve, reject) => {
		const x = new XMLHttpRequest();
		const stop = () => x.abort();
		x.open('PUT', url);
		x.setRequestHeader('content-type', type);
		x.upload.onprogress = (e) => e.lengthComputable && onpct(Math.round((e.loaded / e.total) * 100));
		x.onloadend = () => signal?.removeEventListener('abort', stop);
		x.onload = () => {
			if (x.status >= 300) return reject(new Error(`Drive said ${x.status}, try again.`));
			try {
				resolve(JSON.parse(x.responseText));
			} catch {
				reject(new Error('Drive answer unreadable, try again.'));
			}
		};
		x.onerror = () => reject(new Error('Upload stopped (network), try again.'));
		x.onabort = () => reject(new DOMException('Stopped', 'AbortError'));
		signal?.addEventListener('abort', stop);
		x.send(f);
	});
}
