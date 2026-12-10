/**
 * DRC Mail Relay: runs inside admin@dropy.in.
 * Every 10 minutes it sends new Velocity / Shiprocket ticket emails (theirs and ours) to DRC.
 * Read-only on Gmail: it never sends, labels, moves or deletes anything.
 *
 * Script properties (Project Settings → Script properties):
 *   DRC_MAIL_TOKEN  the same secret as DRC_MAIL_TOKEN on Vercel (required)
 *   DRC_URL         optional, default https://drc-orcin.vercel.app
 * Run setup() once, then backfill() once. relay() then runs by itself.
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

/** The 10-minute job. Re-reads the last hour each time; DRC ignores emails it already has. */
function relay() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var started = Date.now();
    var last = Number(props_().getProperty('LAST_TS') || 0) || started - 2 * DAY;
    var r = pump_(last - 3600000, 'LAST_TS', started);
    console.log('relay: ' + r.read + ' read, ' + r.saved + ' new in DRC' + (r.done ? '' : ' (more next run)'));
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
