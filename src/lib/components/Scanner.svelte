<script lang="ts">
	import { onMount } from 'svelte';
	let { oncode }: { oncode: (code: string) => void } = $props();

	let video = $state<HTMLVideoElement>();
	let input = $state<HTMLInputElement>();
	let text = $state('');
	let on = $state(false);
	let starting = $state(false);
	let err = $state('');
	let canTorch = $state(false);
	let torch = $state(false);
	let phone = $state(false); // touch phone: the Torch button shows even before the browser reports a flash
	let hunting = $state(false); // trying the other back cameras for the one with the flash
	let noFlash = $state(false); // no back camera on this phone lets a web page use the flash (kept for this page visit)
	let note = $state('');
	let recheck: ReturnType<typeof setTimeout> | undefined;
	let stream: MediaStream | null = null;
	let detector: { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } | null = null;
	let raf = 0;
	let last = 0;
	let busy = false;

	const FORMATS = ['code_128', 'code_39', 'code_93', 'codabar', 'itf', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code', 'data_matrix', 'pdf417'];

	/** Native reader where the phone has one (Android Chrome), else a WebAssembly reader (iPhone, Windows). */
	async function getDetector() {
		const Native = (globalThis as any).BarcodeDetector;
		if (Native?.getSupportedFormats) {
			try {
				const have: string[] = await Native.getSupportedFormats();
				if (have.includes('code_128')) return new Native({ formats: FORMATS.filter((f) => have.includes(f)) });
			} catch {
				/* fall through */
			}
		}
		const { BarcodeDetector } = await import('barcode-detector/ponyfill');
		return new BarcodeDetector({ formats: FORMATS as any });
	}

	const TORCH_CAM = 'drc.torchCam'; // the back camera that has the flash, when it is not the phone's default one
	const VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 } };
	const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
	const store = {
		get: () => { try { return localStorage.getItem(TORCH_CAM); } catch { return null; } },
		set: (id: string) => { try { localStorage.setItem(TORCH_CAM, id); } catch { /* private mode */ } }
	};
	/** Does this stream's camera say it has a flash? (Android Chrome and newer iPhones report it here.) */
	const hasTorch = (s: MediaStream | null) => !!((s?.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as { torch?: boolean }).torch;

	export function focusInput() {
		if (matchMedia('(pointer: fine)').matches) input?.focus(); // desktop / USB gun only; never pops the phone keyboard
	}

	async function start() {
		err = '';
		note = '';
		starting = true;
		try {
			detector ??= await getDetector();
			const saved = store.get();
			stream = await navigator.mediaDevices.getUserMedia({
				// the remembered flash camera if this phone has one saved, else the normal back camera
				video: { ...(saved ? { deviceId: { ideal: saved } } : {}), facingMode: { ideal: 'environment' }, ...VIDEO },
				audio: false
			});
			if (!video) throw new Error('no video');
			video.srcObject = stream;
			await video.play();
			on = true;
			phone = matchMedia('(pointer: coarse)').matches;
			canTorch = hasTorch(stream);
			// some Android phones report the flash a moment after the camera starts
			if (!canTorch) recheck = setTimeout(() => { if (on) canTorch = hasTorch(stream); }, 700);
			loop();
		} catch (e) {
			const name = (e as { name?: string })?.name;
			err = name === 'NotAllowedError' ? 'Camera blocked. Allow camera for this site in the browser settings.' : 'Camera not available here. Type the code or use a scanner gun.';
			stop();
		} finally {
			starting = false;
		}
	}

	async function loop() {
		if (!on) return;
		raf = requestAnimationFrame(loop);
		const t = performance.now();
		if (busy || t - last < 200 || !video || video.readyState < 2) return;
		last = t;
		busy = true;
		try {
			const codes = await detector!.detect(video);
			const v = codes?.[0]?.rawValue?.trim();
			if (v) {
				navigator.vibrate?.(60);
				stop();
				oncode(v);
			}
		} catch {
			/* frame not ready */
		} finally {
			busy = false;
		}
	}

	function stop() {
		on = false;
		cancelAnimationFrame(raf);
		clearTimeout(recheck);
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		torch = false;
		canTorch = false;
	}

	/** Switch the live preview to one camera. Phones open one camera at a time, so the old one stops first. */
	async function openCam(deviceId: string) {
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId }, ...VIDEO }, audio: false });
		if (!on || !video) {
			s.getTracks().forEach((t) => t.stop()); // Stop camera was tapped meanwhile
			throw new Error('stopped');
		}
		stream = s;
		video.srcObject = s;
		await video.play();
		canTorch = hasTorch(s);
		if (!canTorch) {
			await later(400);
			canTorch = hasTorch(s);
		}
		return canTorch;
	}

	/** The phone's default back camera has no flash: try its other back cameras, main lenses first, and keep the one
	 *  that has it (remembered on this phone). None has it → back to the first camera and a one-line note. */
	async function findFlashCamera() {
		hunting = true;
		const first = stream?.getVideoTracks()[0]?.getSettings?.().deviceId;
		try {
			const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId && d.deviceId !== first);
			let backs = cams.filter((d) => /back|rear|environment/i.test(d.label));
			if (!backs.length) backs = cams.filter((d) => !/front|user|face/i.test(d.label));
			const side = (d: MediaDeviceInfo) => Number(/ultra|wide|tele|macro|depth/i.test(d.label));
			backs.sort((a, b) => side(a) - side(b));
			for (const d of backs) {
				if (!on) return;
				if (await openCam(d.deviceId).catch(() => false)) {
					store.set(d.deviceId);
					return;
				}
			}
			if (!on) return;
			if (first && stream?.getVideoTracks()[0]?.getSettings?.().deviceId !== first) await openCam(first).catch(() => false);
			if (!stream) {
				stop();
				err = 'Camera stopped. Tap Scan with camera again.';
				return;
			}
			noFlash = true;
			note = "This phone's browser won't let web pages use the flash. Scan near a light or type the code.";
		} catch {
			note = "Couldn't reach the flash on this phone.";
		} finally {
			hunting = false;
		}
	}

	async function toggleTorch() {
		note = '';
		canTorch ||= hasTorch(stream);
		if (!canTorch) {
			await findFlashCamera();
			if (!canTorch || !on) return;
		}
		const track = stream?.getVideoTracks()[0];
		if (!track) return;
		const next = !torch;
		try {
			await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
			torch = next; // tracked here: iPhone Safari's getSettings() reports the torch one step late
		} catch {
			torch = false;
			note = "Couldn't switch the torch. Tap Stop camera, then start it again.";
		}
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const v = text.trim();
		if (!v) return;
		text = '';
		oncode(v);
	}

	// Browser only (onMount never runs during server rendering): focus for USB guns, stop the camera on leave
	onMount(() => {
		focusInput();
		return stop;
	});
</script>

<div class="scanner">
	<div class="cam" class:live={on}>
		<video bind:this={video} playsinline muted aria-label="Camera preview"></video>
		{#if on}
			<div class="frame"></div>
			{#if (canTorch || phone) && !noFlash}
				<button class="torch" class:lit={torch} aria-pressed={torch} onclick={toggleTorch} disabled={hunting}>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z" /><line x1="6" x2="18" y1="6" y2="6" /><line x1="12" x2="12" y1="12" y2="12" /></svg>
					{hunting ? 'Finding the flash…' : torch ? 'Torch on' : 'Torch'}
				</button>
			{/if}
			<div class="camtools">
				<button onclick={stop}>Stop camera</button>
			</div>
		{:else}
			<button class="startcam" onclick={start} disabled={starting}>{#if starting}Starting camera…{:else}<span class="mobile-only">Scan with camera</span><span class="desk-only">Use webcam instead</span>{/if}</button>
		{/if}
	</div>
	{#if err}<div class="err" role="alert">{err}</div>{/if}
	{#if note}<div class="note" role="status">{note}</div>{/if}
	<form class="search" onsubmit={submit}>
		<label for="scan-input" class="sr">AWB, order no., phone or name</label>
		<input id="scan-input" bind:this={input} bind:value={text} placeholder="Type or scan: AWB, order no., phone, name" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
		<button type="submit" disabled={!text.trim()}>Find</button>
	</form>
</div>

<style>
	.scanner { display: flex; flex-direction: column; gap: 10px; }
	.cam { position: relative; height: 150px; border-radius: 18px; background: #1d1a16; overflow: hidden; display: grid; place-items: center; }
	.cam.live { height: 240px; }
	video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
	.cam:not(.live) video { display: none; }
	.frame { position: absolute; left: 12%; right: 12%; top: 34%; bottom: 34%; border: 2px solid var(--acc); border-radius: 12px; box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.25); }
	.camtools { position: absolute; bottom: 10px; right: 10px; display: flex; gap: 8px; }
	.camtools button { height: 38px; padding: 0 12px; border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.5); background: rgba(0, 0, 0, 0.6); color: #fff; font-weight: 600; font-size: 13px; cursor: pointer; }
	.torch { position: absolute; top: 10px; left: 10px; display: inline-flex; align-items: center; gap: 7px; height: 44px; padding: 0 16px 0 12px; border-radius: 12px; border: 1.5px solid rgba(255, 255, 255, 0.8); background: rgba(0, 0, 0, 0.55); color: #fff; font-weight: 700; font-size: 14px; cursor: pointer; transition: background-color 0.15s ease-out, color 0.15s ease-out; }
	.torch svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
	.torch.lit { background: #facc15; border-color: #facc15; color: #1d1a16; }
	.torch.lit svg { fill: #fff3b0; }
	.torch:disabled { opacity: 0.75; cursor: progress; }
	.torch:active, .camtools button:active { transform: scale(0.97); }
	.note { color: var(--muted); font-size: 13px; font-weight: 600; }
	.startcam { height: 52px; padding: 0 20px; border-radius: 14px; border: 0; background: var(--acc); color: #fff; font-weight: 700; font-size: 15px; cursor: pointer; }
	.search { display: flex; gap: 8px; }
	.search input { flex: 1; min-width: 0; height: 50px; border-radius: 14px; border: 1px solid var(--line); background: var(--surface); padding: 0 14px; font-size: 16px; }
	.search input:focus { border-color: var(--acc); outline: none; }
	.search button { height: 50px; padding: 0 16px; border-radius: 14px; border: 1px solid var(--line); background: var(--surface); font-weight: 700; cursor: pointer; }
	.err { color: var(--bad); font-size: 13px; font-weight: 600; }
	.sr { position: absolute; left: -9999px; }
	/* PC: the type / scanner-gun box comes first; the webcam is a small optional button */
	@media (min-width: 1024px) {
		.search { order: -1; }
		.search input { height: 54px; border: 2px solid var(--acc); }
		.search button { height: 54px; }
		.cam:not(.live) { height: auto; background: none; border: 1px dashed var(--line); border-radius: 12px; }
		.cam:not(.live) .startcam { width: 100%; height: 44px; background: none; color: var(--muted); font-weight: 600; font-size: 14px; }
	}
</style>
