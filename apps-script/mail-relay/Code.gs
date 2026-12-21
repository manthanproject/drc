/**
 * DRC Mail Relay: runs inside admin@dropy.in.
 * Every 10 minutes it sends new Velocity / Shiprocket ticket emails (theirs and ours) to DRC,
 * then makes the courier replies DRC has written into Gmail DRAFTS (from support@dropy.in, in the right thread)
 * and removes drafts DRC no longer needs. It never sends an email: JD opens the draft and presses Send.
 * It never labels, moves or deletes emails either; the only thing it removes is a draft it made itself.
 *
 * Script properties (Project Settings → Script properties):
 *   DRC_MAIL_TOKEN  the same secret as DRC_MAIL_TOKEN on Vercel (required)
 *   DRC_URL         optional, default https://drc-orcin.vercel.app
 * Run setup() once, then backfill() once. relay() then runs by itself.
 * Drafts (DRC 0032) need the Gmail advanced service (Services → Gmail API) and one more Allow: run setup() again
 * after updating, then draftsNow() once to check the support@dropy.in address.
 *
 * Google stops a run after 6 minutes, so both jobs work in 2-day slices, send each slice straight away,
 * remember where they got to, and stop after 4 minutes. backfill() then restarts itself a minute later.
 */
var SENDERS = ['support.shipping@velocity.in', 'support@shiprocket.com'];
var BATCH = 25;                // emails per call to DRC
var DAY = 86400000;
var SLICE = 2 * DAY;           // Gmail window per search
var BUDGET = 4 * 60000;        // stop well before Google's 6-minute limit

function props_() { return PropertiesService.getScriptProperties(); }

function query_(afterMs, beforeMs) {
  var who = SENDERS.map(function (a) { return 'from:' + a + ' to:' + a; }).join(' ');
  // a minute of slack each side; the exact cut is made on each message's date below
  return '{' + who + '} after:' + (Math.floor(afterMs / 1000) - 60) + ' before:' + (Math.ceil(beforeMs / 1000) + 60);
}

/** Emails dated after `afterMs` and up to `beforeMs`, oldest first. */
function collect_(afterMs, beforeMs) {
  var out = [];
  var start = 0;
  while (true) {
    var threads = GmailApp.search(query_(afterMs, beforeMs), start, 100);
    if (!threads.length) break;
    threads.forEach(function (t) {
      t.getMessages().forEach(function (m) {
        var at = m.getDate().getTime();
        if (at <= afterMs || at > beforeMs) return;
        out.push({
          id: m.getId(),
          thread_id: t.getId(),
          date: m.getDate().toISOString(),
          from: m.getFrom(),
          to: m.getTo(),
          subject: m.getSubject(),
          text: (m.getPlainBody() || '').slice(0, 20000),
          html: (m.getBody() || '').slice(0, 80000)
        });
      });
    });
    if (threads.length < 100) break;
    start += 100;
  }
  out.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  return out;
}

function post_(messages) {
  var token = props_().getProperty('DRC_MAIL_TOKEN');
  if (!token) throw new Error('Set the DRC_MAIL_TOKEN script property first.');
  var url = (props_().getProperty('DRC_URL') || 'https://drc-orcin.vercel.app') + '/api/mail/ingest';
  var saved = 0;
  for (var i = 0; i < messages.length; i += BATCH) {
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-drc-mail-token': token },
      payload: JSON.stringify({ messages: messages.slice(i, i + BATCH) }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code !== 200) throw new Error('DRC answered ' + code + ': ' + res.getContentText().slice(0, 300));
    saved += JSON.parse(res.getContentText()).saved || 0;
  }
  return saved;
}

/**
 * Sends everything from `fromMs` up to now, one slice at a time, saving progress in property `mark`
 * after each slice. Stops when done or when the time budget is used up.
 */
function pump_(fromMs, mark, startedAt) {
  var saved = 0, read = 0, now = Date.now();
  while (fromMs < now && Date.now() - startedAt < BUDGET) {
    var to = Math.min(fromMs + SLICE, now);
    var msgs = collect_(fromMs, to);
    read += msgs.length;
    if (msgs.length) saved += post_(msgs);
    fromMs = to;
    props_().setProperty(mark, String(fromMs));
  }
  return { at: fromMs, read: read, saved: saved, done: fromMs >= now };
}

/** The 10-minute job. Re-reads the last hour each time; DRC ignores emails it already has. Then the drafts. */
function relay() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var started = Date.now();
    var last = Number(props_().getProperty('LAST_TS') || 0) || started - 2 * DAY;
    var r = pump_(last - 3600000, 'LAST_TS', started);
    console.log('relay: ' + r.read + ' read, ' + r.saved + ' new in DRC' + (r.done ? '' : ' (more next run)'));
    // drafts never stop the mail relay
    try {
      var d = drafts_();
      if (d.created || d.removed || d.failed) console.log('drafts: ' + d.created + ' made, ' + d.removed + ' removed, ' + d.failed + ' failed');
    } catch (e) {
      console.log('drafts skipped: ' + (e && e.message ? e.message : e));
    }
  } finally {
    lock.releaseLock();
  }
}

// ---------- drafted replies (DRC 0032) ----------

/** The address the drafts come from: a "Send mail as" address of admin@dropy.in. */
var FROM = 'Dropy Support Team <support@dropy.in>';

function base_() { return props_().getProperty('DRC_URL') || 'https://drc-orcin.vercel.app'; }

/** UTF-8 text → base64 (standard). */
function b64_(s) { return Utilities.base64Encode(Utilities.newBlob(String(s)).getBytes()); }

/** A subject with ₹, — or other non-ASCII characters is sent as an encoded word. */
function subject_(s) {
  s = String(s || '').replace(/[\r\n]+/g, ' ');
  return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + b64_(s) + '?=';
}

/** One plain-text email (RFC 2822), base64url for the Gmail API. h = the message it answers (threading headers). */
function mime_(d, h) {
  var lines = [
    'From: ' + FROM,
    'To: ' + d.to,
    'Subject: ' + subject_(d.subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64'
  ];
  if (h && h.messageId) {
    lines.push('In-Reply-To: ' + h.messageId);
    lines.push('References: ' + (h.references ? h.references + ' ' : '') + h.messageId);
  }
  var body = b64_(String(d.body || '').replace(/\r?\n/g, '\r\n')).replace(/(.{76})/g, '$1\r\n');
  return Utilities.base64EncodeWebSafe(Utilities.newBlob(lines.join('\r\n') + '\r\n\r\n' + body).getBytes());
}

/** Message-ID / References of the email a reply answers, so Gmail keeps the draft in that thread. */
function headersOf_(gmailId) {
  var m = GmailApp.getMessageById(gmailId);
  if (!m) return null;
  return { messageId: m.getHeader('Message-ID'), references: m.getHeader('References') };
}

/** Ask DRC what to draft; make those drafts; remove the stale ones; report back. */
function drafts_() {
  var token = props_().getProperty('DRC_MAIL_TOKEN');
  if (!token) throw new Error('Set the DRC_MAIL_TOKEN script property first.');
  var res = UrlFetchApp.fetch(base_() + '/api/mail/drafts', { method: 'get', headers: { 'x-drc-mail-token': token }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('DRC drafts answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  var work = JSON.parse(res.getContentText());
  var created = [], removed = [], failed = [];
  (work.create || []).forEach(function (d) {
    try {
      var msg = { raw: mime_(d, d.reply_to ? headersOf_(d.reply_to) : null) };
      if (d.thread_id) msg.threadId = d.thread_id;
      var out = Gmail.Users.Drafts.create({ message: msg }, 'me');
      created.push({ id: d.id, draft_id: out.id, message_id: out.message && out.message.id, thread_id: out.message && out.message.threadId });
    } catch (e) {
      failed.push({ id: d.id, error: String(e && e.message ? e.message : e).slice(0, 400) });
    }
  });
  (work.remove || []).forEach(function (d) {
    try {
      if (d.gmail_draft_id) Gmail.Users.Drafts.remove('me', d.gmail_draft_id);
      removed.push(d.id);
    } catch (e) {
      // already sent or deleted by hand: nothing left to remove
      if (/not ?found|404/i.test(String(e))) removed.push(d.id);
      else console.log('draft not removed: ' + e);
    }
  });
  if (created.length || removed.length || failed.length) {
    var back = UrlFetchApp.fetch(base_() + '/api/mail/drafts', {
      method: 'post', contentType: 'application/json', headers: { 'x-drc-mail-token': token },
      payload: JSON.stringify({ created: created, removed: removed, failed: failed }), muteHttpExceptions: true
    });
    if (back.getResponseCode() !== 200) throw new Error('DRC drafts (report) answered ' + back.getResponseCode() + ': ' + back.getContentText().slice(0, 200));
  }
  return { created: created.length, removed: removed.length, failed: failed.length };
}

/** Run once by hand after updating: checks the support@dropy.in alias and makes drafts now instead of in 10 minutes. */
function draftsNow() {
  var ok = GmailApp.getAliases().some(function (a) { return /^support@dropy\.in$/i.test(a); });
  console.log(ok ? 'support@dropy.in is a Send-as address: drafts come from it.' : 'WARNING: support@dropy.in is not a Send-as address of this account: drafts would come from admin@dropy.in.');
  console.log(JSON.stringify(drafts_()));
}

/** Run once: grants access and starts the 10-minute timer. */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'relay') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('relay').timeBased().everyMinutes(10).create();
  console.log('Timer set: relay() every 10 minutes as ' + Session.getEffectiveUser().getEmail());
  // touch the draft permission here so Google asks for it now, not in the middle of a timed run
  Gmail.Users.Drafts.list('me', { maxResults: 1 });
  console.log('Draft permission OK.');
}

/**
 * Run once after setup(): sends the last 45 days so DRC starts with history.
 * Works 4 minutes at a time and restarts itself a minute later until it reaches today.
 */
function backfill() {
  var p = props_();
  var started = Date.now();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'backfill') ScriptApp.deleteTrigger(t);
  });
  var from = Number(p.getProperty('BACKFILL_AT') || 0) || started - 45 * DAY;
  var total = Number(p.getProperty('BACKFILL_SAVED') || 0);
  var r = pump_(from, 'BACKFILL_AT', started);
  total += r.saved;
  if (!r.done) {
    p.setProperty('BACKFILL_SAVED', String(total));
    ScriptApp.newTrigger('backfill').timeBased().after(60000).create();
    console.log('backfill: up to ' + new Date(r.at).toDateString() + ', ' + total + ' new in DRC so far. Continues by itself in 1 minute.');
    return;
  }
  p.deleteProperty('BACKFILL_AT');
  p.deleteProperty('BACKFILL_SAVED');
  console.log('backfill: done, ' + total + ' new in DRC');
}
