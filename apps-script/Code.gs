/**
 * Check Mate · email sender (Google Apps Script web app).
 *
 * The app (signed in as an admin) POSTs {idToken, messages:[{to, subject, html}]}.
 * Before sending, this script checks:
 *   1. the Firebase ID token is valid (Identity Toolkit accounts:lookup), with a verified email;
 *   2. that account is an admin: Firestore users/<email> has role "admin", or admins/<uid> exists
 *      (read with the caller's own token, so the database rules apply).
 * Emails go out from the Google account that deployed this script.
 *
 * Exception — «Δεν μπορώ»: any signed-in user may POST {idToken, kind:"cant", item:{…}}.
 * That email goes ONLY to the admin address(es) saved in Firestore config/notify.adminAlert (comma-separated)
 * (read with the caller's token), never to an address taken from the request, and at most
 * a few times per user every 10 minutes.
 * The same holds for the remarks of the system checklist: {idToken, kind:"kitnote", item:{…}}; these also go to
 * config/notify.kitAlert (addresses that receive only the remarks).
 *
 * Deploy: Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone.
 * Paste the /exec URL in Check Mate → Άτομα → Ειδοποιήσεις email.
 */
const FIREBASE_API_KEY = "AIzaSyAH1gHQNNCsZyQXK9pnjL6Xx0VlGCW6YWY";
const FIREBASE_PROJECT = "checkmate-33472";
const MAX_MESSAGES = 60;

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.kind === "cant" || body.kind === "ask") return json_(cantMail_(body));   // «Ερώτηση» (v166) goes the same way
    if (body.kind === "kitnote") return json_(kitNoteMail_(body));
    if (body.kind === "pushanswer") return json_(pushAnswer_(body));   // v167: the admin answered → notification to that user
    const admin = verifyAdmin_(body.idToken);
    if (!admin) return json_({ ok: false, error: "forbidden" });
    const senderName = String(body.senderName || "Check Mate").slice(0, 80);
    const replyTo = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(body.replyTo || "")) ? String(body.replyTo) : admin;
    let sent = 0;
    const list = (body.messages || []).slice(0, MAX_MESSAGES);
    for (const m of list) {
      const to = String(m.to || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) continue;
      MailApp.sendEmail({
        to: to,
        subject: String(m.subject || "Check Mate").slice(0, 200),
        htmlBody: String(m.html || ""),
        name: senderName,
        replyTo: replyTo
      });
      sent++;
    }
    return json_({ ok: true, sent: sent, account: Session.getEffectiveUser().getEmail(), quota: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doGet() {
  return json_({ ok: true, service: "Check Mate mail", quota: MailApp.getRemainingDailyQuota() });
}

function verifyAdmin_(idToken) {
  if (!idToken) return null;
  const look = UrlFetchApp.fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE_API_KEY,
    { method: "post", contentType: "application/json", payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true }
  );
  if (look.getResponseCode() !== 200) return null;
  const users = JSON.parse(look.getContentText()).users || [];
  const u = users[0];
  if (!u || !u.email || !u.emailVerified) return null;
  const email = String(u.email).toLowerCase();
  const doc = UrlFetchApp.fetch(
    "https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT + "/databases/(default)/documents/users/" + encodeURIComponent(email),
    { headers: { Authorization: "Bearer " + idToken }, muteHttpExceptions: true }
  );
  if (doc.getResponseCode() === 200) {
    const f = JSON.parse(doc.getContentText()).fields || {};
    if (f.role && f.role.stringValue === "admin") return email;
  }
  /* also an administrator listed by account in admins/<uid> (the same two ways as the database rules) */
  const ad = UrlFetchApp.fetch(
    "https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT + "/databases/(default)/documents/admins/" + encodeURIComponent(u.localId),
    { headers: { Authorization: "Bearer " + idToken }, muteHttpExceptions: true }
  );
  return ad.getResponseCode() === 200 ? email : null;
}

/* «Δεν μπορώ» from a user → one email to the admin (address from config/notify, not from the request) */
function cantMail_(body) {
  const u = lookup_(body.idToken);
  if (!u) return { ok: false, error: "forbidden" };
  const cache = CacheService.getScriptCache(), key = "cant_" + u.localId, n = Number(cache.get(key) || 0);
  if (n >= 6) return { ok: false, error: "too-many" };
  cache.put(key, String(n + 1), 600);
  /* read with the script's own access (config/notify is readable by admins only, not by the user who sent this) */
  const doc = UrlFetchApp.fetch(
    "https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT + "/databases/(default)/documents/config/notify",
    { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }
  );
  const ask = body.kind === "ask";
  if (doc.getResponseCode() !== 200 && !ask) return { ok: false, error: "no-config" };
  const f = doc.getResponseCode() === 200 ? (JSON.parse(doc.getContentText()).fields || {}) : {};
  const list = (f.adminAlert && f.adminAlert.stringValue ? String(f.adminAlert.stringValue) : "").split(/[,;\s]+/)
    .map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 5);
  /* v167: a question also goes as a notification to the administrators' phones (those who turned them on) */
  let pushed = 0;
  if (ask) {
    const it0 = body.item || {}, g = [it0.home, it0.away].filter(Boolean).map(String).join(" – ");
    try { pushed = pushSend_(adminTokens_(), { title: "💬 Ερώτηση — " + String(it0.name || u.email || "").slice(0, 60),
      body: ((g ? g + ": " : "") + String(it0.note || "")).slice(0, 240), url: "./checkmate.html", tag: "ask" }); } catch (e) {}
  }
  if (!list.length) return ask ? { ok: true, sent: 0, pushed: pushed } : { ok: false, error: "no-recipient" };
  const to = list.join(",");
  const it = body.item || {}, t = k => esc_(String(it[k] || "").slice(0, 300));
  const who = t("name") || esc_(u.email || "Χρήστης");
  const game = [t("home"), t("away")].filter(String).join(" – ");
  const when = [t("date"), t("time")].filter(String).join(" · ");
  const subject = (ask ? "Check Mate: Ερώτηση — " : it.undo ? "Check Mate: ακύρωση «Δεν μπορώ» — " : "Check Mate: «Δεν μπορώ» — ") + String(it.name || u.email || "").slice(0, 80);
  const rows = [["Άτομο", who], ["Θέση", t("role")], ["Αγώνας", game], ["Ημέρα", when], ["Γήπεδο", t("venue")], [ask ? "Ερώτηση" : "Λόγος", it.undo ? "" : t("note")]]
    .filter(r => r[1]).map(r => '<tr><td style="padding:4px 12px 4px 0;color:#667">' + r[0] + '</td><td style="padding:4px 0"><b>' + r[1] + "</b></td></tr>").join("");
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#14213a">' +
    (ask ? "<p>❓ Ο/Η <b>" + who + "</b> έχει μια <b>ερώτηση</b> για τον αγώνα:</p>" : it.undo ? "<p>Ο/Η <b>" + who + "</b> <b>ακύρωσε</b> τη δήλωση «Δεν μπορώ»· μπορεί τελικά να καλύψει τον αγώνα.</p>"
             : "<p>✋ Ο/Η <b>" + who + "</b> δηλώνει ότι <b>δεν μπορεί</b> να καλύψει τον αγώνα:</p>") +
    '<table style="border-collapse:collapse">' + rows + "</table>" +
    '<p style="color:#667;font-size:13px">' + (ask ? "Απαντήστε από το Check Mate (η απάντηση φαίνεται στον αγώνα του συνεργάτη) ή με απάντηση σε αυτό το email." : "Ανοίξτε το Check Mate → Πρόγραμμα για αλλαγή ατόμου.") + '</p></div>';
  const fromName = f.senderName && f.senderName.stringValue ? String(f.senderName.stringValue).slice(0, 80) : "Check Mate";
  const mail = { to: to, subject: subject.slice(0, 200), htmlBody: html, name: fromName };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(u.email || ""))) mail.replyTo = String(u.email);
  MailApp.sendEmail(mail);
  return { ok: true, sent: 1, pushed: pushed };
}

/* ---------- v167: notifications on the phone (Firebase Cloud Messaging HTTP v1, with this script's own access) ----------
   Devices that turned notifications on keep their token in profiles/<uid>.pushTokens; administrators also in pushAdmin/<uid>. */
function fsGet_(path) {
  const r = UrlFetchApp.fetch(FS_ROOT + "/" + path, { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null;
}
function arrVals_(f) { return ((f && f.arrayValue && f.arrayValue.values) || []).map(v => v.stringValue).filter(Boolean); }
function adminTokens_() {
  const j = fsGet_("pushAdmin?pageSize=50"), out = [];
  ((j && j.documents) || []).forEach(d => arrVals_(d.fields && d.fields.tokens).forEach(t => { if (out.indexOf(t) < 0) out.push(t); }));
  return out;
}
function pushSend_(tokens, data) {
  const auth = "Bearer " + ScriptApp.getOAuthToken(), d = {};
  Object.keys(data).forEach(k => d[k] = String(data[k] == null ? "" : data[k]));
  let sent = 0;
  (tokens || []).slice(0, 40).forEach(t => {
    const r = UrlFetchApp.fetch("https://fcm.googleapis.com/v1/projects/" + FIREBASE_PROJECT + "/messages:send", {
      method: "post", contentType: "application/json", headers: { Authorization: auth }, muteHttpExceptions: true,
      payload: JSON.stringify({ message: { token: t, webpush: { headers: { Urgency: "high", TTL: "86400" }, data: d } } })
    });
    if (r.getResponseCode() === 200) sent++;
  });
  return sent;
}
function pushAnswer_(body) {
  if (!verifyAdmin_(body.idToken)) return { ok: false, error: "forbidden" };
  const uid = String(body.to || "");
  if (!/^[A-Za-z0-9]{10,64}$/.test(uid)) return { ok: false, error: "bad-uid" };
  const p = fsGet_("profiles/" + uid), toks = arrVals_(p && p.fields && p.fields.pushTokens);
  if (!toks.length) return { ok: true, pushed: 0 };
  const it = body.item || {}, g = [it.home, it.away].filter(Boolean).map(String).join(" – ");
  return { ok: true, pushed: pushSend_(toks, { title: "✅ Απάντηση στην ερώτησή σου", body: ((g ? g + ": " : "") + String(it.answer || "")).slice(0, 240), url: "./checkmate.html", tag: "ans" }) };
}

/* remarks from a user's system checklist → one email to the admin(s) of config/notify.adminAlert */
function kitNoteMail_(body) {
  const u = lookup_(body.idToken);
  if (!u) return { ok: false, error: "forbidden" };
  const cache = CacheService.getScriptCache(), key = "note_" + u.localId, n = Number(cache.get(key) || 0);
  if (n >= 10) return { ok: false, error: "too-many" };
  cache.put(key, String(n + 1), 600);
  const doc = UrlFetchApp.fetch(
    "https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT + "/databases/(default)/documents/config/notify",
    { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }
  );
  if (doc.getResponseCode() !== 200) return { ok: false, error: "no-config" };
  const f = JSON.parse(doc.getContentText()).fields || {};
  /* the admins of «Δεν μπορώ» plus the extra address(es) that get only the checklist remarks (config/notify.kitAlert) */
  const raw = [f.adminAlert, f.kitAlert].map(x => x && x.stringValue ? String(x.stringValue) : "").join(",");
  const list = raw.split(/[,;\s]+/).map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
    .filter((x, i, a) => a.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 8);
  if (!list.length) return { ok: false, error: "no-recipient" };
  const it = body.item || {}, t = (k, max) => esc_(String(it[k] || "").slice(0, max || 300));
  const who = t("name") || esc_(u.email || "Χρήστης");
  const game = [t("home"), t("away")].filter(String).join(" – ");
  const when = [t("date"), t("time")].filter(String).join(" · ");
  const missing = t("missing", 3000).replace(/\n/g, "<br>");
  const rows = [["Άτομο", who], ["Θέση", t("role")], ["Αγώνας", game], ["Ημέρα", when], ["Γήπεδο", t("venue")], ["Σύστημα", t("sys")], ["Τσεκαρισμένα", t("done")], ["Δεν τσεκαρίστηκαν", missing]]
    .filter(r => r[1]).map(r => '<tr><td style="padding:4px 12px 4px 0;color:#667;vertical-align:top">' + r[0] + '</td><td style="padding:4px 0"><b>' + r[1] + "</b></td></tr>").join("");
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#14213a">' +
    "<p>📝 Παρατηρήσεις από τη λίστα ελέγχου συστήματος του/της <b>" + who + "</b>:</p>" +
    '<p style="white-space:pre-wrap;background:#f3f6fb;border-radius:8px;padding:10px 12px">' + t("note", 1500) + "</p>" +
    '<table style="border-collapse:collapse">' + rows + "</table></div>";
  const fromName = f.senderName && f.senderName.stringValue ? String(f.senderName.stringValue).slice(0, 80) : "Check Mate";
  const subject = ("Check Mate: παρατηρήσεις λίστας ελέγχου — " + String(it.name || u.email || "") + (it.sys ? " · " + String(it.sys) : "")).slice(0, 200);
  const mail = { to: list.join(","), subject: subject, htmlBody: html, name: fromName };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(u.email || ""))) mail.replyTo = String(u.email);
  MailApp.sendEmail(mail);
  return { ok: true, sent: 1, kind: "kitnote" };
}

function lookup_(idToken) {
  if (!idToken) return null;
  const look = UrlFetchApp.fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE_API_KEY,
    { method: "post", contentType: "application/json", payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true }
  );
  if (look.getResponseCode() !== 200) return null;
  const u = (JSON.parse(look.getContentText()).users || [])[0];
  /* only accounts with a verified email (all Google sign-ins are) may send «Δεν μπορώ» / checklist remarks */
  return u && u.localId && u.email && u.emailVerified ? u : null;
}

function esc_(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Run once from the editor to grant permissions (sends a test email to yourself). */
function authorize() {
  MailApp.sendEmail(Session.getActiveUser().getEmail(), "Check Mate: η αποστολή email ενεργοποιήθηκε", "Οι ειδοποιήσεις του Check Mate θα στέλνονται από αυτόν τον λογαριασμό.");
}

/* ---------- Weekly full backup of the database to Google Drive ----------
 * Every Sunday 23:00 (Athens) all Firestore documents are saved as one .json file in
 * Drive → «Check Mate Backup» → «Αυτόματα αντίγραφα». The newest 12 are kept (older ones go to the Trash).
 * Restore: Check Mate → Βάση → «Επαναφορά από πλήρες αντίγραφο».
 * One-time setup: this Google account must have the role «Viewer» in the Firebase project;
 * then run setupBackup() from the editor (Run) and allow the permissions.
 * Only if a backup fails, an email is sent to this account. */
const BACKUP_FOLDER = "Check Mate Backup";
const BACKUP_SUBFOLDER = "Αυτόματα αντίγραφα";
const BACKUP_KEEP = 12;
const FS_ROOT = "https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT + "/databases/(default)/documents";

function setupBackup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "backupWeekly").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("backupWeekly").timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(23).inTimezone("Europe/Athens").create();
  const r = backupNow();
  Logger.log("Εβδομαδιαίο αντίγραφο ενεργό (Κυριακή 23:00). Πρώτο αντίγραφο: " + r);
  return r;
}

function backupWeekly() {
  try { backupNow(); }
  catch (err) {
    backupStatus_(false, String(err && err.message || err).slice(0, 300));
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "Check Mate: το αυτόματο αντίγραφο απέτυχε",
      "Το εβδομαδιαίο αντίγραφο της βάσης δεν ολοκληρώθηκε.\n\nΣφάλμα: " + String(err && err.message || err) +
      "\n\nΔοκιμάστε ξανά από το Apps Script «Check Mate - email»: επιλέξτε backupNow και πατήστε Run.");
  }
}

function backupNow() {
  const token = ScriptApp.getOAuthToken();
  const call = (url, opt) => {
    for (let i = 0; i < 4; i++) {
      const r = UrlFetchApp.fetch(url, Object.assign({ headers: { Authorization: "Bearer " + token }, contentType: "application/json", muteHttpExceptions: true }, opt || {}));
      const c = r.getResponseCode();
      if (c === 200) return JSON.parse(r.getContentText() || "{}");
      if (c === 429 || c >= 500) { Utilities.sleep(1500 * (i + 1)); continue; }
      throw new Error("Firestore " + c + ": " + r.getContentText().slice(0, 300));
    }
    throw new Error("Firestore: δεν απαντά");
  };
  const collIds = url => { let ids = [], tok = "";
    do { const j = call(url + ":listCollectionIds", { method: "post", payload: JSON.stringify(tok ? { pageSize: 100, pageToken: tok } : { pageSize: 100 }) });
         ids = ids.concat(j.collectionIds || []); tok = j.nextPageToken; } while (tok);
    return ids; };
  const listDocs = path => { let out = [], tok = "";
    do { const j = call(FS_ROOT + "/" + path + "?pageSize=300&showMissing=true" + (tok ? "&pageToken=" + encodeURIComponent(tok) : ""));
         out = out.concat(j.documents || []); tok = j.nextPageToken; } while (tok);
    return out; };
  const docs = {};
  const walk = (path, depth) => {
    const list = listDocs(path);
    list.forEach(d => { if (d.createTime) docs[d.name.split("/documents/")[1]] = d.fields || {}; });
    if (depth >= 2) return;
    // look for sub-collections under every document of small collections; in big ones (the programme) only under a few
    const check = list.length <= 60 ? list : list.filter(d => !d.createTime).concat(list.filter(d => d.createTime).slice(0, 5));
    check.forEach(d => collIds("https://firestore.googleapis.com/v1/" + d.name).forEach(c => walk(d.name.split("/documents/")[1] + "/" + c, depth + 1)));
  };
  collIds(FS_ROOT).forEach(c => walk(c, 0));
  const n = Object.keys(docs).length;
  if (!n) throw new Error("Η βάση φαίνεται άδεια ή δεν υπάρχει πρόσβαση");
  const data = { app: "Check Mate", kind: "full-backup", project: FIREBASE_PROJECT, createdAt: new Date().toISOString(), count: n, docs: docs };
  const name = "CheckMate_Backup_" + Utilities.formatDate(new Date(), "Europe/Athens", "yyyy-MM-dd_HHmm") + ".json";
  const folder = backupFolder_();
  folder.createFile(name, JSON.stringify(data), "application/json");
  const files = []; const it = folder.getFiles();
  while (it.hasNext()) { const f = it.next(); if (/^CheckMate_Backup_.*\.json$/.test(f.getName())) files.push(f); }
  files.sort((a, b) => b.getDateCreated() - a.getDateCreated()).slice(BACKUP_KEEP).forEach(f => f.setTrashed(true));
  backupStatus_(true, name + " · " + n + " έγγραφα");
  return name + " · " + n + " έγγραφα";
}

/* the result of the last backup, shown to the admins in Check Mate → Βάση (Firestore config/backup, admins only) */
function backupStatus_(ok, info) {
  try {
    UrlFetchApp.fetch(FS_ROOT + "/config/backup", { method: "patch", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      payload: JSON.stringify({ fields: { at: { integerValue: String(Date.now()) }, ok: { booleanValue: !!ok }, info: { stringValue: String(info || "") } } }) });
  } catch (e) {}
}

function backupFolder_() {
  const get = (parent, name) => { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); };
  return get(get(DriveApp.getRootFolder(), BACKUP_FOLDER), BACKUP_SUBFOLDER);
}

/* ---------- Reminder email at the end of the season ----------
 * The admins set the date in Check Mate → Βάση → «Υπενθύμιση τέλους σεζόν» (Firestore config/season = {end, to}).
 * A daily check (09:00 Athens) sends the email once, on that day. Run setupSeasonReminder() once from the editor. */
function setupSeasonReminder() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "seasonReminder").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("seasonReminder").timeBased().everyDays(1).atHour(9).inTimezone("Europe/Athens").create();
  const r = seasonReminder();
  Logger.log("Ημερήσιος έλεγχος τέλους σεζόν ενεργός. Τώρα: " + r);
  return r;
}

function seasonReminder() {
  try { kitNagDaily(); } catch (e) { Logger.log("kitNag: " + e); kitNagStatus_(false, "Σφάλμα: " + String(e && e.message || e).slice(0, 300), [], ""); }   // v171: same daily check, also the checklist reminder
  const r = UrlFetchApp.fetch(FS_ROOT + "/config/season", { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return "δεν έχει οριστεί ημερομηνία";
  const f = JSON.parse(r.getContentText()).fields || {};
  const end = f.end && f.end.stringValue; if (!end) return "δεν έχει οριστεί ημερομηνία";
  const day = Utilities.formatDate(new Date(), "Europe/Athens", "yyyy-MM-dd");
  if (day < end) return "αναμονή έως " + end;
  const props = PropertiesService.getScriptProperties(), key = "seasonMail_" + end;
  if (props.getProperty(key)) return "στάλθηκε ήδη";
  const ok = x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);
  let to = String(f.to && f.to.stringValue || "").split(/[,;\s]+/).filter(ok).slice(0, 5);
  if (!to.length) to = [Session.getEffectiveUser().getEmail()];
  const [y, m] = end.split("-").map(Number), season = m >= 7 ? y + "-" + (y + 1) : (y - 1) + "-" + y;
  const drive = "https://drive.google.com/drive/my-drive?authuser=videochallengemate@gmail.com";
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#14213a;line-height:1.5">' +
    "<p>Η σεζόν <b>" + season + "</b> ολοκληρώθηκε. Τρία γρήγορα βήματα για να μείνουν ασφαλή τα δεδομένα:</p><ol>" +
    '<li><b>Αντίγραφο εκτός Google:</b> άνοιξε το <a href="' + drive + '">Drive του videochallengemate</a> → Check Mate Backup → Αυτόματα αντίγραφα, κατέβασε το πιο πρόσφατο αρχείο και κράτα το στον υπολογιστή ή σε USB.</li>' +
    "<li><b>Παλιά σεζόν (όταν χρειαστεί χώρος):</b> από 1 Ιουλίου, Check Mate → Βάση → «Σεζόν στη βάση»: Ειδοποίηση χρηστών, μετά 1 · Κατέβασμα αρχείων και 2 · Αφαίρεση από τη βάση. Αν η μπάρα «Χώρος της βάσης» είναι χαμηλά, δεν χρειάζεται.</li>" +
    "<li><b>Επόμενη σεζόν:</b> στο Check Mate → Βάση → «Υπενθύμιση τέλους σεζόν» βάλε την ημερομηνία λήξης της νέας σεζόν.</li></ol>" +
    '<p style="color:#667;font-size:13px">Το αυτόματο αντίγραφο κάθε Κυριακής συνεχίζει κανονικά.</p></div>';
  MailApp.sendEmail({ to: to.join(","), subject: "Check Mate: τέλος σεζόν " + season + " · αντίγραφα ασφαλείας", htmlBody: html, name: "Check Mate" });
  props.setProperty(key, day);
  return "στάλθηκε σε " + to.join(", ");
}


/* ---------- v171: reminder when an operator skips the checklist 3 matches in a row ----------
 * Runs with the daily check above (09:00 Athens). For every operator with an account: the latest matches they worked as
 * Χειριστής (played, visible, with a VAR system, from KIT_FROM) are looked at; if the newest 3 or more have no ticked item,
 * one polite email goes to them, with the administrators (config/notify.adminAlert) in Cc and the list of those matches.
 * The next one only after 3 more matches without the list. Off when config/notify.kitNag is false. */
const KIT_FROM = "2026-12-14";
function fsList_(path) {
  let out = [], tok = "";
  do {
    const r = UrlFetchApp.fetch(FS_ROOT + "/" + path + "?pageSize=300" + (tok ? "&pageToken=" + encodeURIComponent(tok) : ""),
      { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) break;
    const j = JSON.parse(r.getContentText()); out = out.concat(j.documents || []); tok = j.nextPageToken || "";
  } while (tok);
  return out.map(d => ({ id: d.name.split("/").pop(), ...val_({ mapValue: { fields: d.fields || {} } }) }));
}
function val_(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val_);
  if ("mapValue" in v) { const o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(k => o[k] = val_(f[k])); return o; }
  return null;
}
/* pure part (also tested outside Apps Script): → [{uid, name, email, matches:[…newest first]}] to remind */
function kitNagPlan_(sched, kitx, profiles, done, today) {
  const vc = s => /V\s*C[\s\-_.]*(\d+)/i.test(String(s || ""));
  const kx = {}; kitx.forEach(k => kx[k.id] = k);
  const by = {};
  sched.forEach(m => {
    const uid = m.sync && m.sync.op;
    if (!uid || !m.op || !m.date || m.hidden || m.date < KIT_FROM || m.date >= today || !vc(m.vc)) return;
    (by[uid] = by[uid] || []).push(m);
  });
  const out = [];
  Object.keys(by).forEach(uid => {
    const p = profiles[uid] || {}, list = by[uid].sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
    const filled = m => { const a = kx[m.id], b = p.kit && p.kit[m.id + "_op"];
      return (a && +a.n > 0 && (!a.by || a.by === uid)) || (b && +b.n > 0); };
    const streak = []; for (const m of list) { if (filled(m)) break; streak.push(m); }
    const last = done[uid], i = last ? streak.findIndex(m => m.id === last) : -1;
    const fresh = i < 0 ? streak : streak.slice(0, i);
    if (fresh.length >= 3 && p.email) out.push({ uid: uid, name: p.name || list[0].op, email: p.email, matches: streak.slice(0, 10) });
  });
  return out;
}
function kitNagDaily() {
  const cfg = fsGet_("config/notify"), f = (cfg && cfg.fields) || {};
  if (f.kitNag && f.kitNag.booleanValue === false) { kitNagStatus_(true, "off", [], ""); return "off"; }
  const cc = (f.adminAlert && f.adminAlert.stringValue ? String(f.adminAlert.stringValue) : "").split(/[,;\s]+/)
    .map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 5);
  const fromName = f.senderName && f.senderName.stringValue ? String(f.senderName.stringValue).slice(0, 80) : "Check Mate";
  const profiles = {}; fsList_("profiles").forEach(p => profiles[p.id] = p);
  const props = PropertiesService.getScriptProperties(), done = {};
  Object.keys(profiles).forEach(uid => { const v = props.getProperty("kitnag_" + uid); if (v) done[uid] = v; });
  const today = Utilities.formatDate(new Date(), "Europe/Athens", "yyyy-MM-dd");
  const plan = kitNagPlan_(fsList_("sched"), fsList_("kitx"), profiles, done, today), sent = [];
  /* the picture under the text: where the «Λίστα» button is (help/img/lista-email.png on the site), sent inside the email */
  let img = null;
  if (plan.length) try { const r = UrlFetchApp.fetch("https://tsimpinosbv.github.io/checkmate/help/img/lista-email.png", { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) img = r.getBlob().setName("lista.png"); } catch (e) {}
  const D = ["Κυρ", "Δευ", "Τρι", "Τετ", "Πεμ", "Παρ", "Σαβ"];
  const day = d => { const [y, m, dd] = d.split("-"); return D[new Date(+y, +m - 1, +dd, 12).getDay()] + " " + dd + "/" + m + "/" + y; };
  plan.forEach(x => {
    const n = x.matches.length;
    const rows = x.matches.map(m => "<tr><td style=\"padding:4px 14px 4px 0;color:#556\">" + esc_(day(m.date)) + (m.time ? " · " + esc_(m.time) : "") +
      "</td><td style=\"padding:4px 14px 4px 0\"><b>" + esc_([m.home, m.away].filter(String).join(" – ")) + "</b></td><td style=\"padding:4px 0;color:#556\">" + esc_(m.vc || "") + "</td></tr>").join("");
    const html = '<div style="font-family:Arial,sans-serif;font-size:15px;color:#14213a;line-height:1.5">' +
      "<p>Γεια σας,</p>" +
      "<p>Παρακαλώ πολύ μην αμελείτε να συμπληρώνετε την check list του αγώνα που σας αντιστοιχεί. " +
      "Δεν έχετε συμπληρώσει τη λίστα " + (n === 3 ? "στους 3 τελευταίους αγώνες" : "στους " + n + " τελευταίους αγώνες") + ":</p>" +
      '<table style="border-collapse:collapse;margin:6px 0 12px">' + rows + "</table>" +
      '<p style="color:#556;font-size:13px">Η λίστα ανοίγει από το κουμπί «Λίστα» στην κάρτα κάθε αγώνα στο Check Mate.</p>' +
      (img ? '<p><img src="cid:lista" width="300" alt="Το κουμπί «Λίστα» στην κάρτα του αγώνα" style="max-width:100%;height:auto;border:1px solid #dde3ee;border-radius:12px"></p>' : "") +
      "<p>Ευχαριστούμε!</p></div>";
    const mail = { to: x.email, subject: "Check Mate: υπενθύμιση για τη λίστα ελέγχου", htmlBody: html, name: fromName };
    if (img) mail.inlineImages = { lista: img };
    const others = cc.filter(a => a.toLowerCase() !== String(x.email).toLowerCase());
    if (others.length) { mail.cc = others.join(","); mail.replyTo = others[0]; }
    MailApp.sendEmail(mail);
    props.setProperty("kitnag_" + x.uid, x.matches[0].id);
    sent.push({ name: String(x.name || ""), email: String(x.email), n: n, cc: mail.cc || "" });
  });
  kitNagStatus_(true, plan.length ? "" : "none", sent, cc.join(", "));
  return plan.length + " υπενθυμίσεις";
}
/* v172: what this morning's check did (config/kitnag, admins only), shown under the checklist panel in Στατιστικά.
   hist keeps the last 15 reminders sent, newest first. */
function kitNagStatus_(ok, info, sent, cc) {
  try {
    const old = fsGet_("config/kitnag"), of = (old && old.fields) || {};
    const prev = ((of.hist && of.hist.arrayValue && of.hist.arrayValue.values) || []).map(v => v.stringValue).filter(Boolean);
    const day = Utilities.formatDate(new Date(), "Europe/Athens", "dd/MM/yyyy");
    const hist = sent.map(x => day + " · " + x.name + " <" + x.email + "> · " + x.n + " αγώνες" + (x.cc ? " · Cc: " + x.cc : "")).concat(prev).slice(0, 15);
    const sv = x => ({ stringValue: String(x) });
    const fields = { at: { integerValue: String(Date.now()) }, ok: { booleanValue: !!ok }, info: sv(info || ""), cc: sv(cc || ""),
      sent: { arrayValue: { values: sent.map(x => ({ mapValue: { fields: { name: sv(x.name), email: sv(x.email), n: { integerValue: String(x.n) } } } })) } },
      hist: { arrayValue: { values: hist.map(sv) } } };
    UrlFetchApp.fetch(FS_ROOT + "/config/kitnag", { method: "patch", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, payload: JSON.stringify({ fields: fields }) });
  } catch (e) {}
}
