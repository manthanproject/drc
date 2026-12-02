<script lang="ts">
	// Money Velocity paid for parcels that came back to us (set aside by the credit-note upload). Kept by JD's call
	// (2 Dec 2026), shown apart so it never mixes with recovered claim money. Closed by default: one line, tap to open.
	import { inr, dateShort } from '#lib/dashboard.ts';
	import { rtoHref } from '#lib/scan.ts';
	import type { ExtraPaid } from '#lib/money.ts';

	let { items, amount, rtos }: { items: ExtraPaid[]; amount: number; rtos: { id: string; order_no: string | null }[] } = $props();

	const bare = (o: string) => o.replace(/^#/, '').replace(/^dropy[-\s]*/i, '').replace(/-all$/i, '');
	const idByOrder = $derived(new Map(rtos.filter((r) => r.order_no).map((r) => [bare(String(r.order_no)), r.id])));
	const label = (o: string) => (o ? `#${bare(o)}` : 'No order on this line');
</script>

<details class="card xp">
	<summary>
		<span class="ttl">
			<span class="small muted">Extra from couriers</span>
			<span class="line"><b class="amt-big">{inr(amount)}</b> <span class="cnt">{items.length} parcel{items.length === 1 ? '' : 's'} we got back</span></span>
		</span>
		<span class="tog" aria-hidden="true"><span class="open-t">Show</span><span class="close-t">Hide</span> <span class="chev">▾</span></span>
	</summary>
	<p class="small lead">Velocity or Shiprocket paid these as lost or not received, but the parcel came back to us. Kept apart, so it is <b>not</b> in Recovered above. The courier could still reverse them.</p>
	<ul class="rows">
		{#each items as x, i (x.order + i)}
			<li>
				{#if x.order && idByOrder.get(bare(x.order))}
					<a class="ord" href={rtoHref(idByOrder.get(bare(x.order))!, '/money')}>{label(x.order)}</a>
				{:else}
					<span class="ord">{label(x.order)}</span>
				{/if}
				<span class="small muted cn">{x.cn ?? ''}{#if x.at}<span class="d">paid {dateShort(x.at)}</span>{/if}</span>
				<b class="amt">{inr(x.amount)}</b>
			</li>
		{/each}
	</ul>
</details>

<style>
	.xp { padding: 0; margin: 12px 0; border-color: #f0d9a8; background: #fffaf0; overflow: hidden; }
	summary { list-style: none; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 20px; cursor: pointer; }
	summary::-webkit-details-marker { display: none; }
	summary:focus-visible { outline: 2px solid var(--acc); outline-offset: -2px; border-radius: 22px; }
	.ttl { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.line { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; }
	.amt-big { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: #7a5300; }
	.cnt { color: var(--muted); font-weight: 600; font-size: 14px; }
	.tog { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 7px 12px; transition: transform 0.1s ease-out; border-radius: 999px; border: 1px solid #ecd6a4; background: #fff; color: #7a5300; font-weight: 700; font-size: 13px; white-space: nowrap; }
	.chev { display: inline-block; transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1); }
	summary { transition: background-color 0.15s ease-out; }
	summary:active .tog { transform: scale(0.97); }
	@media (hover: hover) { summary:hover { background: #fff4de; } .rows li:hover { background: #fff6e4; } }
	details[open] > :not(summary) { animation: reveal 0.24s cubic-bezier(0.22, 1, 0.36, 1); }
	@keyframes reveal { from { opacity: 0; transform: translateY(-4px); } }
	.rows li { transition: background-color 0.15s ease-out; margin: 0 -8px; padding-left: 8px; padding-right: 8px; border-radius: 10px; }
	.close-t { display: none; }
	details[open] .open-t { display: none; }
	details[open] .close-t { display: inline; }
	details[open] .chev { transform: rotate(180deg); }
	.lead { margin: 0; padding: 0 20px 10px; line-height: 1.45; color: #6b5a33; }
	.rows { list-style: none; margin: 0; padding: 0 20px 12px; }
	.rows li { display: grid; grid-template-columns: minmax(64px, auto) minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid #f0e2c4; }
	.ord { font-weight: 700; color: var(--ink); text-decoration: none; }
	a.ord { text-decoration: underline; text-decoration-color: #e3cfa3; }
	.cn { min-width: 0; line-height: 1.35; }
	.d { display: block; }
	.amt { font-variant-numeric: tabular-nums; text-align: right; min-width: 70px; }
	@media (prefers-reduced-motion: reduce) {
		.chev, summary, .rows li, .tog { transition: none; }
		details[open] > :not(summary) { animation: none; }
		summary:active .tog { transform: none; }
	}
</style>
