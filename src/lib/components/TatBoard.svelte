<script lang="ts">
	import { onMount } from 'svelte';
	import { inr } from '#lib/dashboard.ts';
	import { rtoHref } from '#lib/scan.ts';
	import { leftText, leftTone, whenShort, type Tat } from '#lib/tat.ts';

	let { tat, now: serverNow, windowH }: { tat: Tat; now: number; windowH: number } = $props();

	// the countdown keeps moving while the page is open
	let now = $state(0);
	const t0 = $derived(now || serverNow);
	onMount(() => {
		now = Date.now();
		const id = setInterval(() => (now = Date.now()), 60_000);
		return () => clearInterval(id);
	});

	const rows = $derived(tat.rows.filter((r) => r.deadline > t0));
	const value = $derived(rows.reduce((s, r) => s + r.amount, 0));
	const urgent = $derived(rows.some((r) => leftTone(r.deadline, t0) === 'bad'));
</script>

{#if rows.length || tat.missed.n}
	<section class="card tat" aria-labelledby="tat-h">
		<div class="th">
			<div class="tt">
				<h2 id="tat-h">Raise within {windowH} h</h2>
				<span class="small muted">Velocity takes disputes only within {windowH} hours of the courier's "delivered" scan.</span>
			</div>
			{#if rows.length}<span class="pill {urgent ? 'p-bad' : 'p-warn'}">{rows.length} · {inr(value)}</span>{/if}
		</div>

		{#each rows as r (r.key)}
			{@const tone = leftTone(r.deadline, t0)}
			<div class="tr">
				<div class="who">
					<b>{r.label}</b>
					<span class="small muted">{r.what} · {r.carrier} · delivered {whenShort(r.at)}</span>
				</div>
				<span class="pill p-{tone} left">{leftText(r.deadline, t0)}</span>
				{#if r.phase === 'check'}
					<a class="act ghost" href={rtoHref(r.rtoId, '/')}>Check warehouse</a>
				{:else}
					<a class="act" href="/claims?sel={r.rtoId}">Raise dispute</a>
				{/if}
			</div>
		{/each}

		{#if tat.missed.n}
			<div class="missed">
				<span class="small">
					<b>{tat.missed.n}</b> missed the {windowH} h window ({inr(tat.missed.value)}).
					{tat.missed.n === 1 ? 'Raise it on a courier ticket.' : 'Raise them together on one courier ticket.'}
				</span>
				<span class="mbtns">
					{#each tat.missed.byCourier as g (g.courier)}
						<a class="act" href="/tickets?courier={g.courier}&new={g.awbs.join(',')}">
							{tat.missed.byCourier.length > 1 ? `${g.courier === 'velocity' ? 'Velocity' : 'Shiprocket'} ticket (${g.n})` : 'Raise as ticket'}
						</a>
					{/each}
				</span>
			</div>
		{/if}
	</section>
{/if}

<style>
	.tat { display: flex; flex-direction: column; gap: 4px; padding: 16px 18px; }
	.th { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
	.tt { display: flex; flex-direction: column; gap: 2px; }
	.th h2 { margin: 0; font-size: 17px; letter-spacing: -0.01em; }
	.tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'who left' 'act act'; gap: 6px 10px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); }
	.who { grid-area: who; display: flex; flex-direction: column; min-width: 0; }
	.left { grid-area: left; font-variant-numeric: tabular-nums; }
	.act { grid-area: act; display: inline-flex; align-items: center; justify-content: center; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--acc); background: var(--acc); color: var(--acc-ink); font-weight: 700; font-size: 13px; white-space: nowrap; }
	.act.ghost { background: var(--surface); color: var(--acc); }
	.missed { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin-top: 6px; padding: 10px 12px; border-radius: 14px; background: var(--warn-soft); color: var(--warn); }
	.mbtns { display: flex; flex-wrap: wrap; gap: 8px; }
	.missed .act { background: var(--surface); color: var(--warn); border-color: var(--warn); }
	@media (min-width: 640px) {
		.tr { grid-template-columns: minmax(0, 1fr) auto 160px; grid-template-areas: 'who left act'; }
	}
</style>
