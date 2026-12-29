<script lang="ts" module>
	import { SvelteMap } from 'svelte/reactivity';
	import type { AwbFlag } from '#lib/claim-files.ts';

	/** Small copies made in this tab, by the Drive id of the full video: opening the claim again must not make them twice. */
	const made = new SvelteMap<string, { file: File; awb: AwbFlag; id: string }>(); // id: in the claim folder, '' until it is there
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { driveFileUrl } from '#lib/claims.ts';
	import { formPlan, downloadName, isVideo, type ClaimFile, type FileRow, type FileWhat, type PackingInfo } from '#lib/claim-files.ts';
	import { fetchDriveFile, putToDrive, saveFile } from '#lib/drive-files.ts';
	import { CantPlay, fixVideoHeader, mb, smallCopy } from '#lib/video-fix.ts';
	import { awbInVideo } from '#lib/video-awb.ts';
	import { COURIER_NAME } from '#lib/tickets.ts';

	// Step 4 of the claim card: the files for the courier's form, whether they fit, a small copy of a video that doesn't,
	// and all of them saved on this PC with one tap.
	let {
		rtoId, orderNo, courier, awb, info, folderUrl = null, optional = false, fallback = []
	}: {
		rtoId: string; orderNo: string | null; courier: string; awb: string | null;
		/** answer of /api/rto/[id]/packing?files=1; null while it is on its way */
		info: PackingInfo | null;
		folderUrl?: string | null;
		/** this dispute type needs no files ("not received") */
		optional?: boolean;
		/** shown with an Open button when Drive's list could not be read */
		fallback?: { label: string; url: string }[];
	} = $props();

	type Step = 'get' | 'make' | 'check' | 'save';
	const STEP: Record<Step, string> = { get: 'Getting it from Drive', make: 'Making it small', check: 'Checking the AWB', save: 'Saving it in the claim folder' };
	let job = $state<{ what: FileWhat; step: Step; pct: number } | null>(null);
	let saving = $state<{ what: FileWhat | 'all'; text: string } | null>(null);
	let err = $state('');
	let abort: AbortController | null = null;

	const name = $derived(COURIER_NAME[courier] ?? 'the courier');
	const files = $derived(
		(info?.files ?? []).map((f): ClaimFile => {
			const m = made.get(f.id);
			return m ? { ...f, small: { id: m.id, sig: '', size: m.file.size, mime: 'video/mp4', awb: m.awb } } : f;
		})
	);
	const plan = $derived(formPlan(files, courier));
	const busy = $derived(!!job || !!saving);
	const full = (w: FileWhat) => files.find((f) => f.what === w)!;
	const openUrl = (r: FileRow) => driveFileUrl((r.isSmall && r.use.id) || full(r.what).id);

	const tooBig = (r: FileRow) => r.big && r.size !== null;
	/** What the row says about the file. */
	function say(r: FileRow): string {
		return [
			r.size === null ? 'size not known' : mb(r.size),
			tooBig(r) ? `too big for ${name}` : r.isSmall ? 'small copy' : '',
			r.awb === 'yes' ? 'AWB readable ✓' : r.awb === 'no' ? "the AWB can't be read in it" : ''
		].filter(Boolean).join(' · ');
	}

	async function makeSmall(r: FileRow) {
		if (busy) return;
		const src = full(r.what);
		const stop = (abort = new AbortController());
		const at = (step: Step, p = 0) => {
			if (abort === stop) job = { what: r.what, step, pct: Math.round(p * 100) };
		};
		err = '';
		at('get');
		let ready = false;
		try {
			const file = await fixVideoHeader(await fetchDriveFile({ id: src.id, sig: src.sig, size: src.size, mime: 'video/mp4' }, `${r.what}.mp4`, (p) => at('get', p), stop.signal));
			at('make');
			const copy = await smallCopy(file, r.max, `${r.what}_small.mp4`, (p) => at('make', p), stop.signal, r.what === 'packing');
			at('check');
			const flag = await awbInVideo(copy, [awb], r.what === 'packing' ? 'end' : 'start', stop.signal);
			made.set(src.id, { file: copy, awb: flag, id: '' });
			ready = true;
			at('save');
			const id = await keep(src, copy, flag, (pct) => at('save', pct / 100), stop.signal);
			made.set(src.id, { file: copy, awb: flag, id });
		} catch (e) {
			if (stop.signal.aborted) return;
			err = e instanceof CantPlay
				? `This device can't play the ${r.label.toLowerCase()}. Open this claim on your phone and tap Make it small there. The copy then shows up here.`
				: ready
					? `The copy is ready, but it is not in the claim folder yet: ${text(e)}`
					: text(e);
		} finally {
			if (abort === stop) job = abort = null;
		}
	}
	const text = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.');

	/** The copy goes into the claim folder too, so it is made once and every phone and PC has it. */
	async function keep(src: ClaimFile, copy: File, flag: AwbFlag, onpct: (p: number) => void, signal: AbortSignal): Promise<string> {
		const r = await fetch(`/api/rto/${rtoId}/media-session`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ kind: 'small_copy', what: src.what, of: src.id, sig: src.sig, awb: flag, mimeType: 'video/mp4', size: copy.size, name: copy.name }),
			signal
		});
		const b = await r.json().catch(() => ({}));
		if (!r.ok) throw new Error(b?.message ?? `Server said ${r.status}, try again.`);
		return (await putToDrive(b.uploadUrl, copy, 'video/mp4', onpct, signal)).id;
	}

	const saveName = (r: FileRow) => downloadName(orderNo, r.what, r.use.mime);
	const load = (r: FileRow, onp: (p: number) => void) => {
		const m = made.get(full(r.what).id);
		return m && r.isSmall ? Promise.resolve(m.file) : fetchDriveFile(r.use, saveName(r), onp);
	};
	async function download(rows: FileRow[], what: FileWhat | 'all') {
		if (busy) return;
		err = '';
		try {
			for (const [i, r] of rows.entries()) {
				const head = rows.length > 1 ? `${i + 1} of ${rows.length}: ` : '';
				saving = { what, text: `${head}0%` };
				saveFile(await load(r, (p) => (saving = { what, text: `${head}${Math.round(p * 100)}%` })), saveName(r));
			}
		} catch (e) {
			err = text(e);
		} finally {
			saving = null;
		}
	}

	beforeNavigate((nav) => {
		if (!job) return;
		if (nav.willUnload || !confirm('The small copy is not ready yet. Leave anyway?')) nav.cancel();
	});
	onDestroy(() => abort?.abort());
</script>

{#snippet folder()}{#if folderUrl}<a class="b" href={folderUrl} target="_blank" rel="noopener noreferrer">Open claim folder ↗</a>{/if}{/snippet}

<div class="cf">
	{#if info && !info.files}
		{#each fallback as f (f.label)}
			<div class="file"><div class="t"><b>{f.label}</b></div><a class="b" href={f.url} target="_blank" rel="noopener noreferrer">Open</a></div>
		{:else}<span class="small muted">No files recorded in DRC for this claim.</span>{/each}
		<div class="acts">{@render folder()}</div>
	{:else if !info}
		<span class="small muted" role="status">Looking up the files…</span>
		<div class="acts">{@render folder()}</div>
	{:else}
		{#if plan.rows.length && !optional}
			<div class="sum">
				<span>{plan.text}</span>
				{#if plan.known}<span class={plan.fits ? 'okt' : 'bad'} aria-live="polite">{plan.fits ? 'Fits ✓' : `Too big for ${name}`}</span>{/if}
			</div>
			{#if plan.used !== null}<div class="meter" class:over={!plan.fits} aria-hidden="true"><span style="transform: scaleX({plan.used})"></span></div>{/if}
		{/if}
		<div class="files">
			{#each plan.rows as r (r.what)}
				{@const on = job?.what === r.what}
				<div class="file">
					<div class="t">
						<b>{r.label}</b>
						{#if on && job}
							<span class="small" role="status">{STEP[job.step]}… {job.step === 'check' ? '' : `${job.pct}%`}</span>
							<span class="bar" class:wait={job.step === 'check'}><span style="transform: scaleX({job.step === 'check' ? 1 : job.pct / 100})"></span></span>
							{#if job.step === 'make'}<span class="small muted">Takes about as long as the video. Keep this page open.</span>{/if}
						{:else}<span class="small" class:bad={tooBig(r) && !optional} class:muted={!tooBig(r) || optional}>{say(r)}</span>{/if}
					</div>
					<div class="acts">
						{#if on}<button class="b" onclick={() => abort?.abort()}>Stop</button>
						{:else}
							{#if r.big && isVideo(r.what)}<button class="b" class:main={!optional} disabled={busy} onclick={() => makeSmall(r)}>Make it small</button>
							{:else}<button class="b" disabled={busy} onclick={() => download([r], r.what)}>{saving?.what === r.what ? saving.text : 'Download'}</button>{/if}
							<a class="b" href={openUrl(r)} target="_blank" rel="noopener noreferrer" aria-label="Open {r.label.toLowerCase()} in Drive">Open</a>
						{/if}
					</div>
				</div>
			{:else}<span class="small muted">No files for this claim yet.</span>{/each}
		</div>
		<div class="acts foot">
			{#if plan.rows.length > 1}
				<button class="b main" disabled={busy || !plan.fits} onclick={() => download(plan.rows, 'all')}>{saving?.what === 'all' ? `Saving ${saving.text}` : `Download all ${plan.rows.length} files`}</button>
			{/if}
			{@render folder()}
		</div>
	{/if}
	{#if err}<p class="err" role="alert">{err}</p>{/if}
</div>

<style>
	.cf { display: flex; flex-direction: column; gap: 8px; }
	.sum { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-weight: 700; font-size: 13.5px; }
	.meter, .bar { display: block; height: 8px; border-radius: 99px; background: var(--line); overflow: hidden; }
	.meter span, .bar span { display: block; height: 100%; background: var(--acc); transform-origin: left; transition: transform 0.4s var(--ease-out), background-color 0.2s; }
	.meter.over span { background: var(--bad); }
	.bar { height: 6px; margin: 4px 0 2px; }
	.bar span { transition: transform 0.2s linear; }
	.bar.wait span { opacity: 0.45; }
	.files { display: flex; flex-direction: column; }
	.file { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 0; border-top: 1px solid var(--line); }
	.file:first-child { border-top: 0; }
	.t { flex: 1 1 200px; min-width: 0; display: flex; flex-direction: column; }
	.t b { font-size: 14px; }
	.acts { display: flex; flex-wrap: wrap; gap: 8px; }
	.foot { padding-top: 10px; border-top: 1px solid var(--line); }
	.b { min-height: 42px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); color: inherit; font-weight: 700; font-size: 13.5px; font-variant-numeric: tabular-nums; cursor: pointer; display: inline-flex; align-items: center; }
	.b:disabled { opacity: 0.55; cursor: default; }
	.main { background: var(--acc); border-color: var(--acc); color: #fff; }
	.okt { color: var(--ok); }
	.bad { color: var(--bad); font-weight: 600; }
	.err { color: var(--bad); font-weight: 600; font-size: 13px; margin: 0; }
</style>
