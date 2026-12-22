// Paste this into the backlog sheet: Extensions → Apps Script. Change TOKEN, then Deploy → New deployment →
// Web app, Execute as: Me, Who has access: Anyone. Send Claude the web app URL and the TOKEN word.
const TOKEN = "change-me";

function doPost(e) {
  const body = JSON.parse(e.postData.contents || "{}");
  if (body.token !== TOKEN) return out({ ok: false, error: "bad token" });
  const sheet = SpreadsheetApp.getActive().getSheetByName("Feedback");
  for (const r of body.rows || [])
    sheet.appendRow([r.created_at, r.name, r.type, r.page, r.device, r.message, "New", ""]);
  return out({ ok: true });
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
