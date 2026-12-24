// Browser-side video helpers for claim evidence: repair DRC recordings and shrink big videos for Shiprocket.
import { flattenMp4, isFragmentedMp4 } from './mp4-flatten.ts';
import { muteMp4 } from './mp4-mute.ts';
import { askFor, knownFactor, overshoot, projected, remember } from './video-rate.ts';

const MP4_TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];
/** The MP4 type this browser can record, or '' when it can't make MP4 at all. */
export const mp4RecorderType = () => (typeof MediaRecorder === 'undefined' ? '' : (MP4_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? ''));

const isMp4 = (f: File) => /mp4|quicktime/.test(f.type) || /\.(mp4|m4v|mov)$/i.test(f.name);

/** A recorder file (fragmented MP4) keeps its moov with mvex in the first few KB; camera-app files don't have mvex. */
async function looksFragmented(f: File) {
	const head = new Uint8Array(await f.slice(0, 256 * 1024).arrayBuffer());
	return isFragmentedMp4(head);
}

/** Rebuild a fragmented MP4 (DRC/Chrome recording, 0-second header) as a normal MP4. Same frames, same size,
 *  no re-encode. Any other file comes back as it is, and so does anything that fails. */
export async function fixVideoHeader(f: File, name = f.name): Promise<File> {
	if (!isMp4(f) || f.size > 600 * 1048576) return f;
	try {
		if (!(await looksFragmented(f))) return f;
		const plan = flattenMp4(new Uint8Array(await f.arrayBuffer()));
		if (!plan) return f;
		return new File([plan.head as BlobPart, ...plan.ranges.map(([s, e]) => f.slice(s, e))], name.replace(/\.\w+$/, '') + '.mp4', { type: 'video/mp4' });
	} catch {
		return f;
	}
}

/** The same video without its sound track (no re-encode). Fix the header first: a recorder file can't be muted before. */
export const muteVideo = (f: File): Promise<File> => (isMp4(f) ? muteMp4(f) : Promise.resolve(f));

/** How long a video is, in seconds (0 if the browser can't tell). */
export function videoSeconds(f: File): Promise<number> {
	return new Promise((res) => {
		const v = document.createElement('video');
		const url = URL.createObjectURL(f);
		const done = (n: number) => {
			URL.revokeObjectURL(url);
			res(Number.isFinite(n) && n > 0 ? n : 0);
		};
		v.preload = 'metadata';
		v.onloadedmetadata = () => done(v.duration);
		v.onerror = () => done(0);
		v.src = url;
	});
}

/** The pass was stopped early because it was coming out too big. factor: how much heavier than asked the phone records. */
class TooBig extends Error {
	factor: number;
	constructor(factor: number) {
		super('Coming out too big');
		this.factor = factor;
	}
}

/** The same video small enough for Shiprocket's form, made on this phone. Takes about as long as the video. If a pass
 *  comes out too big it starts again, asking for less by what was measured. The copy has no sound. */
export async function smallCopy(f: File, maxBytes: number, name: string, onProgress: (p: number) => void, signal?: AbortSignal): Promise<File> {
	// keep the screen on: a phone that goes to sleep stops the job
	const lock = await (navigator as any).wakeLock?.request?.('screen').catch(() => null);
	try {
		let factor = knownFactor() ?? 1;
		for (let pass = 1; ; pass++) {
			try {
				const out = await shrinkVideo(f, maxBytes, name, onProgress, signal, factor, pass < 3);
				if (out.size <= maxBytes) return out;
				if (pass >= 3) throw new Error(`Came out at ${mb(out.size)}, still too big. The video is too long.`);
				factor *= Math.max(1.1, (out.size / maxBytes) * 1.05);
			} catch (e) {
				if (!(e instanceof TooBig)) throw e;
				remember(e.factor);
				factor = Math.max(factor * 1.1, e.factor * 1.05);
			}
			onProgress(0);
		}
	} finally {
		void lock?.release?.().catch(() => {});
	}
}

/** One pass: plays the video once into a 720p recorder at a bitrate worked out from its length and the phone's factor.
 *  The screen has to stay open: a hidden tab pauses the job. */
async function shrinkVideo(f: File, maxBytes: number, name: string, onProgress: (p: number) => void, signal: AbortSignal | undefined, factor: number, mayStop: boolean): Promise<File> {
	const type = mp4RecorderType();
	const video = document.createElement('video');
	const url = URL.createObjectURL(f);
	let raf = 0;
	let rec: MediaRecorder | null = null;
	const onVis = () => {
		if (document.hidden) video.pause();
		else void video.play().catch(() => {});
	};
	try {
		if (!type) throw new Error("This browser can't make MP4 videos. Open DRC in Chrome.");
		video.playsInline = true;
		video.muted = true;
		video.preload = 'auto';
		video.src = url;
		await new Promise<void>((res, rej) => {
			video.onloadedmetadata = () => res();
			video.onerror = () => rej(new Error("This video can't be opened here."));
		});
		const dur = video.duration;
		if (!Number.isFinite(dur) || dur <= 0) throw new Error("Can't read this video's length.");
		const k = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
		const w = Math.max(2, Math.round((video.videoWidth * k) / 2) * 2);
		const h = Math.max(2, Math.round((video.videoHeight * k) / 2) * 2);
		const canvas = document.createElement('canvas');
		canvas.width = w;
		canvas.height = h;
		const g = canvas.getContext('2d')!;
		const stream = canvas.captureStream(30);
		const videoBps = askFor(Math.min(2_500_000, (maxBytes * 0.88 * 8) / dur), factor);
		let bytes = 0;
		let tooBig: (e: Error) => void = () => {};
		const recorder = (rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: videoBps }));
		const chunks: Blob[] = [];
		recorder.ondataavailable = (e) => {
			if (!e.data.size) return;
			chunks.push(e.data);
			bytes += e.data.size;
			const at = video.currentTime;
			// far over after a good part of the video: don't play the rest for nothing
			if (mayStop && at > Math.max(8, dur * 0.2) && at < dur * 0.8 && projected(bytes, at, dur) > maxBytes * 1.15) tooBig(new TooBig(overshoot(videoBps, bytes, at) ?? 1));
		};
		const stopped = new Promise<void>((res) => (recorder.onstop = () => res()));
		const draw = () => {
			g.drawImage(video, 0, 0, w, h);
			onProgress(Math.min(1, video.currentTime / dur));
			raf = requestAnimationFrame(draw);
		};
		g.drawImage(video, 0, 0, w, h);
		document.addEventListener('visibilitychange', onVis);
		video.onpause = () => recorder.state === 'recording' && !video.ended && recorder.pause();
		video.onplay = () => recorder.state === 'paused' && recorder.resume();
		recorder.start(1000);
		await video.play();
		draw();
		await new Promise<void>((res, rej) => {
			tooBig = rej;
			video.onended = () => res();
			video.onerror = () => rej(new Error('The video stopped playing part-way.'));
			if (signal?.aborted) rej(new DOMException('Stopped', 'AbortError'));
			signal?.addEventListener('abort', () => rej(new DOMException('Stopped', 'AbortError')));
		});
		cancelAnimationFrame(raf);
		recorder.stop();
		await stopped;
		remember(overshoot(videoBps, bytes, dur));
		onProgress(1);
		return fixVideoHeader(new File(chunks, name, { type: 'video/mp4' }), name);
	} finally {
		cancelAnimationFrame(raf);
		document.removeEventListener('visibilitychange', onVis);
		video.onpause = video.onplay = video.onended = video.onerror = null;
		if (rec && rec.state !== 'inactive') {
			rec.ondataavailable = null; // stopped part-way: let go of the encoder
			rec.stop();
		}
		video.pause();
		video.removeAttribute('src');
		video.load();
		URL.revokeObjectURL(url);
	}
}

export const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
export const clock = (s: number) => {
	const t = Math.round(s);
	return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
