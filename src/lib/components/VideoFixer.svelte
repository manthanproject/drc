<script lang="ts">
	import { onDestroy } from 'svelte';
	import { SHIPROCKET_VIDEO_MAX, shiprocketVideoOk } from '#lib/claims.ts';
	import { fixVideoHeader, muteVideo, shrinkVideo, videoSeconds, mb, clock } from '#lib/video-fix.ts';

	// file: start with this video (claim page). onresult: hand the ready video back instead of a Download button.
	let { file = null, onresult, onclose }: { file?: File | null; onresult?: (f: File) => void; onclose?: () => void } = $props();

	type Phase = 'pick' | 'checking' | 'big' | 'working' | 'ready' | 'error';
	let phase = $state<Phase>('pick');
	let src = $state<File | null>(null); // header-fixed input
	let secs = $state(0);
	let out = $state<File | null>(null);
	let pct = $state(0);
	let note = $state('');
	let err = $state('');
	let dragging = $state(false);
	let input = $state<HTMLInputElement>();
	let abort: AbortController | null = null;
	let href = $state('');

	const base = (f: File) => f.name.replace(/\.\w+$/, '').replace(/_shiprocket$/, '');

	async function load(f: File) {
		reset();
		if (!f.type.startsWith('video/') && !/\.(mp4|m4v|mov|webm)$/i.test(f.name)) {
			phase = 'error';
			err = 'That is not a video file.';
			return;
		}
		phase = 'checking';
		const headed = await fixVideoHeader(f, `${base(f)}.mp4`);
		const fixed = await muteVideo(headed); // claim videos carry no sound
		src = fixed;
		secs = await videoSeconds(fixed);
		if (shiprocketVideoOk(fixed.type || 'video/mp4', fixed.size) && /mp4|quicktime/.test(fixed.type || f.type)) {
			const same = headed === f; // only the sound went: keep its own type (an iPhone .mov stays a .mov)
			const ready = fixed === f ? f : new File([fixed], same ? f.name.replace(/(\.\w+)$/, '_mute$1') : `${base(f)}_shiprocket.mp4`, { type: same ? f.type : 'video/mp4' });
			done(ready, fixed === f ? 'Already fine for Shiprocket.' : [same ? '' : 'Header repaired. Same video, now readable by Shiprocket.', fixed === headed ? '' : 'Sound removed.'].filter(Boolean).join(' '));
		} else phase = 'big';
	}

	function done(f: File, msg: string) {
		out = f;
		note = msg;
		if (href) URL.revokeObjectURL(href);
		href = URL.createObjectURL(f);
		phase = 'ready';
	}

	async function shrink() {
		if (!src) return;
		phase = 'working';
		pct = 0;
		err = '';
		abort = new AbortController();
		const name = `${base(src)}_shiprocket.mp4`;
		try {
			let f = await shrinkVideo(src, SHIPROCKET_VIDEO_MAX, name, (p) => (pct = Math.round(p * 100)), abort.signal);
			if (f.size > SHIPROCKET_VIDEO_MAX) {
				note = 'Still a little big, one more pass, smaller…';
				pct = 0;
				f = await shrinkVideo(src, SHIPROCKET_VIDEO_MAX, name, (p) => (pct = Math.round(p * 100)), abort.signal, 0.7);
			}
			if (f.size > SHIPROCKET_VIDEO_MAX) {
				phase = 'error';
				err = `Came out at ${mb(f.size)}, still over the limit. The video is too long: record a shorter one (about 1 minute).`;
				return;
			}
			done(f, `Shrunk from ${mb(src.size)} to ${mb(f.size)}.`);
		} catch (e) {
			if ((e as { name?: string })?.name === 'AbortError') {
				phase = 'big';
				return;
			}
			phase = 'error';
			err = e instanceof Error ? e.message : 'Could not shrink this video.';
		} finally {
			abort = null;
		}
	}

	function reset() {
		abort?.abort();
		if (href) URL.revokeObjectURL(href);
		href = '';
		src = out = null;
		secs = pct = 0;
		note = err = '';
		phase = 'pick';
	}

	function picked(e: Event) {
		const el = e.currentTarget as HTMLInputElement;
		const f = el.files?.[0];
		el.value = '';
		if (f) void load(f);
	}
	function dropped(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		const f = e.dataTransfer?.files?.[0];
		if (f) void load(f);
	}

	$effect(() => {
		if (file) void load(file);
	});
	onDestroy(() => {
		abort?.abort();
		if (href) URL.revokeObjectURL(href);
	});
</script>

<section class="fixer" class:drag={dragging} ondragover={(e) => { e.preventDefault(); dragging = true; }} ondragleave={() => (dragging = false)} ondrop={dropped} aria-label="Fix a video for Shiprocket">
	<div class="top">
		<div>
			<h2>Fix a video for Shiprocket</h2>
			<p class="small muted">Shiprocket's form says 25 MB but only takes videos up to about 10 MB. DRC repairs DRC recordings and shrinks big videos to under 9 MB, right here in the browser.</p>
		</div>
		{#if onclose}<button type="button" class="b2" onclick={() => { abort?.abort(); onclose?.(); }}>Close</button>{/if}
	</div>

	<input class="hide" type="file" accept="video/*" bind:this={input} onchange={picked} />

	{#if phase === 'pick'}
		<button type="button" class="drop" onclick={() => input?.click()}>
			<b>Choose a video</b>
			<span class="small muted">or drop it here · MP4, MOV or a DRC recording from Drive</span>
		</button>
	{:else}
		{#if src}
			<div class="file">
				<b>{src.name}</b>
				<span class="small muted">{mb(src.size)}{secs ? ` · ${clock(secs)}` : ''}</span>
			</div>
		{/if}

		{#if phase === 'checking'}
			<p class="small muted" role="status">Checking the video…</p>
		{:else if phase === 'big' && src}
			<p class="bad small"><b>Too big for Shiprocket</b> ({mb(src.size)}, limit about 10 MB).</p>
			<div class="row">
				<button type="button" class="go" onclick={shrink}>Make Shiprocket copy</button>
				<span class="small muted">Takes about {secs ? clock(secs) : 'as long as the video'}. Keep this screen open.</span>
			</div>
		{:else if phase === 'working'}
			<div class="bar" aria-label="Shrinking {pct}%"><span style="transform: scaleX({pct / 100})"></span></div>
			<div class="row">
				<span class="small" role="status">{note || 'Shrinking…'} {pct}% · keep this screen open</span>
				<button type="button" class="b2" onclick={() => abort?.abort()}>Stop</button>
			</div>
		{:else if phase === 'ready' && out}
			<p class="okt small"><b>Ready for Shiprocket ✓</b> {mb(out.size)}{secs ? ` · ${clock(secs)}` : ''}. {note}</p>
			<div class="row">
				{#if onresult}
					<button type="button" class="go" onclick={() => out && onresult?.(out)}>Use this video</button>
				{:else}
					<a class="go" {href} download={out.name}>Download</a>
				{/if}
				<button type="button" class="b2" onclick={reset}>Another video</button>
			</div>
		{:else if phase === 'error'}
			<p class="bad small" role="alert">{err}</p>
			<div class="row"><button type="button" class="b2" onclick={reset}>Try another video</button></div>
		{/if}
	{/if}
</section>

<style>
	.fixer { display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); }
	.fixer.drag { border-color: var(--acc); box-shadow: 0 0 0 3px color-mix(in srgb, var(--acc) 20%, transparent); }
	.top { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; }
	h2 { margin: 0 0 4px; font-size: 17px; }
	.drop { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 26px 16px; border: 1.5px dashed var(--line); border-radius: 14px; background: none; cursor: pointer; }
	.file { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
	.file b { word-break: break-all; }
	.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
	.go { display: inline-flex; align-items: center; height: 44px; padding: 0 18px; border-radius: 12px; border: 0; background: var(--acc); color: var(--acc-ink); font-weight: 700; text-decoration: none; cursor: pointer; }
	.b2 { height: 40px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); font-weight: 600; cursor: pointer; }
	.bar { height: 8px; border-radius: 99px; background: var(--line); overflow: hidden; }
	.bar span { display: block; height: 100%; background: var(--acc); transform-origin: left; transition: transform 0.3s linear; }
	.okt { color: var(--ok); }
	.bad { color: var(--bad); }
	.hide { display: none; }
</style>
