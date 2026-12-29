<script lang="ts">
	import { onMount } from 'svelte';
	import TorchButton from './TorchButton.svelte';
	import { Torch, backCamera } from '#lib/torch.svelte.ts';
	import { askFor, knownFactor, overshoot, remember } from '#lib/video-rate.ts';

	// In-app unboxing recorder: back camera at 720p, ~2 Mbps (≈12 MB for 40 s instead of ~42 MB from the camera app).
	// No sound: the microphone is never opened, so the phone doesn't ask for it either (24 Dec 2026).
	// limitBytes: what the courier's form takes (since 29 Dec for Velocity too): live size, lower bitrate, and less asked for on phones that
	// record heavier than they are told (video-rate.ts). Still too big: the claim page makes a small copy by itself.
	let { onfile, onclose, limitBytes = null, bitrate = 2_000_000 }: { onfile: (f: File) => void; onclose: () => void; limitBytes?: number | null; bitrate?: number } = $props();

	const MAX_SECS = 300;
	let video = $state<HTMLVideoElement>();
	let phase = $state<'starting' | 'ready' | 'recording' | 'error'>('starting');
	let errText = $state('');
	let secs = $state(0);
	let bytes = $state(0);
	// the recorder hands over data every few seconds: until then, estimate from the bitrate
	const size = $derived(Math.max(bytes, (secs * bitrate) / 8));
	const near = $derived(!!limitBytes && size >= limitBytes * 0.8);
	const over = $derived(!!limitBytes && size >= limitBytes);
	let stream: MediaStream | null = null;
	let rec: MediaRecorder | null = null;
	let chunks: Blob[] = [];
	let timer: ReturnType<typeof setInterval> | undefined;
	const SIZE = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
	const torch = new Torch({
		stream: () => stream,
		swap: async (s) => {
			stream = s;
			if (video) {
				video.srcObject = s;
				await video.play().catch(() => {});
			}
		},
		live: () => stream !== null && phase === 'ready', // never switches camera while recording
		lost: () => {
			stop();
			phase = 'error';
			errText = 'The camera stopped. Close and open it again, or use the camera app.';
		},
		size: SIZE,
		tip: 'Use more light, or the camera app.'
	});

	const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
	const pickType = () => (typeof MediaRecorder === 'undefined' ? '' : TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '');

	async function start() {
		phase = 'starting';
		if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
			phase = 'error';
			errText = 'This browser cannot record here. Use the camera app instead.';
			return;
		}
		const video720 = backCamera(SIZE);
		try {
			stream = await navigator.mediaDevices.getUserMedia({ video: video720, audio: false });
		} catch (e) {
			phase = 'error';
			errText = e instanceof Error && e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in the browser, or use the camera app.' : 'No camera found. Use the camera app or choose a file.';
			return;
		}
		if (video) {
			video.srcObject = stream;
			await video.play().catch(() => {});
		}
		phase = 'ready';
		torch.started();
	}

	function record() {
		if (!stream || torch.hunting) return;
		const mimeType = pickType();
		chunks = [];
		bytes = 0;
		const asked = limitBytes ? askFor(bitrate, knownFactor()) : bitrate;
		const began = performance.now();
		rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: asked });
		rec.ondataavailable = (e) => {
			if (!e.data.size) return;
			chunks.push(e.data);
			bytes += e.data.size;
		};
		rec.onstop = () => {
			remember(overshoot(asked, bytes, (performance.now() - began) / 1000));
			const type = rec?.mimeType || mimeType || 'video/webm';
			const ext = type.includes('mp4') ? 'mp4' : 'webm';
			const file = new File(chunks, `unboxing.${ext}`, { type: type.split(';')[0] });
			stop();
			if (file.size > 0) onfile(file);
			else {
				phase = 'error';
				errText = 'Nothing was recorded. Try again or use the camera app.';
			}
		};
		rec.start(1000);
		secs = 0;
		phase = 'recording';
		timer = setInterval(() => {
			secs += 1;
			if (secs >= MAX_SECS) finish();
		}, 1000);
	}

	function finish() {
		clearInterval(timer);
		if (rec && rec.state !== 'inactive') rec.stop();
	}

	function stop() {
		clearInterval(timer);
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		torch.reset();
	}

	function cancel() {
		if (rec && rec.state !== 'inactive') {
			rec.onstop = null;
			rec.stop();
		}
		stop();
		onclose();
	}

	onMount(() => {
		start();
		return () => {
			if (rec && rec.state !== 'inactive') {
				rec.onstop = null;
				rec.stop();
			}
			stop();
		};
	});

	const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
</script>

<div class="rec" role="dialog" aria-modal="true" aria-label="Record unboxing video">
	<!-- svelte-ignore a11y_media_has_caption -->
	<video bind:this={video} muted playsinline></video>
	<div class="top">
		<button class="x" onclick={cancel}>Cancel</button>
		{#if phase === 'recording'}<span class="live" class:near class:over><span class="dot"></span>{mmss(secs)}{limitBytes ? ` · ${(size / 1048576).toFixed(1)} MB` : ''}</span>{:else}<span class="hint">720p{limitBytes ? ' · keep it under about 1 min' : ''}</span>{/if}
	</div>
	{#if phase === 'error'}
		<div class="errbox">{errText}<button class="x" onclick={cancel}>Close</button></div>
	{:else}
		<div class="tip" class:near class:over role={torch.note || near ? 'status' : undefined}>
			{#if torch.note}{torch.note}
			{:else if over}Big for the courier's form. Don't cut it short: DRC makes a small copy after.
			{:else if near}Nearly at the size limit. Finish when you have shown everything.
			{:else}{phase === 'recording' ? 'Show every side, the label, then open it and show each item.' : 'Start with the sealed box: all sides and the label.'}{/if}
		</div>
		<div class="bottom">
			<!-- while recording only on/off: switching to another camera would break the video -->
			<div class="side">{#if phase === 'ready' ? torch.show : phase === 'recording' && torch.can}<TorchButton {torch} hunt={phase === 'ready'} />{/if}</div>
			{#if phase === 'recording'}
				<button class="shutter on" onclick={finish} aria-label="Stop recording"><span class="sq"></span></button>
			{:else}
				<button class="shutter" onclick={record} disabled={phase !== 'ready' || torch.hunting} aria-label="Start recording"><span class="ci"></span></button>
			{/if}
			<div class="side"></div>
		</div>
	{/if}
</div>

<style>
	.rec { animation: drc-fade 0.2s ease-out; position: fixed; inset: 0; z-index: 50; background: #000; color: #fff; display: flex; flex-direction: column; }
	video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; }
	.top, .bottom, .tip, .errbox { position: relative; z-index: 1; }
	.top { display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; }
	.x { height: 44px; padding: 0 16px; border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.4); background: rgba(0, 0, 0, 0.45); color: #fff; font-weight: 700; font-size: 15px; cursor: pointer; }
	.hint { font-size: 13px; opacity: 0.8; }
	.live { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px; background: rgba(0, 0, 0, 0.55); font-weight: 700; font-variant-numeric: tabular-nums; }
	.live.near, .tip.near { background: #8a5a06; }
	.live.over, .tip.over { background: #b33522; }
	.dot { width: 10px; height: 10px; border-radius: 50%; background: #ff3b30; }
	.tip { margin: auto 16px 12px; padding: 10px 12px; border-radius: 12px; background: rgba(0, 0, 0, 0.55); font-size: 14px; text-align: center; }
	.bottom { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 12px; padding: 8px 16px calc(28px + env(safe-area-inset-bottom, 0px)); }
	.side { display: flex; justify-content: flex-start; }
	.shutter { width: 76px; height: 76px; border-radius: 50%; border: 4px solid #fff; background: transparent; display: grid; place-items: center; cursor: pointer; }
	.shutter:disabled { opacity: 0.4; }
	.ci { width: 58px; height: 58px; border-radius: 50%; background: #ff3b30; }
	.sq { width: 30px; height: 30px; border-radius: 6px; background: #ff3b30; }
	.errbox { margin: auto 16px; padding: 16px; border-radius: 14px; background: #2a2622; display: flex; flex-direction: column; gap: 12px; font-size: 15px; }
</style>
