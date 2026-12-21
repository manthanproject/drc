// The Apps Script relay's draft half (apps-script/mail-relay/Code.gs), run in Node with Google's objects faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

type Call = { url: string; opts: Record<string, unknown> };

function load(over: Record<string, unknown> = {}) {
	const calls: Call[] = [];
	const made: unknown[] = [];
	const removed: string[] = [];
	const ctx: Record<string, unknown> = {
		console: { log() {} },
		Utilities: {
			newBlob: (s: string) => ({ getBytes: () => [...Buffer.from(s, 'utf8')] }),
			base64Encode: (b: number[]) => Buffer.from(b).toString('base64'),
			base64EncodeWebSafe: (b: number[]) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
		},
		PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => ({ DRC_MAIL_TOKEN: 'tok' } as Record<string, string>)[k] ?? null }) },
		GmailApp: {
			getMessageById: (id: string) => ({ getHeader: (h: string) => ({ 'Message-ID': `<${id}@mail.gmail.com>`, References: '<first@x>' } as Record<string, string>)[h] ?? '' }),
			getAliases: () => ['support@dropy.in']
		},
		Gmail: {
			Users: {
				Drafts: {
					create: (res: { message: { raw: string; threadId?: string } }) => {
						if (res.message.threadId === 'bad') throw new Error('Invalid thread_id value');
						made.push(res);
						return { id: 'r-' + made.length, message: { id: 'm-' + made.length, threadId: res.message.threadId ?? 'new-' + made.length } };
					},
					remove: (_me: string, id: string) => {
						if (id === 'r-gone') throw new Error('API call to gmail.users.drafts.delete failed with error: Requested entity was not found.');
						removed.push(id);
					},
					list: () => ({})
				}
			}
		},
		UrlFetchApp: {
			fetch: (url: string, opts: Record<string, unknown>) => {
				calls.push({ url, opts });
				const body = opts.method === 'get' ? JSON.stringify(over.work ?? { create: [], remove: [] }) : '{"ok":true}';
				return { getResponseCode: () => 200, getContentText: () => body };
			}
		},
		LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
		...over
	};
	vm.createContext(ctx);
	vm.runInContext(readFileSync('apps-script/mail-relay/Code.gs', 'utf8'), ctx);
	return { ctx: ctx as Record<string, (...a: unknown[]) => unknown>, calls, made, removed };
}

// objects made inside the vm have another Object prototype: compare as plain JSON
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
const decode = (raw: string) => Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
function parse(raw: string) {
	const text = decode(raw);
	const [head, body] = text.split('\r\n\r\n');
	const h: Record<string, string> = {};
	for (const l of head.split('\r\n')) { const i = l.indexOf(': '); h[l.slice(0, i)] = l.slice(i + 2); }
	return { h, body: Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'), text };
}

test('a reply draft: from support@, threaded, UTF-8 subject and body', () => {
	const { ctx } = load();
	const raw = ctx.mime_(
		{ to: 'support@shiprocket.com', subject: 'Re: Ticket 10621980 — wrong product ₹1,999', body: 'Hi Team,\n1) Unboxing video: https://drive.google.com/x\n\nTeam Dropy | Dropy.in | support@dropy.in' },
		{ messageId: '<abc@mail.gmail.com>', references: '<first@x>' }
	) as string;
	assert.doesNotMatch(raw, /[+/]/, 'base64url, no + or /');
	const m = parse(raw);
	assert.equal(m.h.From, 'Dropy Support Team <support@dropy.in>');
	assert.equal(m.h.To, 'support@shiprocket.com');
	assert.match(m.h.Subject, /^=\?UTF-8\?B\?.+\?=$/);
	assert.equal(Buffer.from(m.h.Subject.slice(10, -2), 'base64').toString('utf8'), 'Re: Ticket 10621980 — wrong product ₹1,999');
	assert.equal(m.h['In-Reply-To'], '<abc@mail.gmail.com>');
	assert.equal(m.h.References, '<first@x> <abc@mail.gmail.com>');
	assert.equal(m.h['Content-Type'], 'text/plain; charset=UTF-8');
	assert.equal(m.body, 'Hi Team,\r\n1) Unboxing video: https://drive.google.com/x\r\n\r\nTeam Dropy | Dropy.in | support@dropy.in');
	for (const line of m.text.split('\r\n')) assert.ok(line.length <= 998, 'no over-long lines');
});

test('a new email (Shiprocket new ticket): plain ASCII subject, no threading headers', () => {
	const { ctx } = load();
	const m = parse(ctx.mime_({ to: 'support@shiprocket.com', subject: 'Wrong product in RTO - AWB 1535 (#Dropy-3286L)', body: 'Hi' }, null) as string);
	assert.equal(m.h.Subject, 'Wrong product in RTO - AWB 1535 (#Dropy-3286L)');
	assert.equal(m.h['In-Reply-To'], undefined);
	assert.equal(m.h.References, undefined);
});

test('a subject cannot inject headers', () => {
	const { ctx } = load();
	const m = parse(ctx.mime_({ to: 'a@b.c', subject: 'Hi\r\nBcc: x@evil.com', body: 'b' }, null) as string);
	assert.equal(m.h.Bcc, undefined);
	assert.equal(m.h.Subject, 'Hi Bcc: x@evil.com');
});

test('drafts_: makes, removes, reports back — a failure does not stop the rest', () => {
	const work = {
		create: [
			{ id: 'd1', thread_id: 't1', reply_to: 'g1', to: 'support.shipping@velocity.in', subject: 'Re: 133309', body: 'Hi' },
			{ id: 'd2', thread_id: 'bad', reply_to: 'g2', to: 'a@b.c', subject: 's', body: 'b' },
			{ id: 'd3', thread_id: null, reply_to: null, to: 'support@shiprocket.com', subject: 'New', body: 'b' }
		],
		remove: [{ id: 'x1', gmail_draft_id: 'r-9' }, { id: 'x2', gmail_draft_id: 'r-gone' }, { id: 'x3', gmail_draft_id: null }]
	};
	const { ctx, calls, made, removed } = load({ work });
	const r = plain(ctx.drafts_());
	assert.deepEqual(r, { created: 2, removed: 3, failed: 1 });
	assert.equal(made.length, 2);
	assert.equal((made[0] as { message: { threadId: string } }).message.threadId, 't1');
	assert.equal((made[1] as { message: { threadId?: string } }).message.threadId, undefined, 'new email has no thread');
	assert.deepEqual(removed, ['r-9']);
	assert.equal(calls.length, 2);
	assert.equal(calls[0].url, 'https://drc-orcin.vercel.app/api/mail/drafts');
	assert.deepEqual(plain(calls[0].opts.headers), { 'x-drc-mail-token': 'tok' });
	const back = JSON.parse(calls[1].opts.payload as string);
	assert.deepEqual(back.created, [
		{ id: 'd1', draft_id: 'r-1', message_id: 'm-1', thread_id: 't1' },
		{ id: 'd3', draft_id: 'r-2', message_id: 'm-2', thread_id: 'new-2' }
	]);
	assert.deepEqual(back.removed, ['x1', 'x2', 'x3']);
	assert.equal(back.failed.length, 1);
	assert.equal(back.failed[0].id, 'd2');
	assert.match(back.failed[0].error, /thread/);
});

test('drafts_: nothing to do → no report call', () => {
	const { ctx, calls } = load();
	assert.deepEqual(plain(ctx.drafts_()), { created: 0, removed: 0, failed: 0 });
	assert.equal(calls.length, 1);
});

test('relay(): a draft error never stops the mail relay', () => {
	const { ctx } = load({
		UrlFetchApp: { fetch: () => ({ getResponseCode: () => 500, getContentText: () => 'boom' }) }
	});
	ctx.pump_ = () => ({ read: 0, saved: 0, done: true });
	assert.doesNotThrow(() => ctx.relay());
});
