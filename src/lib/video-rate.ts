// How heavy this phone really records (pure, tested). Phones don't keep to the bitrate they are asked for: on 24 Dec 2026
// one gave 1.7–1.8 Mbps when asked for 1.1. So DRC measures it and asks for less the next time.

/** Real bitrate ÷ the bitrate asked for. null when the piece is too short to say. */
export function overshoot(askedBps: number, bytes: number, secs: number): number | null {
	if (!(askedBps > 0) || !(bytes > 0) || !(secs >= 4)) return null;
	return clamp((bytes * 8) / secs / askedBps);
}
const clamp = (x: number, top = 4) => Math.min(top, Math.max(1, x));
/** Never remember more than this: one restless video must not make the next recording blurry. */
const MOST = 2;

/** What to remember after a new measurement: half old, half new, so one odd video doesn't decide. */
export const learn = (known: number | null, now: number) => clamp(known ? (known + clamp(now, MOST)) / 2 : now, MOST);

/** The bitrate to ask for, so that the phone lands near the wanted one. */
export const askFor = (wantedBps: number, factor: number | null) => Math.max(250_000, Math.round(wantedBps / clamp(factor ?? 1)));

/** Size the whole video will have if it goes on like this. */
export const projected = (bytes: number, doneSecs: number, allSecs: number) => (doneSecs > 0 ? (bytes / doneSecs) * allSecs : 0);

/**
 * Picture size and frames per second of a small copy. An unboxing video shows the label close up: 720p is enough.
 * A packing video is filmed in 4K from above, so the label is small in it: at 720p the AWB barcode could not be read in
 * either of two real videos, at 1080p in one, at 1440p in both (29 Dec 2026). Fewer frames leave more bits for each.
 * far: the label is far from the camera. Not known (a file picked by hand): yes for a 4K video.
 */
export function copyShape(w: number, h: number, far = Math.max(w, h) > 1920): { w: number; h: number; fps: number } {
	const k = Math.min(1, (far ? 2560 : 1280) / Math.max(w, h));
	const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
	return { w: even(w), h: even(h), fps: far ? 10 : 30 };
}

const KEY = 'drc-video-rate';
export function knownFactor(): number | null {
	try {
		const n = Number(localStorage.getItem(KEY));
		return n >= 1 && n <= MOST ? n : null;
	} catch {
		return null;
	}
}
export function remember(now: number | null) {
	if (now === null) return;
	try {
		localStorage.setItem(KEY, learn(knownFactor(), now).toFixed(2));
	} catch {
		/* storage blocked: measured again next time */
	}
}
