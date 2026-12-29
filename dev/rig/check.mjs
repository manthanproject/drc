// End to end on the rig: runs the real Apps Script relay (Code.gs) against local DRC with Gmail faked.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const BASE = 'http://127.0.0.1:5173';
const cookie = `drc_session=${readFileSync(`${process.env.DRC_RIG_DIR ?? '/tmp/drc-rig'}/cookie.txt`, 'utf8').trim()}`;
const drafts = {};
let n = 0;
const ctx = {
	console: { log() {} },
	Utilities: {
		newBlob: (s) => ({ getBytes: () => [...Buffer.from(s, 'utf8')] }),
		base64Encode: (b) => Buffer.from(b).toString('base64'),
		base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
	},
	PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ DRC_MAIL_TOKEN: 'tok', DRC_URL: BASE })[k] ?? null }) },
	GmailApp: { getMessageById: (id) => ({ getHeader: (h) => (h === 'Message-ID' ? `<${id}@mail>` : '') }), getAliases: () => ['support@dropy.in'] },
	Gmail: { Users: { Drafts: {
		create: (r) => { const id = `r-${++n}`; const t = Buffer.from(r.message.raw, 'base64url').toString('utf8'); const [h, b] = t.split('\r\n\r\n'); drafts[id] = { thread: r.message.threadId ?? null, head: h, body: Buffer.from(b, 'base64').toString('utf8') }; return { id, message: { id: `m-${n}`, threadId: r.message.threadId ?? `new-${n}` } }; },
		remove: (_me, id) => { if (!drafts[id]) throw new Error('Requested entity was not found.'); delete drafts[id]; }
	} } },
	UrlFetchApp: { fetch: (url, o) => {
		const a = ['-s', '-w', '\n%{http_code}', '-X', o.method.toUpperCase(), '-H', 'x-drc-mail-token: tok', url];
		if (o.payload) a.push('-H', 'content-type: application/json', '--data-binary', o.payload);
		const out = execFileSync('curl', a, { encoding: 'utf8' }); const i = out.lastIndexOf('\n');
		return { getResponseCode: () => Number(out.slice(i + 1)), getContentText: () => out.slice(0, i) };
	} }
};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../../apps-script/mail-relay/Code.gs', import.meta.url), 'utf8'), ctx);
const relay = () => JSON.parse(JSON.stringify(ctx.drafts_()));
const post = async (path, body) => { const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: JSON.stringify(body) }); assert.equal(r.status, 200, `${path} → ${r.status}`); return r.json(); };
const find = (re) => Object.entries(drafts).find(([, d]) => re.test(d.body));
const ok = (m) => console.log('ok ', m);

assert.deepEqual(relay(), { created: 3, removed: 0, failed: 0 }); ok('3 drafts on the first run');
assert.match(find(/9002/)[1].body, /in our favour/); ok('9002: follow-up past 60 days asks to close in our favour');
assert.match(find(/9003B/)[1].body, /not raised late[\s\S]*46 hours later/); ok('9003B: push-back with the real hours');
assert.equal(find(/9004C/)[1].thread, null); assert.match(find(/9004C/)[1].head, /earlier ticket 90000004/); ok('9004C: a new email naming the old ticket');
assert.ok(!find(/9005/) && !find(/9006D/)); ok('9005 (answered in the same thread) and 9006D (AWB unreadable twice): nothing drafted');
for (const d of Object.values(drafts)) assert.match(d.head, /^From: Dropy Support Team <support@dropy\.in>/m); ok('every draft is from support@dropy.in');
assert.deepEqual(relay(), { created: 0, removed: 0, failed: 0 }); ok('a second run makes nothing twice');
await post('/api/tickets/pod', { claim_ids: ['00000000-0000-0000-0000-0000000000c1'], answer: 'none' });
assert.equal(relay().created, 1); assert.match(find(/9001A/)[1].body, /VID9001[\s\S]*COL9001|COL9001[\s\S]*VID9001/); ok('9001A: drafted after the one-tap POD answer');
const html = await (await fetch(`${BASE}/tickets`, { headers: { cookie } })).text();
assert.match(html, /Draft ready/); ok('Tickets page shows "Draft ready"');
const claimsPage = await (await fetch(`${BASE}/claims`, { headers: { cookie } })).text();
assert.match(claimsPage, /#9009\b/); assert.doesNotMatch(claimsPage, /#9008\b|#9010\b/); ok('Claims page: a parcel the courier already paid is not listed again');
const paid = await post('/api/tickets/check', { text: '9008 9009', courier: 'velocity', ticket_ref: '900123' });
assert.deepEqual(paid.rows.map((r) => [r.label, r.ok]), [['#9008', false], ['#9009', true]]); assert.match(paid.rows[0].what, /Already paid/); ok('New ticket: a paid parcel is left out');
assert.equal((await fetch(`${BASE}/api/mail/drafts`)).status, 401); ok('no token, no drafts');

// ---- 29 Dec: remarks that fit Shiprocket's box, files for the courier's form, no ticket number yet ----
const id = (x) => `00000000-0000-0000-0000-0000000000${x}`;
const row = async (table, q) => (await (await fetch(`http://127.0.0.1:3001/${table}?${q}`)).json())[0];
await post(`/api/rto/${id('a7')}/mdnd`, {});
const short = (await row('claims', `rto_id=eq.${id('a7')}&select=description`)).description;
assert.ok(short.length <= 255, String(short.length)); assert.match(short, /^RTO #Dropy-9007E .*never reached our warehouse\. Please share the POD or settle Rs 1,999\. Packing video: https:\/\/drive\.google\.com\/file\/d\/1PACKVIDEO9007abcdefghijklmnopqrs\/view/); ok(`Shiprocket "not received" remarks: ${short.length} characters, the video link whole`);

const get = (path, on = true) => fetch(BASE + path, on ? { headers: { cookie } } : {});
const info = async () => (await get(`/api/rto/${id('b1')}/packing?files=1`)).json();
const byWhat = (i) => Object.fromEntries(i.files.map((f) => [f.what, f]));
let f = byWhat(await info());
assert.deepEqual([f.packing.size, f.unboxing.size, f.collage.size, f.packing.small], [56_200_000, 8_300_000, 900_000, null]); ok('claim files: sizes from DRC, and from Drive where DRC has none');
const piece = await get(`/api/file/${f.packing.id}?s=${f.packing.sig}&from=52000000`);
assert.equal(piece.status, 200); assert.equal(piece.headers.get('x-total'), '56200000'); assert.equal((await piece.arrayBuffer()).byteLength, 4_000_000); ok('a packing video comes in pieces of 4 MB');
assert.equal((await get(`/api/file/${f.packing.id}?s=${f.collage.sig}`)).status, 404); assert.equal((await get(`/api/file/${f.packing.id}?s=${f.packing.sig}`, false)).status, 401); ok('no file without DRC\'s own proof, none without a login');
const up = await post(`/api/rto/${id('b1')}/media-session`, { kind: 'small_copy', what: 'packing', of: f.packing.id, sig: f.packing.sig, awb: 'yes', mimeType: 'video/mp4', size: 7_000_000, name: 'packing_small.mp4' });
assert.match(up.name, /^9011_packing_small_\d{8}-\d{4}\.mp4$/);
assert.equal((await fetch(up.uploadUrl, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: Buffer.alloc(7_000_000, 'ftypisom') })).status, 200);
f = byWhat(await info());
assert.deepEqual([f.packing.small.size, f.packing.small.awb, f.unboxing.small], [7_000_000, 'yes', null]); ok('the small copy is found again, with its AWB check');
assert.equal((await fetch(`${BASE}/api/rto/${id('b1')}/media-session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: JSON.stringify({ kind: 'small_copy', what: 'packing', of: 'SOMEOTHERFILE', sig: 'x', mimeType: 'video/mp4', size: 5, name: 'a.mp4' }) })).status, 400); ok('no small copy of a file DRC did not list');

await post('/api/ticket', { rto_ids: [id('a9')], ticket_ref: '9009 pending' });
const refused = await fetch(`${BASE}/api/tickets/assign`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, cookie }, body: JSON.stringify({ courier: 'velocity', ticket_ref: '900777', rto_ids: [id('a9'), id('ff')] }) });
assert.equal(refused.status, 404); assert.equal((await row('claims', `rto_id=eq.${id('a9')}&status=neq.closed&select=ticket_ref`)).ticket_ref, '9009 pending'); ok('a ticket number DRC refuses changes nothing');
const open9 = () => row('claims', `rto_id=eq.${id('a9')}&status=neq.closed&select=status,ticket_ref,ticket_url`);
const first = await post('/api/tickets/assign', { courier: 'velocity', ticket_ref: '900776', rto_ids: [id('a9')] });
await post('/api/rto/undo', { event_id: first.event_id });
assert.deepEqual([(await open9()).status, (await open9()).ticket_ref], ['raised', '9009 pending']); ok('Undo brings "No number yet" back');
await post('/api/tickets/assign', { courier: 'velocity', ticket_ref: '900777', rto_ids: [id('a9')] });
const numbered = await row('claims', `rto_id=eq.${id('a9')}&status=neq.closed&select=status,ticket_ref,ticket_url`);
assert.deepEqual([numbered.status, numbered.ticket_ref], ['raised', '#900777']); assert.match(numbered.ticket_url, /900777$/); ok('"No number yet" becomes the real number, without an escalation');
console.log('RIG OK');
