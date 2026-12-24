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
console.log('RIG OK');
