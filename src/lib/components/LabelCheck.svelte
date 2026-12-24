<script lang="ts">
	import type { PhotoCheck } from '#lib/barcode.ts';

	// Right after the label photo: can the AWB be read? Shown over the collage screen until the person picks.
	let { url, check, next, onretake, onok }: { url: string; check: PhotoCheck | null; next: string; onretake: () => void; onok: () => void } = $props();
	const good = $derived(check?.state === 'match');
</script>

<div class="lc" role="dialog" aria-modal="true" aria-label="Label photo check">
	<img src={check?.zoom ?? url} alt={check?.zoom ? 'Close-up of the AWB' : 'Label photo'} />
	<div class="msg" aria-live="polite">
		{#if !check}
			<b>Checking the AWB…</b>
		{:else if check.state === 'match'}
			<b class="ok">AWB {check.code} is readable ✓</b>
		{:else if check.state === 'other'}
			<b class="bad">DRC read {check.code}, not this parcel's AWB</b>
			<span>Is it the right parcel? If yes, go closer to the AWB barcode.</span>
		{:else if check.state === 'none'}
			<b class="bad">The AWB can't be read</b>
			<span>Hold the phone upright and go closer, until the label fills the screen.</span>
		{:else}
			<b>DRC could not check this photo</b>
			<span>Look at it: can you read the AWB?</span>
		{/if}
		{#if check}
			<div class="row">
				{#if good}
					<button type="button" class="b" onclick={onretake}>Take again</button>
					<button type="button" class="b main" onclick={onok}>{next}</button>
				{:else}
					<button type="button" class="b" onclick={onok}>Use anyway</button>
					<button type="button" class="b main" onclick={onretake}>Take again</button>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.lc { position: fixed; inset: 0; z-index: 55; background: #000; display: flex; flex-direction: column; }
	img { flex: 1; min-height: 0; width: 100%; object-fit: contain; }
	.msg { margin: 0 12px calc(14px + env(safe-area-inset-bottom, 0px)); padding: 16px; border-radius: 18px; background: var(--surface); color: var(--ink); display: flex; flex-direction: column; gap: 4px; max-width: 560px; width: calc(100% - 24px); align-self: center; }
	b { font-size: 16.5px; overflow-wrap: anywhere; }
	.ok { color: var(--ok); }
	.bad { color: var(--bad); }
	.row { display: flex; gap: 8px; margin-top: 10px; }
	.b { flex: 1; min-height: 50px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); color: inherit; font: inherit; font-weight: 700; font-size: 15px; cursor: pointer; }
	.main { background: var(--acc); border-color: var(--acc); color: #fff; }
</style>
