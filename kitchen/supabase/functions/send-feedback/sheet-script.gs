// Paste this into the backlog sheet: Extensions → Apps Script (replace what's there, keep your TOKEN word).
// Then Deploy → Manage deployments → pencil → Version: New version → Deploy (the web app address stays the same).
// The first time, Google asks you to allow sending email as you: allow it.
const TOKEN = "change-me";

function doPost(e) {
  const body = JSON.parse(e.postData.contents || "{}");
  if (body.token !== TOKEN) return out({ ok: false, error: "bad token" });
  // someone joined Kitchen: email the sheet's owner
  if (body.joined) {
    const j = body.joined;
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), `${j.name} joined Kitchen`,
      `${j.name} (${j.email}) joined Kitchen on ${j.date} through ${j.how}.`);
    return out({ ok: true, emailed: true });
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("Feedback");
  for (const r of body.rows || [])
    sheet.appendRow([r.created_at, r.name, r.type, r.page, r.device, r.message, "New", ""]);
  return out({ ok: true });
}
// Run this once from the editor (pick allowEmail in the menu, then Run) so Google asks to let the script send email.
function allowEmail() { MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "Kitchen can email you", "Join emails are set up."); }
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
