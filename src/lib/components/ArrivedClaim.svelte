<script lang="ts">
	// A scanned-in parcel that still carries an open "not received" / "lost" claim: say so, give the line for the
	// courier, and withdraw it here (Undo works like any other action). 'claim' = on the claim screen (then the
	// claim form opens), 'parcel' = on the parcel page right after scanning (withdraw + new claim, or only withdraw).
	import { claimReasonLabel, claimStatus } from '#lib/claims.ts';
	import { dateShort, inr, num } from '#lib/dashboard.ts';
	import { withdrawText, type FollowClaim, type TextRto } from '#lib/followups.ts';

	let {
		claim,
		rto,
		variant,
		backHref = null,
		onwithdrawn
	}: {
		claim: FollowClaim & { id: string; reason: string; status: string };
		rto: TextRto & { id: string; scanned_at?: string | null };
		variant: 'claim' | 'parcel';
		backHref?: string | null;
		onwithdrawn: (eventId: number, next: 'new' | 'stay', text: string) => void;
	} = $props();

	const st = $derived(claimStatus(claim.status));
	const msg = $derived(withdrawText(claim, rto));
	const where = $derived(claim.ticket_ref ? `${claim.courier === 'shiprocket' ? 'Shiprocket' : 'Velocity'} ${claim.ticket_ref}` : claim.courier === 'shiprocket' ? 'Shiprocket' : 'Velocity panel dispute');
	let body = $state('');
	$effect(() => {
		body = msg.body;
	});
	let copied = $state(false);
	let busy = $state(false);
	let err = $state('');

	async function copy() {
		try {
			await navigator.clipboard.writeText(body);
			copied = true;
		} catch {
			err = 'Copy blocked: select the text and copy it by hand';
		}
	}

	async function withdraw(next: 'new' | 'stay') {
		if (busy) return;
		busy = true;
		err = '';
		try {
			const res = await fetch(`/api/claim/${claim.id}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'withdraw', note: `parcel arrived${rto.scanned_at ? ` (scanned ${dateShort(rto.scanned_at)})` : ''}${next === 'new' ? '; raising a new claim' : ''}` })
			});
			const b = await res.json().catch(() => ({}));
			if (!res.ok || !b?.event_id) {
				err = b?.message ?? `Could not withdraw (${res.status})`;
				busy = false;
				return;
			}
			onwithdrawn(b.event_id, next, `${claimReasonLabel(claim.reason)} claim withdrawn${claim.ticket_ref ? ` (${claim.ticket_ref})` : ''}`);
		} catch {
			err = 'No connection. Nothing was changed, try again.';
		}
		busy = false;
	}
</script>

<section class="card arr" class:park={variant === 'parcel'}>
	<div class="pills">
		<span class="pill p-bad">{claimReasonLabel(claim.reason)}</span>
		<span class="pill p-{st.tone}">{st.label}</span>
	</div>
	<div>
		<b class="ttl">{variant === 'claim' ? 'This parcel still has a not-received claim open' : 'A not-received claim is still open'}</b>
		<p class="small muted meta">{where}{claim.raised_at ? ` · raised ${dateShort(claim.raised_at)}` : ''} · <b class="money">{inr(num(claim.claimed_amount))}</b></p>
	</div>
	{#if rto.scanned_at}
		<p class="ok small">
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
			Scanned in {dateShort(rto.scanned_at)}. That claim no longer applies.
		</p>
	{/if}
	<div class="msg">
		<span class="small"><b>Message for the courier</b> <span class="muted">· {msg.where}</span></span>
		<textarea rows="6" bind:value={body} aria-label="Message for the courier"></textarea>
		<button class="b2" onclick={copy}>{copied ? 'Copied ✓' : 'Copy message'}</button>
	</div>
	{#if err}<p class="err" role="alert">{err}</p>{/if}
	<div class="acts">
		<button class="solid" disabled={busy} onclick={() => withdraw('new')}>{busy ? 'Withdrawing…' : 'Withdraw and raise new claim'}</button>
		{#if variant === 'parcel'}
			<button class="b2" disabled={busy} onclick={() => withdraw('stay')}>Only withdraw</button>
		{:else if backHref}
			<a class="b2" href={backHref}>Back</a>
		{/if}
	</div>
	<p class="small muted">
		{variant === 'parcel'
			? '"Only withdraw" is for a parcel that came back fine. Either way, Undo works for 10 seconds.'
			: 'The old claim closes as "withdrawn (parcel arrived)" and the claim form opens with Wrong product picked. Undo works for 10 seconds.'}
	</p>
</section>

<style>
	.arr { display: flex; flex-direction: column; gap: 12px; }
	.arr.park { background: var(--warn-soft); border-color: #f3dcae; }
	.pills { display: flex; gap: 6px; flex-wrap: wrap; }
	.ttl { font-size: 16px; letter-spacing: -0.01em; }
	.meta { margin: 2px 0 0; }
	.meta .money { color: var(--ink); }
	.ok { display: flex; align-items: center; gap: 8px; margin: 0; padding: 10px 12px; border-radius: 14px; background: var(--ok-soft); color: var(--ok); font-weight: 600; }
	.msg { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 16px; background: var(--sunk); }
	.park .msg { background: var(--surface); }
	.msg textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--line); border-radius: 12px; padding: 10px; background: var(--surface); font-size: 13.5px; line-height: 1.5; resize: vertical; }
	.acts { display: flex; gap: 8px; flex-wrap: wrap; }
	.acts > * { flex: 1 1 200px; }
	.solid { height: 48px; border-radius: 999px; border: 0; background: var(--acc); color: var(--acc-ink); font-weight: 700; font-size: 15px; cursor: pointer; }
	.b2 { display: inline-flex; align-items: center; justify-content: center; height: 40px; padding: 0 16px; border-radius: 12px; border: 1px solid var(--acc); background: var(--surface); color: var(--acc); font-weight: 700; font-size: 13.5px; cursor: pointer; text-decoration: none; }
	.msg .b2 { align-self: flex-start; }
	.acts .b2 { height: 48px; border-radius: 999px; border-color: var(--line); color: var(--ink); }
	.park .acts .b2 { border-color: var(--warn); color: var(--warn); }
	button:disabled { opacity: 0.6; cursor: wait; }
	.err { margin: 0; color: var(--bad); font-weight: 600; }
	p.small { margin: 0; }
	@media (prefers-reduced-motion: no-preference) { .solid:active, .b2:active { transform: scale(0.97); transition: transform 100ms ease-out; } }
</style>
