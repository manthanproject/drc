// Browser-side video helpers for claim evidence: repair DRC recordings and shrink big videos for Shiprocket.
import { flattenMp4, isFragmentedMp4 } from './mp4-flatten.ts';

const MP4_TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'];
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

/** Re-record a video smaller, in this browser, so it fits under maxBytes: plays it once (as long as the video is)
 *  into a 720p recorder at a bitrate worked out from its length. Must be called straight from a tap (sound needs it).
 *  scale < 1 asks for a smaller result (second try). The screen has to stay open: a hidden tab pauses the job. */
export async function shrinkVideo(f: File, maxBytes: number, name: string, onProgress: (p: number) => void, signal?: AbortSignal, scale = 1): Promise<File> {
	const ac = new AudioContext(); // created inside the tap, before any await
	const type = mp4RecorderType();
	const video = document.createElement('video');
	const url = URL.createObjectURL(f);
	let raf = 0;
	const onVis = () => {
		if (document.hidden) video.pause();
		else void video.play().catch(() => {});
	};
	try {
		if (!type) throw new Error("This browser can't make MP4 videos. Open DRC in Chrome.");
		video.playsInline = true;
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
		// sound goes into the recorder only, never to the speakers
		const dest = ac.createMediaStreamDestination();
		ac.createMediaElementSource(video).connect(dest);
		await ac.resume();
		const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
		const audioBps = 64_000;
		const videoBps = Math.max(250_000, Math.min(2_500_000, Math.floor(((maxBytes * 0.88 * 8) / dur) * scale) - audioBps));
		const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: videoBps, audioBitsPerSecond: audioBps });
		const chunks: Blob[] = [];
		rec.ondataavailable = (e) => {
			if (e.data.size) chunks.push(e.data);
		};
		const stopped = new Promise<void>((res) => (rec.onstop = () => res()));
		const draw = () => {
			g.drawImage(video, 0, 0, w, h);
			onProgress(Math.min(1, video.currentTime / dur));
			raf = requestAnimationFrame(draw);
		};
		g.drawImage(video, 0, 0, w, h);
		document.addEventListener('visibilitychange', onVis);
		video.onpause = () => rec.state === 'recording' && !video.ended && rec.pause();
		video.onplay = () => rec.state === 'paused' && rec.resume();
		rec.start(1000);
		await video.play();
		draw();
		await new Promise<void>((res, rej) => {
			video.onended = () => res();
			video.onerror = () => rej(new Error('The video stopped playing part-way.'));
			signal?.addEventListener('abort', () => rej(new DOMException('Stopped', 'AbortError')));
		});
		cancelAnimationFrame(raf);
		rec.stop();
		await stopped;
		onProgress(1);
		return fixVideoHeader(new File(chunks, name, { type: 'video/mp4' }), name);
	} finally {
		cancelAnimationFrame(raf);
		document.removeEventListener('visibilitychange', onVis);
		video.onpause = video.onplay = video.onended = video.onerror = null;
		video.pause();
		video.removeAttribute('src');
		video.load();
		URL.revokeObjectURL(url);
		void ac.close().catch(() => {});
	}
}

export const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
export const clock = (s: number) => {
	const t = Math.round(s);
	return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
