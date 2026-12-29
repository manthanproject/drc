// "Can the AWB still be read in this small copy?" Browser only: plays the copy and lets the barcode reader look at it.
import { readsAwb } from './barcode.ts';
import type { AwbFlag } from './claim-files.ts';

/** Where the label is shown: at the end of a packing video, at the start of an unboxing video. [from, to, speed] in seconds. */
export function lookPlan(secs: number, labelAt: 'end' | 'start'): [number, number, number][] {
	const plan: [number, number, number][] =
		labelAt === 'end' ? [[secs - 10, secs, 1], [secs - 25, secs - 10, 2], [0, secs - 25, 4]] : [[0, 10, 1], [10, 25, 2], [25, secs, 4]];
	return plan.map(([a, b, v]): [number, number, number] => [Math.max(0, a), Math.min(secs, b), v]).filter(([a, b]) => b - a > 0.05);
}

/** 'yes' as soon as this parcel's AWB is read; 'no' after looking everywhere; null when the reader or the video didn't work. */
export async function awbInVideo(f: Blob, awbs: (string | null | undefined)[], labelAt: 'end' | 'start', signal?: AbortSignal, mostMs = 40_000): Promise<AwbFlag> {
	const video = document.createElement('video');
	const url = URL.createObjectURL(f);
	const until = performance.now() + mostMs;
	const once = (type: string) => new Promise<void>((res, rej) => {
		video.addEventListener(type, () => res(), { once: true });
		video.addEventListener('error', () => rej(new Error('video')), { once: true });
		setTimeout(() => rej(new Error('slow')), 10_000);
	});
	let looks = 0;
	try {
		video.muted = true;
		video.playsInline = true;
		video.preload = 'auto';
		const ready = once('loadeddata');
		video.src = url;
		await ready;
		const canvas = document.createElement('canvas');
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		const g = canvas.getContext('2d', { willReadFrequently: true })!;
		for (const [from, to, speed] of lookPlan(video.duration, labelAt)) {
			const there = once('seeked');
			video.currentTime = from;
			await there;
			video.playbackRate = speed;
			await video.play();
			let last = -1;
			while (!video.ended && video.currentTime < to) {
				if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
				if (performance.now() > until || document.hidden) return looks > 40 ? 'no' : null;
				if (video.currentTime === last) {
					await new Promise((r) => setTimeout(r, 15));
					continue;
				}
				last = video.currentTime;
				g.drawImage(video, 0, 0, canvas.width, canvas.height);
				const seen = await readsAwb(canvas, awbs);
				if (seen === null) return null; // the reader did not load
				looks++;
				if (seen) return 'yes';
			}
			video.pause();
		}
		return 'no';
	} catch (e) {
		if (signal?.aborted) throw e;
		return null;
	} finally {
		video.pause();
		video.removeAttribute('src');
		video.load();
		URL.revokeObjectURL(url);
	}
}
