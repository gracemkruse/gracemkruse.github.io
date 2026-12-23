// Supabase Edge Function: send-feedback
// A beta tester's message → saved in the feedback table → copied to the "Feedback" tab of the backlog
// sheet through a small Apps Script in that sheet (see sheet-script.gs). Unsent rows (the sheet was
// unreachable) are tried again on the next message.
//
// Settings: SHEET_WEBHOOK_URL (the Apps Script web app URL) and SHEET_WEBHOOK_TOKEN (the same word as TOKEN in
// the script), as function secrets or rows in the private_settings table (018; only server functions can read it).
// Request:  POST { message, type, page, device }   (with the user's sign-in token)
// Response: { ok: true, sent: boolean } or { error }

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const send = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const message = clip(body.message, 4000);
    if (!message) return send({ error: "Write a message first." }, 400);
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: who, error: e0 } = await admin.auth.getUser(token);
    if (e0 || !who?.user) return send({ error: "Sign in first." }, 401);
    const uid = who.user.id;
    const { data: prof } = await admin.from("profiles").select("display_name").eq("id", uid).maybeSingle();
    const name = prof?.display_name || who.user.email || "";
    const type = ["Bug", "Idea", "Confusing"].includes(body.type) ? body.type : "";
    const { error: e1 } = await admin.from("feedback").insert({ owner_id: uid, name, type, page: clip(body.page, 200), device: clip(body.device, 100), message });
    if (e1) throw e1;

    // copy everything not yet in the sheet (this one, plus any that missed before)
    // the sheet's address and token: function secrets if set, else the private_settings table
    const { data: conf } = await admin.from("private_settings").select("name,value").in("name", ["SHEET_WEBHOOK_URL", "SHEET_WEBHOOK_TOKEN"]);
    const pick = (k: string) => Deno.env.get(k) || conf?.find(c => c.name === k)?.value;
    const url = pick("SHEET_WEBHOOK_URL"), secret = pick("SHEET_WEBHOOK_TOKEN");
    if (!url || !secret) return send({ ok: true, sent: false });
    const { data: rows } = await admin.from("feedback").select("id,created_at,name,type,page,device,message").is("sent_at", null).order("id").limit(50);
    if (!rows?.length) return send({ ok: true, sent: true });
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain" }, redirect: "follow",
      body: JSON.stringify({ token: secret, rows: rows.map(x => ({ ...x, created_at: new Date(x.created_at).toISOString().slice(0, 10) })) }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || !out.ok) { console.error("sheet", r.status, out); return send({ ok: true, sent: false }); }
    await admin.from("feedback").update({ sent_at: new Date().toISOString() }).in("id", rows.map(x => x.id));
    return send({ ok: true, sent: true });
  } catch (err) {
    console.error(err);
    return send({ error: "Couldn’t send it. Try again." }, 500);
  }
});
