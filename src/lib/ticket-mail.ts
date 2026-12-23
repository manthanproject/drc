// Courier ticket emails (0028): read what Velocity / Shiprocket wrote on a ticket. Pure, tested.
// Velocity mails come from support.shipping@velocity.in (Freshdesk, hidden tag `fd_tkt_identifier` = "128281:3889684"),
// Shiprocket from support@shiprocket.com (hidden tag data-ticket-id="NA-ID:[#10296299#]"). Formats seen 9 Dec 2026.

const HOUR = 3_600_000;

export type MailKind = 'ack' | 'in_progress' | 'needs_reply' | 'rejected' | 'approved' | 'closed' | 'update' | 'ours';
export type RowTone = 'bad' | 'ok' | 'warn' | 'mute';

export interface AwbRow {
	awb: string;
	status: string;
	tone: RowTone;
}

/** What the Apps Script relay posts for one Gmail message. */
export interface RawMail {
	id: string;
	thread_id: string;
	date: string; // ISO
	from: string;
	to?: string;
	subject?: string;
	text?: string;
	html?: string;
}

export interface MailRow {
	gmail_id: string;
	thread_id: string;
	courier: 'velocity' | 'shiprocket';
	ticket_no: string | null;
	/** set by adoptThreadMail: the courier's own ticket no. on a reply filed under the DRC ticket (Shiprocket's new
	 *  ticket after the old one closed, Velocity's [#1333xx]) — the number to quote back to them */
	via_ticket?: string | null;
	direction: 'in' | 'out';
	sender: string | null;
	subject: string | null;
	received_at: string;
	body: string;
	kind: MailKind;
	awb_rows: AwbRow[];
	/** every AWB-like code in the mail, quoted history included */
	awbs: string[];
	reply_by: string | null;
	seen_at?: string | null;
}

/** AWB-like codes: 8–20 letters/digits with 6+ digits ('7D144207421', '153508464163655', 'VELR1306032483'). */
export function awbsIn(...parts: (string | null | undefined)[]): string[] {
	const out = new Set<string>();
	for (const p of parts) for (const m of String(p ?? '').matchAll(/\b[A-Z0-9]{8,20}\b/gi)) {
		const t = m[0].toUpperCase();
		if ((t.match(/\d/g) ?? []).length >= 6 && !/^20\d{6}$/.test(t)) out.add(t);
		if (out.size >= 40) break;
	}
	return [...out];
}

const courierOf = (s: string) => (/velocity\.in/i.test(s) ? 'velocity' : /shiprocket\.(com|in)/i.test(s) ? 'shiprocket' : null);

/** Hidden Freshdesk / Shiprocket tag first, then the subject, then "ticket 10296299" in the text. Digits only. */
export function ticketNoOf(m: Pick<RawMail, 'html' | 'subject' | 'text'>): string | null {
	const html = m.html ?? '';
	const tag = html.match(/fd_tkt_identifier[^>]*>\s*(\d{4,12}):/) ?? html.match(/NA-ID:\[#(\d{4,12})#\]/);
	if (tag) return tag[1];
	const subj = (m.subject ?? '').match(/\[#(\d{4,12})\]/);
	if (subj) return subj[1];
	const txt = (m.text ?? '').match(/\bticket(?:\s+with)?\s+(?:ID\s+)?[*#]*(\d{6,10})\b/i);
	return txt ? txt[1] : null;
}

/** One line, single spaces. Gmail's getPlainBody() hard-wraps HTML-only mails (all of Shiprocket's), so any phrase can be
 *  split over two lines ("unable to\nescalate this concern"): every wording check reads the text through this. */
export const flat = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Undo that hard wrap but keep real line breaks: a long line that does not end a sentence, followed by a line that is not blank, a list item or a bullet. */
export const unwrap = (s: string) => String(s ?? '').replace(/([^\n]{44,}[^\n.!?:])\n(?=[^\n\s])(?!\s*(?:\d[).]|[-*•]))/g, '$1 ');

/** The reply only: cut the quoted history ("On Sat, 5 Dec … wrote:", "> …"), squeeze spaces, at most 3,000 chars. */
export function replyText(text: string): string {
	let s = String(text ?? '').replace(/\r/g, '');
	const cuts = [/\n\s*On\s*\n/, /\n\s*On [^\n]{0,160}wrote:/, /\n>\s?/, /-----Original Message-----/i, /\n\s*From: [^\n]+\n\s*Sent: /];
	let end = s.length;
	for (const re of cuts) {
		const m = re.exec(s);
		if (m && m.index > 20 && m.index < end) end = m.index;
	}
	s = s.slice(0, end);
	return s
		.replace(/[*]{1,2}/g, '')
		.replace(/[ \t ]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim()
		.slice(0, 3000);
}

const decode = (s: string) =>
	s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
		.replace(/\s+/g, ' ').trim();

/** "has not been approved", "beyond the stipulated TAT", "after the escalation window": a no, even with "approved" in it. */
const NO = /\b(?:not|never)\s+(?:been\s+|be\s+)?approved\b|cannot be approved|unable to approve|beyond (?:the )?(?:\w+ )?(?:tat|timeline|window)|after the [\w'\- ]{0,30}escalation window/i;
/** Scan names, not decisions: "RTO Approved" is a courier scan. */
const scanNames = (t: string) => t.replace(/[“"']?\brto approved\b[”"']?/gi, ' ');

export function rowTone(status: string): RowTone {
	const s = scanNames(status);
	if (NO.test(s) || /reject|beyond tat|declined|not possible|raised after 48|unable/i.test(s)) return 'bad';
	if (/approv|credit|settle|refund|accepted|paid|in your favou?r|completed its \d+-day lifecycle|closed as per the (?:shipment )?lifecycle/i.test(s)) return 'ok';
	if (/progress|raised with|investigat|pending|review|escalat|exception/i.test(status)) return 'warn';
	return 'mute';
}

/** Velocity's per-AWB table: rows whose first cell is an AWB. */
export function awbRows(html: string): AwbRow[] {
	const out: AwbRow[] = [];
	const seen = new Set<string>();
	for (const tr of String(html ?? '').match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
		const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => decode(c[1]));
		if (cells.length < 2) continue;
		const awb = cells[0].replace(/\s+/g, '');
		if (!/^[A-Z0-9]{8,20}$/i.test(awb) || !/\d{6}/.test(awb) || seen.has(awb.toUpperCase())) continue;
		const status = cells.slice(1).filter(Boolean).join(' · ').slice(0, 200);
		seen.add(awb.toUpperCase());
		out.push({ awb: awb.toUpperCase(), status, tone: rowTone(status) });
	}
	return out;
}

/** Velocity's plain-text updates: "AWB: 7D144184948 – The claim has not been approved … AWB: 1538… – under investigation". */
export function awbTextRows(text: string): AwbRow[] {
	const out: AwbRow[] = [];
	const seen = new Set<string>();
	const re = /\bAWB(?: No\.?)?:?\s*([A-Z0-9]{8,20})\s*[–—-]\s*([\s\S]*?)(?=\bAWB(?: No\.?)?:?\s*[A-Z0-9]{8,20}\s*[–—-]|\n\s*\n|$)/gi;
	for (const m of String(text ?? '').matchAll(re)) {
		const awb = m[1].toUpperCase();
		if (!/\d{6}/.test(awb) || seen.has(awb)) continue;
		const status = m[2].replace(/\s+/g, ' ').trim().slice(0, 200);
		if (!status) continue;
		seen.add(awb);
		out.push({ awb, status, tone: rowTone(status) });
	}
	return out;
}

/** What the courier's reply means for us. A request for details comes first; then row-level results win over wording. */
export function kindOf(body: string, rows: AwbRow[]): MailKind {
	const t = scanNames(flat(body).toLowerCase());
	// auto-replies and the "how did we do?" survey sent when a ticket closes: nothing to read or answer
	if (/non-working hours|we have received your (email|request)|ticket with id \d+ has been created|we hope we were able to help you|love to hear your thoughts on your experience/.test(t)) return 'ack';
	if (/not received a response|proceeding to close|closed due to no response|close this ticket as we/.test(t)) return 'closed';
	// a request for proof beats any table: the ticket closes if nobody answers
	if (/awaiting your response|request you to (kindly )?(re-?)?share|kindly (re-?)?share|share the (below|required|requested) details|provide the necessary information/.test(t)) return 'needs_reply';
	if (rows.length) {
		const tones = new Set(rows.map((r) => r.tone));
		if (tones.size === 1 && tones.has('bad')) return 'rejected';
		if (tones.size === 1 && tones.has('ok')) return 'approved';
		if (tones.has('warn')) return 'in_progress';
		return 'update';
	}
	if (NO.test(t) || /\brejected\b|beyond tat|\bdeclined\b|unable to (pursue|reopen|proceed)|(we are|we're) unable to assist (you )?further|not be able to process the claim|unable to escalate (this|the) concern|raised after 48 hours/.test(t)) return 'rejected';
	if (/\bapproved\b|credit note (has been|will be|is) (issued|raised|processed)|will be credited|has been settled|\b(?:closed|closure) in your favou?r/.test(t)) return 'approved';
	if (/in progress|being raised with|escalated (this|the)|7-10 working days|kindly allow us|re-escalated/.test(t)) return 'in_progress';
	return 'update';
}

/** The courier's deadline for us: "reopen the ticket within 48 hours", "share … within the next 24 hours". */
export function replyByOf(body: string, kind: MailKind, receivedAt: string): string | null {
	const at = Date.parse(receivedAt);
	if (Number.isNaN(at)) return null;
	body = flat(body);
	const reopen = body.match(/reopen the ticket within (\d{1,3}) hours/i);
	if (reopen) return new Date(at + Number(reopen[1]) * HOUR).toISOString();
	if (kind === 'needs_reply') {
		const h = body.match(/within (?:the )?(?:next )?(\d{1,3}) ?hours/i);
		return new Date(at + (h ? Number(h[1]) : 24) * HOUR).toISOString();
	}
	return null;
}

const SURVEY = /opinion matters|rate my assistance|hope we were able to help you|satisfaction survey/i;

/** One Gmail message → one ticket_mail row. Null = not a courier ticket mail (or a survey). */
export function parseMail(m: RawMail): MailRow | null {
	const from = String(m.from ?? '');
	const out = /@dropy\.in/i.test(from);
	const courier = out ? courierOf(String(m.to ?? '')) : courierOf(from);
	if (!courier || !m.id || !m.thread_id || Number.isNaN(Date.parse(m.date))) return null;
	if (!out && (SURVEY.test(m.subject ?? '') || SURVEY.test(flat((m.text ?? '').slice(0, 900))))) return null;
	const body = replyText(m.text ?? decode(m.html ?? ''));
	let rows = out ? [] : awbRows(m.html ?? '');
	if (!out && !rows.length) rows = awbTextRows(body);
	const kind: MailKind = out ? 'ours' : kindOf(body, rows);
	const received = new Date(Date.parse(m.date)).toISOString();
	const ticketNo = ticketNoOf(m);
	return {
		gmail_id: String(m.id),
		thread_id: String(m.thread_id),
		courier,
		ticket_no: ticketNo,
		direction: out ? 'out' : 'in',
		sender: (from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] ?? from).trim().slice(0, 120) || null,
		subject: (m.subject ?? '').slice(0, 300) || null,
		received_at: received,
		body,
		kind,
		awb_rows: rows,
		awbs: awbsIn(m.subject, m.text, rows.map((r) => r.awb).join(' ')).filter((a) => a !== ticketNo),
		reply_by: out ? null : replyByOf(body, kind, received)
	};
}

// ---------- where a ticket stands, from its emails ----------

export interface TicketMailState {
	messages: MailRow[]; // newest first
	lastIn: MailRow | null; // newest courier message that is not an auto-acknowledgement
	answered: boolean; // we wrote after it
	needsReply: boolean; // the courier asked for something / closed it / rejected with a reopen window, and we have not answered
	replyBy: number | null;
	unseen: number;
	awbStatus: Record<string, AwbRow & { at: string }>;
}

export function mailState(rows: MailRow[], now: number): TicketMailState {
	const messages = [...rows].sort((a, b) => b.received_at.localeCompare(a.received_at));
	const inbound = messages.filter((r) => r.direction === 'in' && r.kind !== 'ack');
	const lastIn = inbound[0] ?? null;
	const lastOut = messages.find((r) => r.direction === 'out') ?? null;
	const answered = !!(lastIn && lastOut && lastOut.received_at > lastIn.received_at);
	const by = lastIn?.reply_by ? Date.parse(lastIn.reply_by) : null;
	const needsReply =
		!!lastIn && !answered &&
		(lastIn.kind === 'needs_reply' || lastIn.kind === 'closed' || (lastIn.kind === 'rejected' && by !== null && by > now));
	const awbStatus: TicketMailState['awbStatus'] = {};
	for (const r of inbound) for (const a of r.awb_rows ?? []) if (!awbStatus[a.awb]) awbStatus[a.awb] = { ...a, at: r.received_at };
	return {
		messages,
		lastIn,
		answered,
		needsReply,
		replyBy: needsReply ? by : null,
		unseen: inbound.filter((r) => !r.seen_at && !(lastOut && lastOut.received_at > r.received_at)).length, // answered = read
		awbStatus
	};
}

export const KIND_LABEL: Record<MailKind, { label: string; tone: 'ok' | 'warn' | 'bad' | 'mute' | 'acc' }> = {
	ack: { label: 'Auto reply', tone: 'mute' },
	in_progress: { label: 'In progress', tone: 'warn' },
	needs_reply: { label: 'Needs your reply', tone: 'bad' },
	rejected: { label: 'Rejected', tone: 'bad' },
	approved: { label: 'Approved', tone: 'ok' },
	closed: { label: 'Closed by courier', tone: 'bad' },
	update: { label: 'Update', tone: 'acc' },
	ours: { label: 'Our reply', tone: 'mute' }
};

/**
 * Velocity answers a mail sent to support@dropy.in under a NEW ticket no. in the same Gmail thread
 * ("Re: [#133343] Re: Return not delivered …" on ticket 121174). Those replies belong to the DRC ticket the thread is
 * about: each row of `threadRows` that is not on a DRC ticket itself, in a thread that holds exactly one DRC ticket
 * (same courier), comes back with that ticket's no. `rows` = the mail already found by ticket no.
 */
export function adoptThreadMail(rows: MailRow[], threadRows: MailRow[], known: Set<string>): MailRow[] {
	const have = new Set(rows.map((r) => r.gmail_id));
	const tickets = new Map<string, Set<string>>(); // courier|thread → DRC ticket nos in it
	for (const r of [...rows, ...threadRows])
		if (r.ticket_no && known.has(r.ticket_no)) {
			const k = `${r.courier}|${r.thread_id}`;
			tickets.set(k, (tickets.get(k) ?? new Set()).add(r.ticket_no));
		}
	const out: MailRow[] = [];
	for (const r of threadRows) {
		if (have.has(r.gmail_id) || (r.ticket_no && known.has(r.ticket_no))) continue;
		const nos = tickets.get(`${r.courier}|${r.thread_id}`);
		if (nos?.size !== 1) continue;
		have.add(r.gmail_id);
		out.push({ ...r, ticket_no: [...nos][0], via_ticket: r.ticket_no });
	}
	return out;
}

/** digits of a ticket ref: '#128281' → '128281'. */
export const ticketNoOfRef = (ref: string | null | undefined) => String(ref ?? '').replace(/^#\s*/, '').trim();

/** Gmail link for a thread in admin@dropy.in. */
export const gmailLink = (threadId: string) => `https://mail.google.com/mail/?authuser=admin@dropy.in#all/${threadId}`;

/** For each claim, the Gmail thread to open: the newest email on its ticket no., else the newest courier email that
 *  names the parcel's AWB (same courier). Claims with neither are left out. */
export function claimThreads(
	claims: { id: string; courier?: string | null; ticket_ref?: string | null }[],
	rows: { courier: string; ticket_no: string | null; thread_id: string; received_at: string; awbs?: string[] | null }[],
	awb: string | null
): Record<string, string> {
	const newest = [...rows].sort((a, b) => b.received_at.localeCompare(a.received_at));
	const out: Record<string, string> = {};
	for (const c of claims) {
		const no = ticketNoOfRef(c.ticket_ref);
		const hit =
			(no ? newest.find((m) => m.courier === c.courier && m.ticket_no === no) : undefined) ??
			(awb ? newest.find((m) => m.courier === c.courier && (m.awbs ?? []).includes(awb)) : undefined);
		if (hit) out[c.id] = hit.thread_id;
	}
	return out;
}
