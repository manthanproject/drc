import { APP_PASSWORD } from '$app/env/private';
import { same } from './auth.ts';

/**
 * DRC's proof that a Drive id came from DRC itself: /api/file only hands out files that carry it, so a login alone
 * can't be used to read anything else in the Drive account. HMAC-SHA256(APP_PASSWORD, "drc-file-v1:<id>"), base64url.
 */
export async function fileSig(id: string): Promise<string> {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', enc.encode(APP_PASSWORD || 'unset'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`drc-file-v1:${id}`)));
	return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const okFileSig = async (id: string, sig: string | null | undefined): Promise<boolean> => !!APP_PASSWORD && !!sig && same(sig, await fileSig(id));
