// :3000 = Supabase's /rest/v1 in front of PostgREST (:3001) · :54321 = Google Drive uploads (kept in FAKE_DRIVE_DIR; GET /__uploads lists them)
import http from 'node:http';
import { writeFileSync } from 'node:fs';
http.createServer((req, res) => {
	const headers = { ...req.headers, host: '127.0.0.1:3001' };
	delete headers.authorization; delete headers.apikey;
	const p = http.request({ host: '127.0.0.1', port: 3001, path: req.url.replace(/^\/rest\/v1/, ''), method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
	p.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
	req.pipe(p);
}).listen(3000);
const uploads = [];
http.createServer(async (req, res) => {
	const u = new URL(req.url, 'http://x');
	const cors = { 'access-control-allow-origin': req.headers.origin ?? '*', 'access-control-allow-methods': 'PUT, OPTIONS', 'access-control-allow-headers': 'content-type' };
	if (u.pathname.startsWith('/fake-upload/')) {
		if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
		const got = [];
		for await (const c of req) got.push(c);
		const size = got.reduce((n, c) => n + c.length, 0);
		if (process.env.FAKE_DRIVE_DIR) writeFileSync(`${process.env.FAKE_DRIVE_DIR}/fakeUp${u.pathname.split('/').pop().padStart(8, '0')}x`, Buffer.concat(got));
		const f = { id: `fakeUp${u.pathname.split('/').pop().padStart(8, '0')}x`, name: u.searchParams.get('name'), size: String(size), mimeType: req.headers['content-type'] };
		uploads.push(f);
		res.writeHead(200, { 'content-type': 'application/json', ...cors }).end(JSON.stringify(f));
	} else if (u.pathname === '/__uploads') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(uploads));
	else res.writeHead(404).end();
}).listen(54321);
