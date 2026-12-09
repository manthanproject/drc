/**
 * DRC Mail Relay: runs inside admin@dropy.in.
 * Every 10 minutes it sends new Velocity / Shiprocket ticket emails (theirs and ours) to DRC.
 * Read-only on Gmail: it never sends, labels, moves or deletes anything.
 *
 * Script properties (Project Settings → Script properties):
 *   DRC_MAIL_TOKEN  the same secret as DRC_MAIL_TOKEN on Vercel (required)
 *   DRC_URL         optional, default https://drc-orcin.vercel.app
 * Run setup() once, then backfill() once. relay() then runs by itself.
 */
var SENDERS = ['support.shipping@velocity.in', 'support@shiprocket.com'];
var BATCH = 25;

function props_() { return PropertiesService.getScriptProperties(); }

function query_(afterSec) {
  var who = SENDERS.map(function (a) { return 'from:' + a + ' to:' + a; }).join(' ');
  return '{' + who + '} after:' + afterSec;
}

/** Gmail messages after `afterMs` (all threads that match, every message in them that is new enough). */
function collect_(afterMs) {
  var out = [];
  var start = 0;
  while (true) {
    var threads = GmailApp.search(query_(Math.floor(afterMs / 1000)), start, 100);
    if (!threads.length) break;
    threads.forEach(function (t) {
      t.getMessages().forEach(function (m) {
        if (m.getDate().getTime() <= afterMs) return;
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

/** The 10-minute job. Re-reads the last hour each time; DRC ignores emails it already has. */
function relay() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var last = Number(props_().getProperty('LAST_TS') || 0) || Date.now() - 2 * 86400000;
    var since = last - 3600000;
    var msgs = collect_(since);
    var saved = msgs.length ? post_(msgs) : 0;
    var newest = msgs.length ? Date.parse(msgs[msgs.length - 1].date) : last;
    props_().setProperty('LAST_TS', String(Math.max(last, newest)));
    console.log('relay: ' + msgs.length + ' read, ' + saved + ' new in DRC');
  } finally {
    lock.releaseLock();
  }
}

/** Run once: grants access and starts the 10-minute timer. */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'relay') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('relay').timeBased().everyMinutes(10).create();
  console.log('Timer set: relay() every 10 minutes as ' + Session.getEffectiveUser().getEmail());
}

/** Run once after setup(): sends the last 45 days so DRC starts with history. */
function backfill() {
  var msgs = collect_(Date.now() - 45 * 86400000);
  var saved = post_(msgs);
  var newest = msgs.length ? Date.parse(msgs[msgs.length - 1].date) : Date.now();
  props_().setProperty('LAST_TS', String(newest));
  console.log('backfill: ' + msgs.length + ' read, ' + saved + ' new in DRC');
}
