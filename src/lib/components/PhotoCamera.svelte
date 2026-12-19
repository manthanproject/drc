<script lang="ts">
	import { onMount } from 'svelte';
	import TorchButton from './TorchButton.svelte';
	import { Torch, backCamera } from '#lib/torch.svelte.ts';

	// In-app photo: the browser never leaves DRC, so the phone can't kill the page to free memory
	// (that happens when the separate camera app opens). Back camera, up to 1920 px, JPEG ~0.85.
	// torchOn / ontorch: a chain of collage shots keeps the light on from one shot to the next
	let { label, onfile, onclose, torchOn = false, ontorch }: { label: string; onfile: (f: File) => void; onclose: () => void; torchOn?: boolean; ontorch?: (on: boolean) => void } = $props();

	let video = $state<HTMLVideoElement>();
	let phase = $state<'starting' | 'ready' | 'busy' | 'error'>('starting');
	let errText = $state('');
	let stream: MediaStream | null = null;
	const SIZE = { width: { ideal: 1920 }, height: { ideal: 1080 } };
	const torch = new Torch({
		stream: () => stream,
		swap: async (s) => {
			stream = s;
			if (video) {
				video.srcObject = s;
				await video.play().catch(() => {});
			}
		},
		live: () => stream !== null && phase === 'ready',
		lost: () => {
			stop();
			phase = 'error';
			errText = 'The camera stopped. Close and open it again, or use the camera app.';
		},
		size: SIZE,
		tip: 'Use more light, or the camera app.'
	});

	function stop() {
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		torch.reset();
	}

	async function start() {
		if (!navigator.mediaDevices?.getUserMedia) {
			phase = 'error';
			errText = 'This browser cannot use the camera here. Use the camera app or choose a file.';
			return;
		}
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: backCamera(SIZE),
				audio: false
			});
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
		torch.started(torchOn);
	}

	async function snap() {
		if (!video || phase !== 'ready' || torch.hunting) return;
		phase = 'busy';
		const w = video.videoWidth, h = video.videoHeight;
		const scale = Math.min(1, 1920 / Math.max(w, h));
		const c = document.createElement('canvas');
		c.width = Math.round(w * scale);
		c.height = Math.round(h * scale);
		c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
		const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.85));
		ontorch?.(torch.on); // before stop() turns the light off
		stop();
		if (blob) onfile(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
		else {
			phase = 'error';
			errText = 'Could not take the photo. Use the camera app instead.';
		}
	}

	function cancel() {
		stop();
		onclose();
	}

	onMount(() => {
		start();
		return stop;
	});
</script>

<div class="cam" role="dialog" aria-modal="true" aria-label="Take {label}">
	<!-- svelte-ignore a11y_media_has_caption -->
	<video bind:this={video} muted playsinline></video>
	<div class="top"><button class="x" onclick={cancel}>Cancel</button><span class="what">{label}</span></div>
	{#if phase === 'error'}
		<div class="errbox">{errText}<button class="x" onclick={cancel}>Close</button></div>
	{:else}
		{#if torch.note}<div class="note" role="status">{torch.note}</div>{/if}
		<div class="bottom">
			<div class="side">{#if torch.show && phase === 'ready'}<TorchButton {torch} />{/if}</div>
			<button class="shutter" onclick={snap} disabled={phase !== 'ready' || torch.hunting} aria-label="Take photo"><span></span></button>
			<div class="side"></div>
		</div>
	{/if}
</div>

<style>
	.cam { animation: drc-fade 0.2s ease-out; position: fixed; inset: 0; z-index: 50; background: #000; color: #fff; display: flex; flex-direction: column; }
	video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; }
	.top, .bottom, .errbox, .note { position: relative; z-index: 1; }
	.top { display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; }
	.what { font-weight: 700; padding: 6px 12px; border-radius: 999px; background: rgba(0, 0, 0, 0.55); }
	.x { height: 44px; padding: 0 16px; border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.4); background: rgba(0, 0, 0, 0.45); color: #fff; font-weight: 700; font-size: 15px; cursor: pointer; }
	.bottom { margin-top: auto; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 12px; padding: 8px 16px calc(28px + env(safe-area-inset-bottom, 0px)); }
	.side { display: flex; justify-content: flex-start; }
	.note { margin: auto 16px 12px; padding: 10px 12px; border-radius: 12px; background: rgba(0, 0, 0, 0.6); font-size: 14px; text-align: center; }
	.note + .bottom { margin-top: 0; }
	.shutter { width: 76px; height: 76px; border-radius: 50%; border: 4px solid #fff; background: transparent; display: grid; place-items: center; cursor: pointer; }
	.shutter span { width: 60px; height: 60px; border-radius: 50%; background: #fff; }
	.shutter:disabled { opacity: 0.4; }
	.errbox { margin: auto 16px; padding: 16px; border-radius: 14px; background: #2a2622; display: flex; flex-direction: column; gap: 12px; font-size: 15px; }
</style>
