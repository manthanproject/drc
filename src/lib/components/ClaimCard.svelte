<script lang="ts">
	import { claimReasonLabel, claimStatus, velocityDisputeType, velocityOrderUrl, driveFileUrl, driveFolderUrl, shiprocketDispute, shiprocketDeadline, SHIPROCKET_APP } from '#lib/claims.ts';
	import { dateShort, inr, num } from '#lib/dashboard.ts';
	import { istTime } from '#lib/scanlog.ts';
	import FollowUpPanel from './FollowUpPanel.svelte';
	import { FRESHDESK_NEW } from '#lib/tickets.ts';
	import { FOLLOW_OPEN, type FollowClaim, type TextRto } from '#lib/followups.ts';

	type ClaimRow = FollowClaim & { id: string; reason: string; status: string; ticket_ref: string | null; claimed_amount: number | string; deadline_at: string | null; raised_at: string | null; description: string | null; created_at: string; close_result?: string | null; closed_at?: string | null };
	interface MediaRow { id: string; kind: string; drive_file_id: string }
	let {
		claim,
		orderNo,
		folderId,
		media,
		packingUrl = null,
		onraised,
		rto = null,
		followHours = 48,
		mailThread = null,
		onchanged
	}: {
		claim: ClaimRow; orderNo: string | null; folderId: string | null; media: MediaRow[]; packingUrl?: string | null; onraised: (eventId: number) => void;
		/** Phase 5: with the RTO facts, an open raised claim shows its follow-up panel */
		rto?: TextRto | null; followHours?: number; onchanged?: (eventId: number, text: string) => void;
		/** Gmail thread (admin@dropy.in) of this claim's courier ticket, when DRC has its emails */
		mailThread?: string | null;
	} = $props();
	const showFollow = $derived(!!rto && !!onchanged && FOLLOW_OPEN.has(claim.status));
	const CLOSED: Record<string, string> = { credited_full: 'fully credited', short_paid_accepted: 'short-paid, accepted', withdrawn: 'withdrawn (parcel arrived)', rejected_final: 'rejected', written_off: 'written off' };

	let text = $state('');
	let saved = $state('');
	let ref = $state('');
	let busy = $state(false);
	let err = $state('');
	let copied = $state<'' | 'type' | 'text' | 'awb'>('');
	$effect.pre(() => {
		text = claim.description ?? '';
		saved = claim.description ?? '';
	});

	const st = $derived(claimStatus(claim.status));
	const vType = $derived(velocityDisputeType(claim.reason));
	const draft = $derived(claim.status === 'draft');
	// a customer return's claim is raised as a Velocity support ticket (panel disputes are for forward shipments only)
	const isRet = $derived(rto?.kind === 'customer_return');
	const ticket = $derived(claim.channel === 'support_ticket' && !isRet);
	// Shiprocket parcels are disputed in Shiprocket (Orders → ⋯ → Raise Dispute), within 72 h of delivery back
	const isSr = $derived(claim.courier === 'shiprocket' && !isRet);
	const srType = $derived(shiprocketDispute(claim.reason));
	const srDue = $derived(isSr ? shiprocketDeadline(rto?.rto_delivered_at) : null);
	const srLate = $derived(!!srDue && Date.parse(srDue) < Date.now());
	const byKind = (k: string) => media.find((m) => m.kind === k);
	const photos = $derived(['collage', 'front', 'back', 'label'].map((k) => [k, byKind(k)] as const).filter(([, m]) => !!m));
	const orderName = $derived(/^\d+[a-z]?(-\d+)*$/i.test(orderNo ?? '') ? `#Dropy-${orderNo}` : orderNo ?? '');

	async function copy(value: string, what: 'type' | 'text' | 'awb') {
		try {
			await navigator.clipboard.writeText(value);
			copied = what;
			setTimeout(() => copied === what && (copied = ''), 2500);
		} catch {
			err = 'Copy blocked by the browser: select the text and copy it by hand.';
		}
	}

	async function post(body: Record<string, unknown>) {
		busy = true;
		err = '';
		try {
			const r = await fetch(`/api/claim/${claim.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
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

	async function saveText() {
		if (await post({ action: 'save_text', description: text })) saved = text;
	}
	async function raise() {
		const b = await post({ action: 'raise', ticket_ref: ref, description: text });
		if (b?.event_id) onraised(b.event_id);
	}
	// A draft was never sent to the courier, so it can simply be discarded (Undo works for 10 minutes)
	const COURIER_STAGES = new Set(['in_flight', 'delayed', 'lost', 'awaiting_receipt', 'unknown_parcel']);
	const staleMdnd = $derived(draft && claim.reason === 'mdnd' && !!rto?.stage && !COURIER_STAGES.has(rto.stage));
	async function discard() {
		const b = await post({ action: 'withdraw', note: staleMdnd ? 'parcel arrived, not-received draft no longer applies' : 'draft not needed' });
		if (b?.event_id) onchanged?.(b.event_id, 'Draft claim discarded');
	}
</script>

{#if ticket}
<div class="card claim">
	<div class="head">
		<b>Courier ticket · {claim.reason === 'mdnd' ? 'Not received' : 'Lost or stuck'}</b>
		<span class="pill p-{st.tone}">{st.label}</span>
	</div>
	<p class="small muted meta">
		{inr(num(claim.claimed_amount))} (full order) ·
		{#if claim.raised_at}Raised {dateShort(claim.raised_at)}{/if}
		{#if claim.ticket_ref} · {#if claim.ticket_url}<a class="tref" href={claim.ticket_url} target="_blank" rel="noopener noreferrer">ticket {claim.ticket_ref} ↗</a>{:else}ticket {claim.ticket_ref}{/if}{/if}
	</p>
	{#if claim.status === 'closed' && claim.close_result}<p class="small muted tnote">Closed: {CLOSED[claim.close_result] ?? claim.close_result}{claim.closed_at ? `, ${dateShort(claim.closed_at)}` : ''}</p>
	{:else if !showFollow}<p class="small tnote">Follow up in the ticket. If the parcel turns up, scan it in as usual.</p>{/if}
	{#if showFollow}<FollowUpPanel {claim} rto={rto!} {followHours} {packingUrl} {mailThread} ondone={onchanged!} />{/if}
	{#if claim.description}
		<details>
			<summary class="small">Ticket text</summary>
			<pre class="tt">{claim.description}</pre>
			<button class="go" onclick={() => copy(claim.description ?? '', 'text')}>{copied === 'text' ? 'Copied ✓' : 'Copy text'}</button>
		</details>
	{/if}
	{#if err}<p class="err" role="alert">{err}</p>{/if}
</div>
{:else}
<div class="card claim">
	<div class="head">
		<b>{isRet ? 'Return claim' : rto?.kind === 'forward' ? 'Delivery claim' : 'RTO claim'} · {claimReasonLabel(claim.reason)}</b>
		<span class="pill p-{st.tone}">{st.label}</span>
	</div>
	<p class="small muted meta">
		{inr(num(claim.claimed_amount))} (full order) ·
		{#if claim.raised_at}Raised {dateShort(claim.raised_at)}, {istTime(claim.raised_at)}{claim.ticket_ref ? ` · ref ${claim.ticket_ref}` : ''}
		{:else if isSr}Made {dateShort(claim.created_at)}{srDue ? ` · Shiprocket window to ${dateShort(srDue)}, ${istTime(srDue)}` : ''}
		{:else}Made {dateShort(claim.created_at)}{claim.deadline_at ? ` · window to ${dateShort(claim.deadline_at)}` : ''}{/if}
	</p>
	{#if isSr && draft && srLate}<p class="small late">Shiprocket's 72-hour window has passed. Raise it anyway: their support can still accept it, and it is on record.</p>{/if}
	{#if claim.status === 'closed' && claim.close_result}<p class="small muted meta">Closed: {CLOSED[claim.close_result] ?? claim.close_result}{claim.closed_at ? `, ${dateShort(claim.closed_at)}` : ''}</p>{/if}
	{#if staleMdnd && onchanged}
		<div class="stale" role="status">
			<b>This parcel has arrived.</b> A "not received" (MDND) claim no longer applies.
			Discard this draft, then use <b>RTO claim</b> for damage, a wrong or missing item.
			<button class="go badb" disabled={busy} onclick={discard}>Discard this draft</button>
		</div>
	{/if}
	{#if showFollow}<FollowUpPanel {claim} rto={rto!} {followHours} {packingUrl} {mailThread} ondone={onchanged!} />{/if}

	<details open={draft}>
		<summary class="small">{draft ? `Raise it in ${isSr ? 'Shiprocket' : 'Velocity'}` : 'Remarks and evidence'}</summary>
		<ol class="steps">
			<li>
				<span class="n">1</span>
				<div class="sb">
					{#if isSr}
						<b>Open the order in Shiprocket</b>
						<div class="row">
							<a class="go dark" href={SHIPROCKET_APP} target="_blank" rel="noopener noreferrer">Open Shiprocket ↗</a>
							{#if rto?.forward_awb}<button class="go" onclick={() => copy(rto?.forward_awb ?? '', 'awb')}>{copied === 'awb' ? 'Copied ✓' : `Copy AWB ${rto.forward_awb}`}</button>{/if}
						</div>
						<span class="small muted">Orders → search the AWB → ⋯ More → Raise Dispute</span>
					{:else if isRet}
						<b>Open a Velocity support ticket</b>
						<div class="row"><a class="go dark" href={FRESHDESK_NEW} target="_blank" rel="noopener noreferrer">Open Velocity support ↗</a><span class="small muted">AWBs: the return AWB · Ticket Type: Return</span></div>
					{:else}
					<b>Open the order in Velocity</b>
					<div class="row"><a class="go dark" href={velocityOrderUrl(orderNo)} target="_blank" rel="noopener noreferrer">Open {orderName} ↗</a><span class="small muted">then Order Details → Dispute tab</span></div>
					{/if}
				</div>
			</li>
			<li>
				<span class="n">2</span>
				<div class="sb">
					<b>{isRet ? 'Say what was inside' : 'Choose this dispute type'}</b>
					{#if isSr}
						{#if srType}
							<div class="row"><span class="vt">{srType.concern}</span></div>
							{#if srType.pick}<span class="small">Then in the reason dropdown: <b>{srType.pick}</b></span>{:else}<span class="small muted">No proof upload needed for this one: submit it.</span>{/if}
						{:else}<span class="small muted">No dispute option for this reason in Shiprocket: Help &amp; Support → new ticket.</span>{/if}
						<span class="small muted">Shiprocket allows 2 disputes per shipment.</span>
					{:else if isRet}
						<span class="small muted">Velocity's dispute tab is for forward shipments only, so a return goes as a ticket. Start the description with: <b>{vType ?? 'Return problem'}</b></span>
					{:else if vType}
						<div class="row"><span class="vt">{vType}</span><button class="go" onclick={() => copy(vType, 'type')}>{copied === 'type' ? 'Copied ✓' : 'Copy'}</button></div>
					{:else}<span class="small muted">No panel type for this reason: use a support ticket.</span>{/if}
				</div>
			</li>
			<li>
				<span class="n">3</span>
				<div class="sb">
					<label for="rm-{claim.id}"><b>Paste the remarks</b></label>
					{#if !claim.description && !text}<span class="small muted">No draft text (this claim was made before DRC wrote remarks).</span>{/if}
					{#if isSr && text.length > 255}<span class="small late">Shiprocket keeps only 255 characters ({text.length} now): shorten it before copying.</span>{/if}
					<textarea id="rm-{claim.id}" rows="8" bind:value={text}></textarea>
					<div class="row">
						<button class="go accb" disabled={!text.trim()} onclick={() => copy(text, 'text')}>{copied === 'text' ? 'Copied ✓' : 'Copy remarks'}</button>
						{#if text !== saved}<button class="go" disabled={busy || !text.trim()} onclick={saveText}>Save edit</button>{:else}<span class="small muted">Editable before copying</span>{/if}
					</div>
				</div>
			</li>
			<li>
				<span class="n">4</span>
				<div class="sb">
					<b>Attach the evidence</b>
					{#if isSr && srType?.pick}
						<span class="small muted">Shiprocket scores the proofs (more points, faster result):</span>
						<ul class="srp">
							<li><b>Unboxing video</b> +50 · MP4/MOV, max 25 MB</li>
							<li><b>Package image with readable AWB</b> +15 · the full-size label photo{photos.some(([k]) => k === 'label') ? '' : ' (this claim has only the collage)'}</li>
							<li><b>Negative remarks on POD</b> +25 · only if the delivery slip was signed with a remark</li>
							<li><b>Additional proofs</b> +10 · a pre-ship packing photo</li>
						</ul>
					{/if}
					<div class="files">
						{#if folderId}<div><span>Claim folder in Drive<small class="muted">anyone with the link can view</small></span><a href={driveFolderUrl(folderId)} target="_blank" rel="noopener noreferrer">Open folder</a></div>{/if}
						{#if photos.length}<div><span>{photos.some(([k]) => k === 'collage') ? (photos.some(([k]) => k === 'label') ? 'Photo collage + label (full size)' : 'Photo collage') : 'Front, back, label photos'}<small class="muted">download to attach</small></span><span class="links">{#each photos as [k, m] (k)}<a href={driveFileUrl(m!.drive_file_id)} target="_blank" rel="noopener noreferrer">{k}</a>{/each}</span></div>{/if}
						{#if byKind('unboxing_video')}<div><span>Unboxing video<small class="muted">link is in the remarks</small></span><a href={driveFileUrl(byKind('unboxing_video')!.drive_file_id)} target="_blank" rel="noopener noreferrer">Open</a></div>{/if}
						{#if packingUrl}<div><span>Packing video<small class="muted">from DROPPY-Log{byKind('packing_shortcut') ? ', shortcut in the folder' : ''}</small></span><a href={packingUrl} target="_blank" rel="noopener noreferrer">Open</a></div>{/if}
						{#if !folderId && !media.length}<span class="small muted">No media recorded in DRC for this claim.</span>{/if}
					</div>
				</div>
			</li>
			{#if draft}
				<li>
					<span class="n">5</span>
					<div class="sb">
						<b>Mark as raised</b>
						<div class="row">
							<label class="sr" for="ref-{claim.id}">Dispute or ticket ref</label>
							<input id="ref-{claim.id}" bind:value={ref} maxlength="80" placeholder="Ticket no. (optional)" />
							<button class="go accb" disabled={busy} onclick={raise}>✓ Mark raised</button>
						</div>
						{#if onchanged && !staleMdnd}<button class="lnk" disabled={busy} onclick={discard}>Not needed? Discard this draft</button>{/if}
					</div>
				</li>
			{/if}
		</ol>
	</details>
	{#if err}<p class="err" role="alert">{err}</p>{/if}
</div>
{/if}

<style>
	.claim { border-color: var(--bad); }
	/* <details> content does not inherit box-sizing in Chromium (shadow slot), so set it here */
	.claim :global(*) { box-sizing: border-box; }
	.head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
	.meta { margin: 4px 0 6px; }
	summary { cursor: pointer; color: var(--acc); font-weight: 700; padding: 4px 0; }
	.steps { list-style: none; margin: 4px 0 0; padding: 0; }
	.steps li { display: flex; gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); }
	.n { width: 26px; height: 26px; flex: none; border-radius: 50%; background: var(--ink); color: var(--bg); display: grid; place-items: center; font-size: 12.5px; font-weight: 700; }
	.sb { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; font-size: 14px; }
	.row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.go { min-height: 42px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface); font-weight: 700; font-size: 13.5px; cursor: pointer; display: inline-flex; align-items: center; }
	.go:disabled { opacity: 0.55; cursor: default; }
	.dark { background: var(--ink); border-color: var(--ink); color: var(--bg); }
	.accb { background: var(--acc); border-color: var(--acc); color: #fff; }
	.srp { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.6; }
	.late { margin: 0 0 6px; color: var(--bad); font-weight: 600; }
	.badb { background: var(--bad); border-color: var(--bad); color: #fff; align-self: flex-start; }
	.stale { display: flex; flex-direction: column; gap: 8px; margin: 2px 0 8px; padding: 12px; border-radius: 12px; background: var(--bad-soft); font-size: 13.5px; line-height: 1.45; }
	.lnk { align-self: flex-start; background: none; border: 0; padding: 2px 0; color: var(--muted); font-size: 12.5px; text-decoration: underline; cursor: pointer; }
	.lnk:disabled { opacity: 0.55; cursor: default; }
	.vt { padding: 9px 12px; border-radius: 12px; background: var(--sunk); font-weight: 700; }
	textarea { width: 100%; border-radius: 12px; border: 1px solid var(--line); background: var(--bg); padding: 10px 12px; font-size: 13.5px; line-height: 1.5; resize: vertical; }
	.files { display: flex; flex-direction: column; }
	.files > div { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 0; }
	.files span { display: flex; flex-direction: column; font-weight: 600; font-size: 13.5px; }
	.files small { font-weight: 500; font-size: 12px; }
	.files a { color: var(--acc); font-weight: 600; font-size: 13.5px; }
	.files .links { flex-direction: row; gap: 10px; }
	.files .links a { text-transform: capitalize; }
	input { height: 42px; flex: 1; min-width: 140px; border-radius: 12px; border: 1px solid var(--line); background: var(--bg); padding: 0 12px; font-size: 14px; }
	.sr { position: absolute; left: -9999px; }
	.tref { color: var(--acc); font-weight: 700; }
	.tnote { margin: 0 0 4px; }
	.tt { white-space: pre-wrap; font: inherit; font-size: 13px; line-height: 1.5; background: var(--sunk); border-radius: 12px; padding: 10px 12px; margin: 6px 0 8px; max-height: 320px; overflow: auto; }
	.err { color: var(--bad); font-weight: 600; font-size: 13px; margin: 6px 0 0; }
</style>
