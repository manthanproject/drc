<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { inr } from '#lib/dashboard.ts';
	import { cleanTicketRef } from '#lib/tickets.ts';
	import type { DeskCourier, PlanRow } from '#lib/ticket-desk.ts';
	import { gmailCompose, SHIPROCKET_SUPPORT_EMAIL, VELOCITY_SUPPORT_EMAIL } from '#lib/followups.ts';

	let {
		prefill = '',
		ticketRef = '',
		courier: startCourier = 'velocity',
		numberOnly = false,
		onsaved,
		oncancel
	}: {
		prefill?: string;
		ticketRef?: string;
		courier?: DeskCourier;
		/** the ticket is raised already, only its number was missing */
		numberOnly?: boolean;
		onsaved: (r: { event_id: number | null; n: number; new: number; raised: number; moved: number; same: number; ticket_ref: string }) => void;
		oncancel: () => void;
	} = $props();

	const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

	// starting values only: the page re-creates this sheet ({#key}) each time it opens
	let courier = $state<DeskCourier>(untrack(() => startCourier));
	let text = $state(untrack(() => prefill));
	let ref = $state(untrack(() => ticketRef));
	let raisedOn = $state(todayIst());
	let rows = $state<PlanRow[]>([]);
	let notFound = $state<string[]>([]);
	let subject = $state('');
	let body = $state('');
	let checked = $state(false);
	let busy = $state(false);
	let err = $state('');
	let copied = $state<'' | 'subject' | 'body'>('');

	const okRows = $derived(rows.filter((r) => r.ok));
	const okValue = $derived(okRows.reduce((s, r) => s + r.amount, 0));
	const cleanRef = $derived(cleanTicketRef(ref));
	const adding = $derived(!!ticketRef);

	onMount(() => {
		if (text.trim()) check();
	});

	async function check() {
		if (busy || !text.trim()) return;
		busy = true;
		err = '';
		try {
			const r = await fetch('/api/tickets/check', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ text, courier, ticket_ref: ref })
			});
			const b = await r.json().catch(() => ({}));
			if (!r.ok) {
				err = b?.message ?? `Could not check (${r.status})`;
				return;
			}
			rows = b.rows ?? [];
			notFound = b.notFound ?? [];
			subject = b.subject ?? '';
			body = b.body ?? '';
			if (b.courier && !adding) courier = b.courier;
			checked = true;
		} catch {
			err = 'No connection. Try again.';
		} finally {
			busy = false;
		}
	}

	async function copy(value: string, what: 'subject' | 'body') {
		try {
			await navigator.clipboard.writeText(value);
			copied = what;
			setTimeout(() => copied === what && (copied = ''), 2500);
		} catch {
			err = 'Copy blocked by the browser: select the text and copy it by hand.';
		}
	}

	async function save() {
		if (busy || !okRows.length || !cleanRef) return;
		busy = true;
		err = '';
		try {
			const r = await fetch('/api/tickets/assign', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					courier,
					ticket_ref: cleanRef,
					raised_on: raisedOn,
					rto_ids: okRows.map((x) => x.rtoId),
					description: subject ? `${subject}\n\n${body}` : body
				})
			});
			const b = await r.json().catch(() => ({}));
			if (!r.ok) {
				err = b?.message ?? `Could not save (${r.status})`;
				return;
			}
			onsaved(b);
		} catch {
			err = 'No connection. Nothing saved.';
		} finally {
			busy = false;
		}
	}
</script>

<section class="card sheet" aria-labelledby="nt-h">
	<div class="sh">
		<h2 id="nt-h">{numberOnly ? 'Add the ticket number' : adding ? `Add parcels to ${ticketRef}` : 'New ticket'}</h2>
		<button class="ghost" onclick={oncancel}>Close</button>
	</div>
	{#if !numberOnly}
		<ol class="steps small muted">
			<li>Paste order nos or AWBs</li>
			<li>Check</li>
			<li>Copy the text into Velocity / Shiprocket</li>
			<li>Type the ticket no. they give you, then Save</li>
		</ol>
	{/if}

	{#if !adding && !numberOnly}
		<div class="seg" role="group" aria-label="Courier">
			<button class:on={courier === 'velocity'} onclick={() => { courier = 'velocity'; checked = false; }}>Velocity</button>
			<button class:on={courier === 'shiprocket'} onclick={() => { courier = 'shiprocket'; checked = false; }}>Shiprocket</button>
		</div>
	{/if}

	{#if !numberOnly}
		<label class="fl">
			<span class="small">Order nos or AWBs (any order, commas or new lines)</span>
			<textarea bind:value={text} rows="4" placeholder={'7D100000001\n9002N\n#Dropy-9003'} oninput={() => (checked = false)}></textarea>
		</label>
		<button class="b2" onclick={check} disabled={busy || !text.trim()}>{busy && !checked ? 'Checking…' : checked ? 'Check again' : 'Check'}</button>
	{/if}

	{#if checked}
		{#if rows.length}
			<ul class="plan">
				{#each rows as r (r.rtoId)}
					<li class:off={!r.ok}>
						<span class="ic" aria-hidden="true">{r.ok ? '✓' : '–'}</span>
						<span class="who"><b>{r.label}</b> <span class="mono small muted">{r.awb}</span></span>
						<span class="what small" class:muted={!r.ok}>{r.what}</span>
						<b class="money small">{inr(r.amount)}</b>
					</li>
				{/each}
			</ul>
		{/if}
		{#if notFound.length}<p class="warnline small">Not in DRC: {notFound.join(', ')}</p>{/if}

		{#if okRows.length}
			{#if !numberOnly}
				<p class="small"><b>{okRows.length}</b> parcel{okRows.length > 1 ? 's' : ''} go on the ticket · <b>{inr(okValue)}</b></p>
				<div class="mailrow">
					<a class="b2 solid" href={gmailCompose(courier === 'shiprocket' ? SHIPROCKET_SUPPORT_EMAIL : VELOCITY_SUPPORT_EMAIL, subject, body)} target="_blank" rel="noopener noreferrer">Write in Gmail ↗</a>
					<span class="small muted">Opens an email to {courier === 'shiprocket' ? SHIPROCKET_SUPPORT_EMAIL : VELOCITY_SUPPORT_EMAIL} with the text below. Send it, then type the ticket no. they reply with.</span>
				</div>
				<details class="txt">
					<summary>Ticket text to paste</summary>
					<div class="tl"><span class="small muted">Subject</span><button class="ghost sm" onclick={() => copy(subject, 'subject')}>{copied === 'subject' ? 'Copied' : 'Copy subject'}</button></div>
					<input class="subj" bind:value={subject} />
					<div class="tl"><span class="small muted">Message</span><button class="ghost sm" onclick={() => copy(body, 'body')}>{copied === 'body' ? 'Copied' : 'Copy message'}</button></div>
					<textarea class="body" bind:value={body} rows="12"></textarea>
				</details>
			{/if}
			<div class="row2">
				<label class="fl"><span class="small">Ticket no.</span><input bind:value={ref} placeholder="900001" inputmode="numeric" disabled={adding} /></label>
				{#if !numberOnly}<label class="fl"><span class="small">Raised on</span><input type="date" bind:value={raisedOn} max={todayIst()} /></label>{/if}
			</div>
			<button class="btn" onclick={save} disabled={busy || !cleanRef}>
				{busy ? 'Saving…' : cleanRef ? `Save ${cleanRef} on ${okRows.length} parcel${okRows.length > 1 ? 's' : ''}` : 'Type the ticket no. to save'}
			</button>
		{:else if rows.length}
			<p class="small muted">Nothing here can go on a ticket.</p>
		{/if}
	{/if}
	{#if err}<p class="err small" role="alert">{err}</p>{/if}
</section>

<style>
	.sheet { display: flex; flex-direction: column; gap: 12px; animation: drc-rise 0.24s var(--ease-out); }
	.sh { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
	.sh h2 { margin: 0; font-size: 18px; letter-spacing: -0.01em; }
	.steps { margin: 0; padding-left: 18px; display: flex; flex-wrap: wrap; gap: 2px 22px; }
	.seg { display: inline-flex; padding: 3px; border-radius: 12px; background: var(--sunk); align-self: flex-start; }
	.seg button { height: 36px; padding: 0 16px; border: 0; border-radius: 10px; background: none; font-weight: 700; font-size: 13.5px; color: var(--muted); cursor: pointer; }
	.seg button.on { background: var(--surface); color: var(--ink); box-shadow: var(--shadow); }
	.fl { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
	textarea, input { width: 100%; border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; background: var(--surface); font-size: 14px; }
	textarea:focus, input:focus { outline: none; border-color: var(--acc); }
	.b2 { align-self: flex-start; height: 42px; padding: 0 20px; border-radius: 12px; border: 1px solid var(--acc); background: var(--surface); color: var(--acc); font-weight: 700; cursor: pointer; }
	.b2:disabled { opacity: 0.55; cursor: default; }
	.ghost { height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--line); background: var(--surface); font-weight: 700; font-size: 13px; cursor: pointer; }
	.ghost.sm { height: 30px; padding: 0 10px; font-size: 12.5px; }
	.plan { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
	.plan li { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; grid-template-areas: 'ic who amt' 'ic what what'; gap: 2px 8px; padding: 9px 12px; border-top: 1px solid var(--line); }
	.plan li:first-child { border-top: 0; }
	.plan li.off { background: var(--sunk); }
	.ic { grid-area: ic; font-weight: 800; color: var(--ok); }
	.off .ic { color: var(--muted); }
	.who { grid-area: who; min-width: 0; overflow-wrap: anywhere; }
	.what { grid-area: what; }
	.money { grid-area: amt; }
	.warnline { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--warn-soft); color: var(--warn); font-weight: 600; overflow-wrap: anywhere; }
	.txt { border: 1px solid var(--line); border-radius: 14px; padding: 10px 12px; }
	.txt summary { font-weight: 700; font-size: 13.5px; cursor: pointer; }
	.tl { display: flex; align-items: center; justify-content: space-between; margin: 10px 0 4px; }
	.mailrow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 8px 0; }
	.mailrow span { flex: 1; min-width: 200px; }
	.mailrow .b2 { display: inline-flex; align-items: center; text-decoration: none; }
	.b2.solid { background: var(--acc); color: #fff; }
	.body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.5; }
	.row2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
	.err { margin: 0; color: var(--bad); font-weight: 600; }
	@media (min-width: 1024px) {
		.plan li { grid-template-columns: 20px minmax(150px, 1fr) minmax(0, 2fr) auto; grid-template-areas: 'ic who what amt'; align-items: center; }
	}
</style>
