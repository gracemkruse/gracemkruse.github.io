// Supabase Edge Function: share (B-242)
// Opens share links. Share = PDF + link; the link opens the recipe or list in Kitchen.
// Shares are made by the sharer's app (RLS: own rows). This function does what crosses accounts:
//   peek   {token}           anyone        → { kind, from, title?, photo?, dates?, state: ok|ended|gone }
//   recipe {token}           signed in     → { recipe, mine }   (read-only copy to look at; mine = your copy's id)
//   add    {token}           signed in     → { id }              (copies it into your recipes; once)
//   join   {token}           signed in     → { ok }              (list: adds you; live 24 h)
//   lists  {}                signed in     → [{ token, from, expires_at, dates, items }]   lists shared with you
//   tick   {token, id, extra, in_cart}     → { ok }              (ticks go in the sharer's cart)
//   leave  {token}           signed in     → { ok }              (removes the tab for you)
//   members{token}           sharer        → [{ name, joined_at }]
// The service key lives only in Supabase's function settings.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const send = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const PHOTO = "/storage/v1/object/public/recipe-photos/";
const live = (s: any) => s.kind === "recipe" || (!s.stopped_at && s.expires_at && new Date(s.expires_at) > new Date());

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const URL_ = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const b = await req.json().catch(() => ({}));
    const act = String(b.action || "");
    const token = String(b.token || "").trim();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = jwt ? await db.auth.getUser(jwt) : { data: null };
    const me: string | null = u?.user?.id || null;
    const nameOf = async (id: string) => { const { data } = await db.from("profiles").select("display_name").eq("id", id).maybeSingle(); return (data?.display_name || "").trim() || "A friend"; };
    const getShare = async () => { if (!token) return null; const { data } = await db.from("shares").select("*").eq("token", token).maybeSingle(); return data; };

    if (act === "peek") {
      const s = await getShare();
      if (!s) return send({ state: "gone" });
      const from = await nameOf(s.owner_id);
      if (s.kind === "recipe") {
        const { data: r } = await db.from("recipes").select("title,image_url").eq("id", s.recipe_id).maybeSingle();
        if (!r) return send({ state: "gone", kind: "recipe", from });
        return send({ state: "ok", kind: "recipe", from, title: r.title, photo: r.image_url });
      }
      return send({ state: live(s) ? "ok" : "ended", kind: "list", from, dates: s.dates, expires_at: s.expires_at });
    }

    if (!me) return send({ error: "Sign in first." }, 401);

    if (act === "recipe" || act === "add") {
      const s = await getShare();
      if (!s || s.kind !== "recipe") return send({ error: "gone" }, 404);
      const { data: r } = await db.from("recipes").select("*").eq("id", s.recipe_id).maybeSingle();
      if (!r) return send({ error: "gone" }, 404);
      // already yours: your own recipe, or a copy you added before (even if you've edited it since)
      let mine: string | null = r.owner_id === me ? r.id : null;
      if (!mine) { const { data: c } = await db.from("recipes").select("id").eq("owner_id", me).eq("from_recipe_id", r.id).limit(1); mine = c?.[0]?.id || null; }
      const { data: lines } = await db.from("recipe_ingredients").select("ingredient_id,amount,unit,prep,position,label,section,note,original,alt_ingredient_ids,alt_amounts,ingredients(name,category_id)").eq("recipe_id", r.id).order("position");
      const altIds = [...new Set((lines || []).flatMap((l: any) => l.alt_ingredient_ids || []))];
      const { data: alts } = altIds.length ? await db.from("ingredients").select("id,name,category_id").in("id", altIds) : { data: [] };
      const altById = new Map((alts || []).map((a: any) => [a.id, a]));
      const { data: rt } = await db.from("recipe_tags").select("tags(name)").eq("recipe_id", r.id);
      const tags = (rt || []).map((x: any) => x.tags?.name).filter(Boolean);
      if (act === "recipe") {
        return send({ mine, from: await nameOf(s.owner_id), recipe: {
          id: r.id, title: r.title, image_url: r.image_url, servings: r.servings, total_minutes: r.total_minutes, steps: r.steps || [], notes: r.notes,
          source_url: r.source_url, source_notes: r.source_notes, tags,
          ingredients: (lines || []).map((l: any) => ({ name: l.ingredients?.name || "", label: l.label, amount: l.amount, unit: l.unit, prep: l.prep, section: l.section, note: l.note,
            alts: (l.alt_ingredient_ids || []).map((id: string) => altById.get(id)?.name).filter(Boolean) })) } });
      }
      if (mine) return send({ id: mine, already: true });
      // ---- copy into my recipes ----
      const { data: myCats } = await db.from("categories").select("id,name").eq("owner_id", me);
      const { data: theirCats } = await db.from("categories").select("id,name").eq("owner_id", s.owner_id);
      const catByName = new Map((myCats || []).map((c: any) => [c.name.toLowerCase(), c.id]));
      const theirCat = new Map((theirCats || []).map((c: any) => [c.id, c.name.toLowerCase()]));
      const names = new Map<string, { name: string; category_id: string | null }>();
      const want = (name: string, cat: string | null) => { if (!name) return; const k = name.trim().toLowerCase(); if (!names.has(k)) names.set(k, { name: name.trim(), category_id: cat ? catByName.get(theirCat.get(cat) || "") || null : null }); };
      for (const l of lines || []) { want((l as any).ingredients?.name, (l as any).ingredients?.category_id); for (const id of (l as any).alt_ingredient_ids || []) { const a: any = altById.get(id); if (a) want(a.name, a.category_id); } }
      if (names.size) {
        const { error } = await db.from("ingredients").upsert([...names.values()].map(n => ({ owner_id: me, name: n.name, category_id: n.category_id, stock_status: "not_tracked" })), { onConflict: "owner_id,name_norm", ignoreDuplicates: true });
        if (error) throw error;
      }
      const { data: myIngs } = names.size ? await db.from("ingredients").select("id,name").eq("owner_id", me) : { data: [] };
      const ingByName = new Map((myIngs || []).map((i: any) => [i.name.trim().toLowerCase(), i.id]));
      const idFor = (name?: string) => (name ? ingByName.get(name.trim().toLowerCase()) || null : null);
      const copyPhoto = async (url: string | null) => {
        if (!url || !url.startsWith(URL_ + PHOTO)) return url;
        const src = decodeURIComponent(url.slice((URL_ + PHOTO).length)); const dst = `${me}/${crypto.randomUUID()}.jpg`;
        const { error } = await db.storage.from("recipe-photos").copy(src, dst);
        if (error) { console.warn("photo not copied", error.message); return url; }
        return db.storage.from("recipe-photos").getPublicUrl(dst).data.publicUrl;
      };
      const nid = crypto.randomUUID();
      const { error: e1 } = await db.from("recipes").insert({
        id: nid, owner_id: me, from_recipe_id: r.id, shared_by: await nameOf(s.owner_id), title: r.title, servings: r.servings, total_minutes: r.total_minutes, steps: r.steps, notes: r.notes,
        source_url: r.source_url, source_notes: r.source_notes, step_notes: r.step_notes,
        image_url: await copyPhoto(r.image_url), image_thumb: await copyPhoto(r.image_thumb) });
      if (e1) throw e1;
      const rows = (lines || []).map((l: any) => ({ id: crypto.randomUUID(), owner_id: me, recipe_id: nid, ingredient_id: idFor(l.ingredients?.name),
        amount: l.amount, unit: l.unit, prep: l.prep, position: l.position, label: l.label, section: l.section, note: l.note, original: l.original,
        alt_ingredient_ids: (l.alt_ingredient_ids || []).map((id: string) => idFor((altById.get(id) as any)?.name)).filter(Boolean), alt_amounts: l.alt_amounts }))
        .filter((x: any) => x.ingredient_id);
      if (rows.length) { const { error } = await db.from("recipe_ingredients").insert(rows); if (error) throw error; }
      if (tags.length) {
        await db.from("tags").upsert(tags.map((name: string) => ({ owner_id: me, name })), { onConflict: "owner_id,name_norm", ignoreDuplicates: true });
        const { data: myTags } = await db.from("tags").select("id,name").eq("owner_id", me);
        const want = new Set(tags.map((t: string) => t.toLowerCase()));
        const links = (myTags || []).filter((t: any) => want.has(t.name.toLowerCase())).map((t: any) => ({ recipe_id: nid, tag_id: t.id, owner_id: me }));
        if (links.length) await db.from("recipe_tags").insert(links);
      }
      return send({ id: nid });
    }

    if (act === "join") {
      const s = await getShare();
      if (!s || s.kind !== "list") return send({ error: "gone" }, 404);
      if (!live(s)) return send({ error: "ended" }, 410);
      if (s.owner_id === me) return send({ ok: true, own: true });
      const { error } = await db.from("share_members").upsert({ token, user_id: me, name: await nameOf(me), removed_at: null }, { onConflict: "token,user_id" });
      if (error) throw error;
      return send({ ok: true });
    }

    if (act === "lists") {
      const { data: m } = await db.from("share_members").select("token").eq("user_id", me).is("removed_at", null);
      const toks = (m || []).map((x: any) => x.token); if (!toks.length) return send([]);
      const { data: ss } = await db.from("shares").select("*").in("token", toks);
      const out = [];
      for (const s of (ss || []).filter(live)) {
        // fresh cart state: what's ticked right now, by either of you
        const items = Array.isArray(s.items) ? s.items : [];
        const ingIds = items.filter((i: any) => !i.extra).map((i: any) => i.id), exIds = items.filter((i: any) => i.extra).map((i: any) => i.id);
        const { data: a } = ingIds.length ? await db.from("ingredients").select("id,in_cart").eq("owner_id", s.owner_id).in("id", ingIds) : { data: [] };
        const { data: x } = exIds.length ? await db.from("shopping_extras").select("id,in_cart").eq("owner_id", s.owner_id).in("id", exIds) : { data: [] };
        const cart = new Map([...(a || []), ...(x || [])].map((r: any) => [r.id, r.in_cart]));
        out.push({ token: s.token, from: await nameOf(s.owner_id), expires_at: s.expires_at, dates: s.dates,
          items: items.filter((i: any) => cart.has(i.id)).map((i: any) => ({ ...i, in_cart: !!cart.get(i.id) })) });
      }
      return send(out);
    }

    if (act === "tick") {
      const s = await getShare();
      if (!s || s.kind !== "list" || !live(s)) return send({ error: "ended" }, 410);
      const { data: m } = await db.from("share_members").select("token").eq("token", token).eq("user_id", me).is("removed_at", null).maybeSingle();
      if (!m && s.owner_id !== me) return send({ error: "Not on this list." }, 403);
      const id = String(b.id || ""); if (!(s.items || []).some((i: any) => i.id === id)) return send({ error: "Not on this list." }, 400);
      const { error } = await db.from(b.extra ? "shopping_extras" : "ingredients").update({ in_cart: !!b.in_cart }).eq("owner_id", s.owner_id).eq("id", id);
      if (error) throw error;
      return send({ ok: true });
    }

    if (act === "leave") {
      await db.from("share_members").update({ removed_at: new Date().toISOString() }).eq("token", token).eq("user_id", me);
      return send({ ok: true });
    }

    if (act === "members") {
      const s = await getShare();
      if (!s || s.owner_id !== me) return send([]);
      const { data } = await db.from("share_members").select("name,joined_at").eq("token", token).is("removed_at", null).order("joined_at");
      return send(data || []);
    }

    return send({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error(e);
    return send({ error: "Something went wrong. Try again in a minute." }, 500);
  }
});
