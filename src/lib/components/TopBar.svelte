<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { safePath } from '#lib/scan.ts';
	import type { SyncState } from '#lib/dashboard.ts';

	let { sync }: { sync: SyncState | null } = $props();
	let q = $state('');
	let refreshing = $state(false);

	/** Which tab is lit: an RTO page lights the tab it was opened from. */
	const active = $derived.by(() => {
		let p = page.url.pathname;
		if (p.startsWith('/rto/')) p = safePath(page.url.searchParams.get('from'))?.split('?')[0] ?? '/rtos';
		return p === '/' ? 'home' : p.startsWith('/scan') ? 'scan' : p.startsWith('/claims') ? 'claims' : p.startsWith('/tickets') ? 'tickets' : p.startsWith('/money') ? 'money' : p.startsWith('/refunds') ? 'refunds' : p.startsWith('/stock') ? 'stock' : p.startsWith('/returns') ? 'returns' : 'all';
	});

	function find(e: SubmitEvent) {
		e.preventDefault();
		const v = q.trim();
		if (!v) return;
		q = '';
		goto(`/rtos?f=all&q=${encodeURIComponent(v)}`);
	}
	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}
</script>

<header class="tb desk-only">
	<div class="in">
		<a class="brand" href="/"><span class="mark">D</span><b>Returns</b></a>
		<nav aria-label="Main">
			<a href="/" class:on={active === 'home'} aria-current={active === 'home' ? 'page' : undefined}>Home</a>
			<a href="/stock" class:on={active === 'stock'} aria-current={active === 'stock' ? 'page' : undefined}>Ready Stock</a>
			<a href="/claims" class:on={active === 'claims'} aria-current={active === 'claims' ? 'page' : undefined}>Claims</a>
			<a href="/tickets" class:on={active === 'tickets'} aria-current={active === 'tickets' ? 'page' : undefined}>Tickets</a>
			<a href="/money" class:on={active === 'money'} aria-current={active === 'money' ? 'page' : undefined}>Money</a>
			<a href="/refunds" class:on={active === 'refunds'} aria-current={active === 'refunds' ? 'page' : undefined}>Refunds</a>
			<a href="/returns" class:on={active === 'returns'} aria-current={active === 'returns' ? 'page' : undefined}>Customer returns</a>
			<a href="/rtos" class:on={active === 'all'} aria-current={active === 'all' ? 'page' : undefined}>All RTOs</a>
		</nav>
		<span class="grow"></span>
		<form class="find" role="search" onsubmit={find}>
			<label for="tb-find" class="sr">Find any RTO</label>
			<span aria-hidden="true">⌕</span>
			<input id="tb-find" bind:value={q} placeholder="Find: AWB, order no., phone, name" autocomplete="off" />
		</form>
		{#if sync}
			<button class="sync" class:bad={!sync.ok} onclick={refresh} disabled={refreshing} title="Refresh">
				{#if refreshing}Refreshing…{:else}Synced <b>{sync.text}</b>{/if}
			</button>
		{/if}
		<a class="scan" class:on={active === 'scan'} href="/scan" aria-current={active === 'scan' ? 'page' : undefined}>⌗ Scan</a>
	</div>
</header>

<style>
	.tb { background: rgba(255, 255, 255, 0.82); -webkit-backdrop-filter: saturate(180%) blur(18px); backdrop-filter: saturate(180%) blur(18px); border-bottom: 1px solid rgba(20, 24, 30, 0.08); position: sticky; top: 0; z-index: 20; }
	@media (prefers-reduced-transparency: reduce) { .tb { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; } }
	.in { max-width: 1360px; margin: 0 auto; padding: 0 28px; min-height: 66px; display: flex; align-items: center; gap: 20px; }
	.brand { display: flex; align-items: center; gap: 10px; padding: 10px 0; }
	.brand b { font-size: 17px; }
	nav { display: flex; gap: 2px; white-space: nowrap; }
	nav a { padding: 8px 11px; border-radius: 999px; font-size: 14.5px; font-weight: 600; color: var(--muted); }
	nav a.on { color: var(--ink); background: var(--sunk); font-weight: 700; }
	nav a { transition: background-color 0.15s ease-out, color 0.15s ease-out; }
	@media (hover: hover) { nav a:hover { color: var(--ink); background: var(--sunk); } }
	.grow { flex: 1; }
	.find { display: flex; align-items: center; gap: 8px; height: 42px; flex: 0 1 300px; min-width: 150px; border-radius: 999px; border: 1px solid transparent; background: var(--sunk); padding: 0 16px; color: var(--muted); }
	.find input { flex: 1; min-width: 0; border: 0; outline: none; background: none; font-size: 13.5px; color: var(--ink); }
	.find:focus-within { border-color: var(--acc); }
	.sync { background: none; border: 0; font-size: 12.5px; color: var(--muted); cursor: pointer; white-space: nowrap; }
	.sync b { color: var(--ok); }
	.sync.bad b { color: var(--bad); }
	.scan { height: 42px; padding: 0 20px; border-radius: 999px; background: var(--acc); color: var(--acc-ink); display: inline-flex; align-items: center; font-weight: 700; white-space: nowrap; }
	.scan.on { outline: 3px solid var(--acc-soft); }
	.sr { position: absolute; left: -9999px; }
	@media (max-width: 1365px) { .in { gap: 12px; padding: 0 18px; } nav a { padding: 8px 10px; } .find { flex-basis: 190px; } }
	/* small laptops / tablets: the menu and sync status need the room; search stays on All RTOs and Scan */
	@media (max-width: 1279px) { .find { display: none; } nav a { font-size: 14px; padding: 8px 9px; } }
	@media (max-width: 1100px) { .in { gap: 8px; padding: 0 14px; } nav a { font-size: 13.5px; padding: 8px 7px; } }
</style>
