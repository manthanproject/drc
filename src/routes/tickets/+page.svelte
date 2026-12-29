<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import BottomNav from '#lib/components/BottomNav.svelte';
	import UndoBar from '#lib/components/UndoBar.svelte';
	import { NOT_RECEIVED, LIVE, arrivedTicketText } from '#lib/stale-claim.ts';
	import NewTicketSheet from '#lib/components/NewTicketSheet.svelte';
	import { ticketStateLabel, parcelStatus, followUpText, hasLive, type TicketSummary, type DeskCourier } from '#lib/ticket-desk.ts';
	import { claimReasonLabel, isPendingRef } from '#lib/claims.ts';
	import { KIND_LABEL, gmailLink, type MailRow } from '#lib/ticket-mail.ts';
	import { whenShort } from '#lib/tat.ts';
	import { inr, dateShort } from '#lib/dashboard.ts';
	import { rtoHref } from '#lib/scan.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Filter = 'drafts' | 'open' | 'credit' | 'closed' | 'all';
	let filter = $state<Filter>('open');
	let openKey = $state<string | null>(null);
	let sheet = $state<{ prefill: string; ref: string; courier: DeskCourier; n: number; numberOnly?: boolean } | null>(null);
	let undo = $state<{ text: string; eventId: number } | null>(null);
	let busy = $state(false);
	let err = $state('');
	let copiedKey = $state('');
	let closing = $state<string | null>(null);
	let closeResult = $state<'rejected_final' | 'written_off'>('rejected_final');
	let closeNote = $state('');
	let sheetN = 0;

	// drafted replies: ready in Gmail, or waiting for one answer from JD
	const dcOf = (t: TicketSummary) => data.drafts[t.key] ?? null;
	const draftish = (t: TicketSummary) => dcOf(t)?.draft?.status === 'ready' || dcOf(t)?.need?.need === 'pod_remarks';
	const inFilter = (t: TicketSummary, f: Filter) =>
		f === 'all' || (f === 'drafts' && draftish(t)) || (f === 'open' ? ['reply_now', 'replied', 'follow_now', 'waiting'].includes(t.state) : f === 'credit' ? t.state === 'credit_due' : t.state === 'closed');
	const list = $derived(data.tickets.filter((t) => inFilter(t, filter)));
	const counts = $derived({
		drafts: data.tickets.filter((t) => inFilter(t, 'drafts')).length,
		open: data.tickets.filter((t) => inFilter(t, 'open')).length,
		credit: data.tickets.filter((t) => inFilter(t, 'credit')).length,
		closed: data.tickets.filter((t) => inFilter(t, 'closed')).length,
		all: data.tickets.length
	});
	const followNow = $derived(data.tickets.filter((t) => t.state === 'follow_now').length);
	const openValue = $derived(data.tickets.filter((t) => inFilter(t, 'open')).reduce((s, t) => s + t.value, 0));

	onMount(() => {
		if (page.url.searchParams.get('f') === 'drafts') filter = 'drafts';
		// Home's "Raise as ticket" opens the sheet with the missed parcels already pasted
		const n = page.url.searchParams.get('new');
		if (n !== null) {
			const c = page.url.searchParams.get('courier');
			openSheet(n.split(',').filter(Boolean).join('\n'), null, c === 'shiprocket' ? 'shiprocket' : 'velocity');
			const u = new URL(page.url.href);
			u.searchParams.delete('new');
			u.searchParams.delete('courier');
			replaceState(u, {});
		}
	});

	function openSheet(prefill = '', t: TicketSummary | null = null, courier: DeskCourier = 'velocity') {
		sheetN += 1;
		sheet = { prefill, ref: t?.ref ?? '', courier: t?.courier ?? courier, n: sheetN };
		err = '';
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}

	/** The ticket was raised without a number ('9001 pending'): the courier has sent it now. */
	function addNumber(t: TicketSummary) {
		openSheet(t.parcels.filter((p) => p.open).map((p) => p.awb).join('\n'), null, t.courier);
		sheet!.numberOnly = true;
	}

	async function saved(r: { event_id: number | null; n: number; new: number; raised: number; moved: number; same: number; ticket_ref: string }) {
		sheet = null;
		const parts = [r.new && `${r.new} new`, r.raised && `${r.raised} draft${r.raised > 1 ? 's' : ''} raised`, r.moved && `${r.moved} moved here`]
			.filter(Boolean)
			.join(', ');
		if (r.event_id) undo = { text: `Ticket ${r.ticket_ref} on ${r.n} parcel${r.n > 1 ? 's' : ''}${parts ? ` (${parts})` : ''}`, eventId: r.event_id };
		filter = 'open';
		openKey = null;
		await invalidateAll();
		openKey = data.tickets.find((t) => t.ref === r.ticket_ref)?.key ?? null;
	}

	async function post(url: string, body: Record<string, unknown>) {
		busy = true;
		err = '';
		try {
			const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
			const b = await r.json().catch(() => ({}));
			if (!r.ok) {
				err = b?.message ?? `Could not save (${r.status})`;
				return null;
			}
			return b;
		} catch {
			err = 'No connection. Nothing saved.';
			return null;
		} finally {
			busy = false;
		}
	}

	async function follow(t: TicketSummary) {
		if (busy) return;
		const b = await post('/api/tickets/follow', { courier: t.courier, ticket_ref: t.ref });
		if (!b) return;
		undo = { text: `Follow-up logged on ${t.ref} (${b.n} claim${b.n > 1 ? 's' : ''})`, eventId: b.event_id };
		await invalidateAll();
	}

	// parcels on a not-received ticket that have since been scanned in: one message for the courier, one withdraw
	const arrivedOf = (t: TicketSummary) => t.parcels.filter((p) => p.scannedAt && NOT_RECEIVED.has(p.reason) && LIVE.has(p.status));
	const stillOf = (t: TicketSummary) => t.parcels.filter((p) => !p.scannedAt && NOT_RECEIVED.has(p.reason) && LIVE.has(p.status));
	const arrivedText = (t: TicketSummary) => arrivedTicketText(t.ref, arrivedOf(t), stillOf(t));
	async function copyArrived(t: TicketSummary) {
		try {
			await navigator.clipboard.writeText(arrivedText(t));
			copiedKey = `arr|${t.key}`;
			setTimeout(() => copiedKey === `arr|${t.key}` && (copiedKey = ''), 2500);
		} catch {
			err = 'Copy blocked by the browser.';
		}
	}
	async function withdrawArrived(t: TicketSummary) {
		if (busy) return;
		const list = arrivedOf(t);
		const b = await post('/api/tickets/withdraw', { courier: t.courier, ticket_ref: t.ref, claim_ids: list.map((p) => p.claimId) });
		if (!b) return;
		undo = { text: `${b.n} arrived parcel${b.n === 1 ? '' : 's'} withdrawn from ${t.ref}`, eventId: b.event_id };
		await invalidateAll();
	}

	// the courier's last word was a rejection but claims are still open: offer to close them as rejected
	const rejectedLive = (t: TicketSummary) => hasLive(t) && t.mail?.lastIn?.kind === 'rejected';
	function closeAsRejected(t: TicketSummary) {
		closing = t.key;
		closeResult = 'rejected_final';
		closeNote = `${COURIER[t.courier]} rejected it (${whenShort(t.mail?.lastIn?.received_at ?? null)})`;
	}

	async function close(t: TicketSummary) {
		if (busy) return;
		const b = await post('/api/tickets/close', { courier: t.courier, ticket_ref: t.ref, result: closeResult, note: closeNote });
		if (!b) return;
		closing = null;
		closeNote = '';
		if (b.event_id)
			undo = { text: `${t.ref} closed: ${b.n} claim${b.n === 1 ? '' : 's'}${b.skipped_paid ? `, ${b.skipped_paid} with money kept` : ''}`, eventId: b.event_id };
		await invalidateAll();
	}

	async function copyFollow(t: TicketSummary) {
		try {
			await navigator.clipboard.writeText(followUpText(t));
			copiedKey = t.key;
			setTimeout(() => copiedKey === t.key && (copiedKey = ''), 2500);
		} catch {
			err = 'Copy blocked by the browser.';
		}
	}

	async function podAnswer(claimIds: string[], answer: 'none' | 'written') {
		if (busy) return;
		const b = await post('/api/tickets/pod', { claim_ids: claimIds, answer });
		if (b) await invalidateAll();
	}
	async function draftAct(id: string, action: 'discard' | 'retry') {
		if (busy) return;
		const b = await post('/api/tickets/draft', { id, action });
		if (b) await invalidateAll();
	}

	async function undoDone() {
		undo = null;
		await invalidateAll();
	}

	const reasonWord = (r: string) => (r === 'mdnd' ? 'Not received' : claimReasonLabel(r));
	const statusTone = (s: string) => (s === 'Paid' || s === 'Paid (short)' || s === 'Approved' ? 'ok' : s === 'Rejected' || s === 'Written off' ? 'bad' : s === 'Withdrawn' || s === 'Closed' ? 'mute' : 'warn');
	const COURIER: Record<DeskCourier, string> = { velocity: 'Velocity', shiprocket: 'Shiprocket' };
	// first useful words of a courier email: greeting dropped
	const gist = (m: MailRow, n = 150) => {
		const t = m.body.replace(/^(dear (seller|customer|team)|hi team|hello( team)?)[,!.]?\s*/i, '').replace(/^greetings from \w+[.!]?\s*/i, '').replace(/\s+/g, ' ').trim();
		return t.length > n ? `${t.slice(0, n - 1)}…` : t;
	};
	let showAll = $state<string | null>(null);
	async function seen(t: TicketSummary) {
		if (busy) return;
		const b = await post('/api/tickets/seen', { courier: t.courier, ticket_ref: t.ref });
		if (b) await invalidateAll();
	}
	function addOther(o: { courier: DeskCourier; ticketNo: string; awbs: string[] }) {
		sheetN += 1;
		sheet = { prefill: o.awbs.join('\n'), ref: o.ticketNo, courier: o.courier, n: sheetN };
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}
</script>

<svelte:head><title>Tickets · DRC</title></svelte:head>

<div class="app">
	<header class="topbar mobile-only">
		<span class="mark">D</span>
		<h1>Tickets</h1>
	</header>

	<main class="content desk">
		<div class="head">
			<h1 class="desk-only">Tickets</h1>
			{#if followNow}<span class="pill p-bad">{followNow} to follow up now</span>{/if}
			<span class="pill p-warn">{counts.open} open · {inr(openValue)}</span>
			<span class="grow"></span>
			<a class="fixbtn" href="/fix-video">Fix a video</a>
			<button class="newbtn" onclick={() => openSheet()}>New ticket</button>
		</div>
		<p class="lead muted">Every courier ticket and the parcels on it. Raise the ticket in Velocity or Shiprocket, then save its number here on all the parcels at once.</p>

		{#if sheet}
			{#key sheet.n}
				<NewTicketSheet prefill={sheet.prefill} ticketRef={sheet.ref} courier={sheet.courier} numberOnly={sheet.numberOnly} onsaved={saved} oncancel={() => (sheet = null)} />
			{/key}
		{/if}
		{#if undo}<div class="undo">{#key undo.eventId}<UndoBar text={undo.text} eventId={undo.eventId} ondone={undoDone} />{/key}</div>{/if}
		{#if err}<p class="err small" role="alert">{err}</p>{/if}

		<div class="filters" role="group" aria-label="Show">
			{#each [...(counts.drafts || filter === 'drafts' ? [['drafts', 'Drafts ready']] : []), ['open', 'Open'], ['credit', 'Credit due'], ['closed', 'Closed'], ['all', 'All']] as [k, label] (k)}
				<button class:on={filter === k} onclick={() => (filter = k as Filter)}>{label} <b>{counts[k as Filter]}</b></button>
			{/each}
		</div>

		<div class="tlist">
			{#each list as t (t.key)}
				{@const st = ticketStateLabel(t, data.now)}
				{@const isOpen = openKey === t.key}
				<article class="tk card" class:open={isOpen}>
					<button class="trow" onclick={() => (openKey = isOpen ? null : t.key)} aria-expanded={isOpen}>
						<span class="r1">
							<b class="ref mono">{t.ref}</b>
							<span class="pill p-mute">{COURIER[t.courier]}</span>
							<span class="grow"></span>
							{#if dcOf(t)?.draft?.status === 'ready'}<span class="pill p-ok">✉ Draft ready</span>{:else if dcOf(t)?.need?.need === 'pod_remarks'}<span class="pill p-warn">1 question</span>{/if}
							{#if rejectedLive(t)}<span class="pill p-bad">Rejected · close?</span>{/if}
							<span class="pill p-{st.tone}">{st.label}</span>
						</span>
						<span class="r2 small muted">
							{[
								`${t.parcels.length} parcel${t.parcels.length > 1 ? 's' : ''}`,
								t.raisedAt ? `raised ${dateShort(t.raisedAt)}` : '',
								t.followUps ? `followed up ${t.followUps}×${t.lastFollowAt ? ` (last ${dateShort(t.lastFollowAt)})` : ''}` : '',
								t.closedN && t.openN + t.approvedN ? `${t.closedN} closed` : ''
							].filter(Boolean).join(' · ')}{#if t.value}{' · '}<b class="money">{inr(t.value)}</b> open{/if}
						</span>
						{#if t.mail?.lastIn}
							{@const k = KIND_LABEL[t.mail.lastIn.kind]}
							<span class="r3 small"><span class="pill p-{k.tone}">{k.label}</span> <span class="muted nw">{whenShort(t.mail.lastIn.received_at)}:</span> {gist(t.mail.lastIn)}</span>
						{/if}
					</button>

					{#if isOpen}
						{@const dc = dcOf(t)}
						<div class="detail">
							{#if rejectedLive(t) && closing !== t.key}
								<div class="rej">
									<p class="small"><b>{COURIER[t.courier]} rejected this on {whenShort(t.mail!.lastIn!.received_at)}.</b> If you are not reopening it, close the open claims as rejected.</p>
									<button class="b2 danger solid" onclick={() => closeAsRejected(t)}>Close as rejected</button>
								</div>
							{/if}
							{#if dc?.need?.need === 'pod_remarks'}
								<div class="dq">
									<p class="small"><b>{dc.need.text}</b> DRC drafts the reply with your answer.</p>
									<div class="arow">
										<button class="b2 solid" disabled={busy} onclick={() => podAnswer(dc.need!.claimIds, 'none')}>No remarks – box was sealed</button>
										<button class="b2" disabled={busy} onclick={() => podAnswer(dc.need!.claimIds, 'written')}>Yes – remarks written</button>
									</div>
								</div>
							{:else if dc?.need && !dc.draft}
								<p class="small dqm">{dc.need.text}</p>
							{/if}
							{#if dc?.draft}
								{@const d = dc.draft}
								<div class="draft" class:failed={d.status === 'failed'}>
									{#if d.status === 'ready'}
										<p class="small"><b>✉ Reply drafted</b> · from support@dropy.in · {whenShort(d.at)}</p>
										{#if d.summary}<p class="small muted">{d.summary}</p>{/if}
										{#if d.missing.length}<p class="small warnt">Not in the draft (add it, or answer yourself): {d.missing.join('; ')}</p>{/if}
										{#if d.purpose === 'pod_answer' && d.summary?.includes('remarks written')}<p class="small warnt">Attach the photo of the signed POD in Gmail before sending.</p>{/if}
										<div class="arow">
											<a class="b2 solid" href={d.link} target="_blank" rel="noopener">Open draft in Gmail ↗</a>
											<button class="b2" disabled={busy} onclick={() => draftAct(d.id, 'discard')}>Discard</button>
										</div>
									{:else if d.status === 'queued'}
										<p class="small"><b>Drafting the reply…</b> It shows up in Gmail within about 10 minutes.</p>
										<div class="arow"><button class="b2" disabled={busy} onclick={() => draftAct(d.id, 'discard')}>Discard</button></div>
									{:else}
										<p class="small"><b>Gmail did not take the draft.</b> {d.error ?? ''}</p>
										<div class="arow">
											<button class="b2 solid" disabled={busy} onclick={() => draftAct(d.id, 'retry')}>Try again</button>
											<button class="b2" disabled={busy} onclick={() => draftAct(d.id, 'discard')}>Discard</button>
										</div>
									{/if}
								</div>
							{/if}
							{#if t.state === 'reply_now' && t.mail?.lastIn}
								{@const m = t.mail.lastIn}
								<div class="ask">
									<p class="small">
										{#if m.kind === 'closed'}<b>{COURIER[t.courier]} closed this ticket on {whenShort(m.received_at)} because nobody replied.</b> Reply on the email to reopen it.
										{:else if m.kind === 'rejected'}<b>{COURIER[t.courier]} rejected it.</b> You can reopen with reasons and proof until {whenShort(t.mail.replyBy ? new Date(t.mail.replyBy).toISOString() : null)}.
										{:else}<b>{COURIER[t.courier]} is waiting for your answer</b>{t.mail.replyBy ? ` (by ${whenShort(new Date(t.mail.replyBy).toISOString())})` : ''}. If nobody replies, the ticket closes.{/if}
									</p>
									{#if dc?.draft?.status !== 'ready'}<a class="b2 solid" href={gmailLink(m.thread_id)} target="_blank" rel="noopener">Reply in Gmail ↗</a>{/if}
								</div>
							{/if}
							{#if arrivedOf(t).length}
								{@const arr = arrivedOf(t)}
								<div class="arrived">
									<b class="small">{arr.length} parcel{arr.length === 1 ? '' : 's'} on this ticket arrived: {arr.map((p) => p.label).join(', ')}</b>
									<p class="small">{arrivedText(t).split('\n')[0]}</p>
									<div class="arow">
										<button class="b2 warn" onclick={() => copyArrived(t)}>{copiedKey === `arr|${t.key}` ? 'Copied ✓' : 'Copy one message'}</button>
										<button class="b2 solid" disabled={busy} onclick={() => withdrawArrived(t)}>{arr.length === 1 ? 'Withdraw it' : arr.length === 2 ? 'Withdraw both' : `Withdraw all ${arr.length}`}</button>
									</div>
								</div>
							{/if}
							<ul class="parcels">
								{#each t.parcels as p (p.claimId)}
									{@const s = parcelStatus(p)}
									<li class:dim={!p.open}>
										<a class="who" href={rtoHref(p.rtoId, '/tickets')}><b>{p.label}</b> <span class="mono small muted">{p.awb}</span></a>
										<span class="small muted rsn">{reasonWord(p.reason)} · {p.carrier}{#if t.mail?.awbStatus[p.awb.toUpperCase()]}{@const a = t.mail.awbStatus[p.awb.toUpperCase()]}<span class="cs cs-{a.tone}">{COURIER[t.courier]}: {a.status}</span>{/if}</span>
										<span class="pill p-{statusTone(s)}">{s}</span>
										<b class="money small amt">{inr(p.amount)}</b>
									</li>
								{/each}
							</ul>

							{#if t.mail?.messages.length}
								{@const msgs = showAll === t.key ? t.mail.messages : t.mail.messages.slice(0, 3)}
								{@const lastOutAt = t.mail.messages.find((x) => x.direction === 'out')?.received_at ?? ''}
								<div class="mails">
									<div class="mh small"><b>Emails</b><span class="muted">admin@dropy.in · newest first</span></div>
									{#each msgs as m (m.gmail_id)}
										{@const k = KIND_LABEL[m.kind]}
										<div class="mail" class:out={m.direction === 'out'} class:new={m.direction === 'in' && !m.seen_at && m.kind !== 'ack' && m.received_at > lastOutAt}>
											<div class="ml small">
												<span class="pill p-{k.tone}">{k.label}</span>
												<span class="muted">{whenShort(m.received_at)} · {m.direction === 'out' ? 'Team Dropy' : m.sender ?? COURIER[t.courier]}</span>
												<a class="gm" href={gmailLink(m.thread_id)} target="_blank" rel="noopener">Gmail ↗</a>
											</div>
											<p class="mb small">{m.body}</p>
										</div>
									{/each}
									{#if t.mail.messages.length > 3}<button class="b2 sm" onclick={() => (showAll = showAll === t.key ? null : t.key)}>{showAll === t.key ? 'Show fewer' : `Show all ${t.mail.messages.length}`}</button>{/if}
								</div>
							{/if}

							<div class="acts">
								{#if t.mail?.unseen}<button class="b2" onclick={() => seen(t)} disabled={busy}>Mark read</button>{/if}
								{#if hasLive(t) || t.approvedN}
									<button class="b2" onclick={() => copyFollow(t)}>{copiedKey === t.key ? 'Copied' : 'Copy follow-up'}</button>
									<button class="b2" onclick={() => follow(t)} disabled={busy}>Log follow-up</button>
								{/if}
								{#if isPendingRef(t.ref)}<button class="b2 solid" onclick={() => addNumber(t)}>Add the ticket no.</button>
								{:else}<button class="b2" onclick={() => openSheet('', t)}>Add parcels</button>{/if}
								{#if t.url}<a class="b2" href={t.url} target="_blank" rel="noopener">Open in Velocity ↗</a>{/if}
								{#if hasLive(t)}<button class="b2 danger" onclick={() => { closing = closing === t.key ? null : t.key; closeNote = ''; }}>Close ticket</button>{/if}
							</div>

							{#if closing === t.key}
								<div class="closebox">
									<p class="small"><b>Close the open claims on {t.ref}?</b> Approved claims and claims with money linked stay open. Parcels not received move to Closed. Undo works for 10 seconds.</p>
									<div class="seg" role="group" aria-label="Result">
										<button class:on={closeResult === 'rejected_final'} onclick={() => (closeResult = 'rejected_final')}>Rejected (final)</button>
										<button class:on={closeResult === 'written_off'} onclick={() => (closeResult = 'written_off')}>Written off</button>
									</div>
									<input bind:value={closeNote} placeholder="Why (e.g. Beyond TAT, reopen refused)" maxlength="500" />
									<div class="acts">
										<button class="b2 danger solid" onclick={() => close(t)} disabled={busy}>{busy ? 'Closing…' : 'Close claims'}</button>
										<button class="b2" onclick={() => (closing = null)}>Cancel</button>
									</div>
								</div>
							{/if}
						</div>
					{/if}
				</article>
			{:else}
				<p class="card small muted empty">
					{filter === 'open' ? 'No open tickets. Use New ticket after you raise one in Velocity or Shiprocket.' : 'Nothing here.'}
				</p>
			{/each}
		</div>

		{#if data.others.length && (filter === 'open' || filter === 'all')}
			<section class="others">
				<h2 class="sec">In email, not in DRC yet <span>{data.others.length}</span></h2>
				<p class="small muted lead">Courier tickets in admin@dropy.in that name our parcels but have no ticket number in DRC. Add them so DRC tracks the replies.</p>
				{#each data.others as o (o.key)}
					{@const k = KIND_LABEL[o.kind]}
					<div class="card oth">
						<div class="r1"><b class="ref">#{o.ticketNo}</b><span class="pill p-mute">{COURIER[o.courier]}</span><span class="pill p-{k.tone}">{k.label}</span></div>
						<span class="small muted">{[o.labels.join(', '), `${o.awbs.length} parcel${o.awbs.length === 1 ? '' : 's'}`, `last email ${whenShort(o.lastAt)}`].join(' · ')}</span>
						{#if o.gist}<span class="small">{o.gist.length > 180 ? `${o.gist.slice(0, 179)}…` : o.gist}</span>{/if}
						<div class="acts">
							<button class="b2" onclick={() => addOther(o)}>Add to DRC</button>
							<a class="b2" href={gmailLink(o.threadId)} target="_blank" rel="noopener">Open in Gmail ↗</a>
						</div>
					</div>
				{/each}
			</section>
		{/if}
	</main>
</div>
<BottomNav active="claims" />

<style>
	.desk { display: flex; flex-direction: column; gap: 12px; }
	.rej { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--bad); background: color-mix(in srgb, var(--bad) 7%, var(--surface)); }
	.rej p { margin: 0; flex: 1; min-width: 220px; }
	.head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.head h1 { margin: 0 6px 0 0; font-size: 26px; letter-spacing: -0.02em; }
	.grow { flex: 1; }
	.lead { margin: 0; font-size: 13.5px; max-width: 70ch; }
	.fixbtn { display: inline-flex; align-items: center; height: 42px; padding: 0 16px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); font-weight: 700; text-decoration: none; }
	.newbtn { height: 42px; padding: 0 20px; border-radius: 12px; border: 0; background: var(--acc); color: var(--acc-ink); font-weight: 700; cursor: pointer; }
	.filters { display: flex; flex-wrap: wrap; gap: 6px; }
	.filters button { height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); font-weight: 600; font-size: 13px; cursor: pointer; }
	.filters button b { color: var(--muted); margin-left: 4px; }
	.filters button.on { border-color: var(--ink); background: var(--ink); color: #fff; }
	.filters button.on b { color: #cfd3da; }
	.tlist { display: flex; flex-direction: column; gap: 10px; }
	.tk { padding: 0; overflow: hidden; }
	.trow { display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 14px 16px; border: 0; background: none; text-align: left; cursor: pointer; }
	.r1 { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.ref { font-size: 16px; }
	.r2 { line-height: 1.45; }
	.r2 .money { color: var(--ink); }
	.detail { border-top: 1px solid var(--line); padding: 12px 16px 16px; display: flex; flex-direction: column; gap: 12px; animation: drc-reveal 0.24s var(--ease-out); }
	.parcels { list-style: none; margin: 0; padding: 0; }
	.parcels li { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'who amt' 'rsn st'; gap: 2px 10px; padding: 8px 0; border-top: 1px solid var(--line); align-items: center; }
	.parcels li:first-child { border-top: 0; }
	.parcels li.dim { opacity: 0.62; }
	.who { grid-area: who; min-width: 0; overflow-wrap: anywhere; }
	.rsn { grid-area: rsn; }
	.parcels .pill { grid-area: st; justify-self: end; }
	.amt { grid-area: amt; justify-self: end; }
	.acts { display: flex; flex-wrap: wrap; gap: 8px; }
	.b2 { display: inline-flex; align-items: center; height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--acc); background: var(--surface); color: var(--acc); font-weight: 700; font-size: 13px; cursor: pointer; }
	.b2:disabled { opacity: 0.55; cursor: wait; }
	.b2.danger { border-color: var(--bad); color: var(--bad); }
	.b2.danger.solid { background: var(--bad); color: #fff; }
	.closebox { display: flex; flex-direction: column; gap: 10px; padding: 12px; border-radius: 14px; background: var(--bad-soft); }
	.closebox p { margin: 0; }
	.closebox input { width: 100%; border: 1px solid var(--line); border-radius: 10px; padding: 9px 12px; background: var(--surface); font-size: 14px; }
	.seg { display: inline-flex; padding: 3px; border-radius: 12px; background: var(--surface); align-self: flex-start; }
	.seg button { height: 34px; padding: 0 14px; border: 0; border-radius: 10px; background: none; font-weight: 700; font-size: 13px; color: var(--muted); cursor: pointer; }
	.seg button.on { background: var(--ink); color: #fff; }
	.err { margin: 0; color: var(--bad); font-weight: 600; }
	.empty { margin: 0; }
	.r3 { display: block; line-height: 1.6; min-width: 0; overflow-wrap: anywhere; }
	.r3 .pill { margin-right: 2px; }
	.nw { white-space: nowrap; }
	.ask { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 12px; border-radius: 14px; background: var(--bad-soft); }
	.ask p { margin: 0; flex: 1 1 260px; }
	.b2.solid { background: var(--acc); color: var(--acc-ink); text-decoration: none; }
	.b2.warn { border-color: var(--warn); color: var(--warn); }
	.arrived { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 16px; background: var(--warn-soft); color: #6b4504; }
	.arrived p { margin: 0; line-height: 1.5; }
	.arow { display: flex; gap: 8px; flex-wrap: wrap; }
	.draft { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--ok); background: var(--ok-soft); }
	.draft p { margin: 0; }
	.draft.failed { border-color: var(--bad); background: var(--bad-soft); }
	.dq { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--warn); background: var(--warn-soft); }
	.dq p { margin: 0; }
	.dqm { margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--warn-soft); color: #6b4504; }
	.warnt { color: #8a5a06; }
	a.b2 { text-decoration: none; }
	.b2.sm { height: 32px; padding: 0 12px; font-size: 12.5px; align-self: flex-start; }
	.cs { margin-left: 6px; font-weight: 600; }
	.cs-bad { color: var(--bad); }
	.cs-ok { color: var(--ok); }
	.cs-warn { color: var(--warn); }
	.mails { display: flex; flex-direction: column; gap: 8px; }
	.mh { display: flex; align-items: baseline; gap: 8px; }
	.mail { padding: 10px 12px; border-radius: 12px; background: var(--sunk); border: 1px solid transparent; }
	.mail.out { background: var(--surface); border-color: var(--line); }
	.mail.new { border-color: var(--acc); background: var(--acc-soft); }
	.ml { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.gm { margin-left: auto; font-weight: 700; color: var(--acc); text-decoration: none; }
	.mb { margin: 6px 0 0; white-space: pre-line; max-height: 14em; overflow: auto; overflow-wrap: anywhere; line-height: 1.45; }
	.others { display: flex; flex-direction: column; gap: 10px; margin-top: 8px; }
	.others .sec { margin: 0; }
	.oth { display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; }
	@media (min-width: 1024px) {
		.parcels li { grid-template-columns: minmax(180px, 1.2fr) minmax(0, 1fr) auto 90px; grid-template-areas: 'who rsn st amt'; }
		.parcels .pill { justify-self: start; }
	}
</style>
