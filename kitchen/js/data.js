// Data layer. One interface, two backends:
//   • Supabase (real, shared across devices) when config.js has a URL + key
//   • Demo (sample recipes in localStorage) otherwise
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { pantryFor } from "./ingredients.js";
import { parseIngredient, UNITS, toIngredients, splitSteps } from "./parse.js";

export const isDemo = !(SUPABASE_URL && SUPABASE_ANON_KEY);
let sb = null;

export async function init() {
  if (isDemo) return;
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
}

// ---------------- Auth ----------------
const DEMO_SESSION = "kitchen-demo-session";

export async function hasSession() {
  if (isDemo) return safeGet(DEMO_SESSION) === "1";
  const { data } = await sb.auth.getSession();
  return !!data.session;
}

// Sign in by emailed code (no passwords). Only existing accounts get a code; new ones come from an invite.
export async function sendCode(email) {
  email = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That email doesn’t look right.");
  if (isDemo) return;
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) {
    if (/signups? not allowed|not found|user/i.test(error.message)) throw new Error("No account with that email. Kitchen is invite-only; ask Grace for a link.");
    if (/rate|seconds/i.test(error.message)) throw new Error("A code was just sent. Wait a minute, then try again.");
    throw new Error("Couldn’t send a code. Try again.");
  }
}
export async function verifyCode(email, code) {
  code = String(code || "").replace(/\D/g, "");
  if (code.length < 6) throw new Error("Enter the 6-digit code.");
  if (isDemo) { safeSet(DEMO_SESSION, "1"); return; }
  const { error } = await sb.auth.verifyOtp({ email: String(email).trim().toLowerCase(), token: code, type: "email" });
  if (error) throw new Error(/expired/i.test(error.message) ? "That code has expired. Send a new one." : "That code didn’t work. Check it and try again.");
}

// Change your email: a code goes to the new address; entering it makes the switch.
export async function changeEmail(email) {
  email = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That email doesn’t look right.");
  if (isDemo) return;
  const { error } = await sb.auth.updateUser({ email });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) throw new Error("That email already has a Kitchen account.");
    if (/rate|seconds/i.test(error.message)) throw new Error("A code was just sent. Wait a minute, then try again.");
    if (/same/i.test(error.message)) throw new Error("That’s already your email.");
    if (/session/i.test(error.message)) throw new Error("You’ve been signed out on this device. Sign out, sign back in, then try again.");
    throw new Error("Couldn’t send a code. Try again.");
  }
}
export async function confirmEmailChange(email, code) {
  code = String(code || "").replace(/\D/g, "");
  if (code.length < 6) throw new Error("Enter the 6-digit code.");
  if (isDemo) return;
  const { error } = await sb.auth.verifyOtp({ email: String(email).trim().toLowerCase(), token: code, type: "email_change" });
  if (error) throw new Error(/expired/i.test(error.message) ? "That code has expired. Send a new one." : "That code didn’t work. Check it and try again.");
}

// Join from an invite (server function makes the account), then a code is emailed to finish.
export async function join({ code, share, email, name, birth_year, gender }) {
  if (isDemo) return;
  const { data, error } = await sb.functions.invoke("join", { body: { code: code || null, share: share || null, email, name, birth_year: birth_year || null, gender: gender || null } });
  const msg = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error);
  if (msg === "used" || msg === "expired" || msg === "full") { const e = new Error(msg); e.code = msg; throw e; }
  if (msg || error) throw new Error(msg || "Couldn’t join. Try again.");
  await sendCode(email);
}

// ---------------- Profile, invites, account ----------------
export async function getProfile() {
  if (isDemo) return { display_name: "", birth_year: null, gender: null, can_invite: true, onboarded_at: new Date().toISOString(), seeded_at: new Date().toISOString() };
  const { data: s } = await sb.auth.getSession(); const id = s.session?.user?.id;
  const { data, error } = await sb.from("profiles").select("display_name,birth_year,gender,can_invite,onboarded_at,seeded_at").eq("id", id).maybeSingle();
  if (error) throw error;
  return data || { display_name: "", birth_year: null, gender: null, can_invite: false, onboarded_at: null, seeded_at: null };
}
// First sign-in for a new account (not one that came with a library): add the everyday staples
// (all Out) and the starter recipes, once. Marked done first so two open tabs never add them twice.
let seeding = null;
export function seedIfNew() { return (seeding ||= seed().catch(e => { console.error("Starter setup failed", e); return false; })); }
async function seed() {
  if (isDemo) return false;
  const p = await getProfile(); if (p.seeded_at) return false;
  await updateProfile({ seeded_at: new Date().toISOString() });
  const base = new URL("starters/", location.href.split("#")[0]);
  const [st, sp] = await Promise.all([fetch(new URL("starters.json", base)).then(r => r.json()), fetch(new URL("staples.json", base)).then(r => r.json())]);
  const cats = await ensureCategories(); const catId = Object.fromEntries(cats.map(c => [c.name, c.id]));
  const rows = Object.entries(sp.staples).flatMap(([c, names]) => names.map(name => ({ name, category_id: catId[c] || null, stock_status: "out" })));
  const { error } = await sb.from("ingredients").upsert(rows, { onConflict: "owner_id,name_norm", ignoreDuplicates: true }); if (error) throw error;
  for (const { photo, ...r } of st.recipes) {
    let image_url = null;
    if (photo) try { image_url = await uploadPhoto(await fetch(new URL(photo, base)).then(x => x.blob())); } catch (e) { console.warn("Starter photo skipped", e); }
    await saveRecipe({ ...r, id: null, image_url });
  }
  return true;
}

export async function updateProfile(fields) {
  if (isDemo) return;
  const { data: s } = await sb.auth.getSession(); const id = s.session?.user?.id;
  const { error } = await sb.from("profiles").upsert({ id, ...fields }); if (error) throw error;
}
export async function deleteInvite(code) {
  if (isDemo) return;
  const { error } = await sb.from("invites").delete().eq("code", code).is("used_by", null); if (error) throw error;
}
export async function listInvites() {
  if (isDemo) return [];
  const { data, error } = await sb.from("invites").select("code,name,used_by,used_at,expires_at,created_at,with_library,max_uses,uses,invite_joins(name,joined_at)").order("created_at", { ascending: false });
  if (error) throw error; return data;
}
// group: one link for up to 10 people, 7 days, starter recipes only (no library copy)
export async function createInvite(name, { library = false, meals = false, group = false } = {}) {
  if (isDemo) return "demo-invite";
  const row = group
    ? { name: String(name || "").trim() || null, max_uses: 10, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }
    : { name: String(name || "").trim() || null, with_library: !!library, with_meals: !!(library && meals) };
  const { data, error } = await sb.from("invites").insert(row).select("code").single();
  if (error) throw new Error("Couldn’t make an invite."); return data.code;
}
export async function cancelInvite(code) {
  if (isDemo) return;
  const { error } = await sb.from("invites").delete().eq("code", code); if (error) throw error;
}
export async function stopInvite(code) {
  if (isDemo) return;
  const { error } = await sb.rpc("stop_invite", { c: code }); if (error) throw error;
}
export async function copyLibraryTo(email) {
  const { data, error } = await sb.functions.invoke("copy-library", { body: { to_email: email } });
  const msg = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error);
  if (msg || error) throw new Error(msg || "Couldn’t copy."); return data;
}
export async function deleteAccount() {
  if (isDemo) { safeDel(DEMO_KEY); safeDel(DEMO_SESSION); return; }
  const { data, error } = await sb.functions.invoke("delete-account", { body: { confirm: "DELETE" } });
  const msg = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error);
  if (msg || error) throw new Error(msg || "Couldn’t delete the account.");
  await sb.auth.signOut();
}

export async function signOut() {
  if (isDemo) { safeDel(DEMO_SESSION); return; }
  await sb.auth.signOut({ scope: "local" });   // this device only; other devices stay signed in
}

// Who's signed in: { email, name }. The name comes with accounts (profiles); until then it's empty.
export async function me() {
  if (isDemo) return { email: "demo@kitchen", name: "" };
  const { data } = await sb.auth.getSession(); const u = data.session?.user;
  const { data: p } = await sb.from("profiles").select("display_name").eq("id", u?.id).maybeSingle();
  return { email: u?.email || "", name: p?.display_name || u?.user_metadata?.name || "" };
}

// ---------------- Archived recipes (Settings) ----------------
export async function listArchived() {
  if (isDemo) return demo().recipes.filter(r => r.archived_at).map(r => ({ id: r.id, title: r.title, archived_at: r.archived_at })).sort(byTitle);
  const { data, error } = await sb.from("recipes").select("id,title,archived_at").not("archived_at", "is", null).order("title");
  if (error) throw error; return data;
}
export async function restoreRecipe(id) {
  if (isDemo) { const db = demo(); const r = db.recipes.find(x => x.id === id); if (r) r.archived_at = null; saveDemo(db); return; }
  const { error } = await sb.from("recipes").update({ archived_at: null }).eq("id", id); if (error) throw error;
}

// Download my recipes: everything, as one JSON file (your own backup).
export async function exportRecipes() {
  if (isDemo) return { format: "kitchen-export-v1", exported_at: new Date().toISOString(), recipes: demo().recipes };
  const { data, error } = await sb.from("recipes")
    .select("id,title,image_url,servings,total_minutes,steps,notes,source_url,source_notes,archived_at,created_at,recipe_tags(tags(name)),recipe_ingredients(amount,unit,prep,label,position,ingredients(name))")
    .order("title");
  if (error) throw error;
  const recipes = data.map(({ recipe_tags, recipe_ingredients, ...r }) => ({ ...r,
    tags: (recipe_tags || []).map(x => x.tags?.name).filter(Boolean),
    ingredients: (recipe_ingredients || []).sort((a, b) => a.position - b.position).map(x => ({ amount: x.amount, unit: x.unit, name: x.label || x.ingredients?.name || "", list_name: x.ingredients?.name || "", prep: x.prep })) }));
  return { format: "kitchen-export-v1", exported_at: new Date().toISOString(), recipes };
}

// ---------------- Recipes ----------------
// Recipe shape used by the views:
// { id, title, image_url, servings, total_minutes, steps: [], notes, source_url, source_notes,
//   tags: [names], ingredients: [{ amount, unit, name, prep, stock_status }] }

export async function listRecipes() {
  // `words` = everything search should find: title, tags, ingredients, source
  const words = (r, ings) => [r.title, ...r.tags, ...ings, r.source_url, r.source_notes].filter(Boolean).join(" ").toLowerCase();
  if (isDemo) return demo().recipes.filter(r => !r.archived_at).map(r => ({ ...summary(r), words: words(r, r.ingredients.flatMap(g => [g.name, g.label])) })).sort(byTitle);
  const { data, error } = await sb.from("recipes")
    .select("id,title,image_url,image_thumb,servings,total_minutes,source_url,source_notes,recipe_tags(tags(name)),recipe_ingredients(label,ingredients(name))")
    .is("archived_at", null).order("title");
  if (error) throw error;
  return data.map(({ recipe_tags, recipe_ingredients, ...r }) => { r.tags = (recipe_tags || []).map(x => x.tags?.name).filter(Boolean);
    return { ...r, words: words(r, (recipe_ingredients || []).flatMap(x => [x.ingredients?.name, x.label]).filter(Boolean)) }; });
}

export async function listTags() {
  if (isDemo) return [...new Set(demo().recipes.filter(r => !r.archived_at).flatMap(r => r.tags))].sort();
  const { data, error } = await sb.from("tags").select("name,sort").order("sort").order("name");
  if (error) throw error;
  return data.map(t => t.name);
}

// Rename a tag on every recipe. Renaming to a tag that already exists merges the two.
export async function renameTag(from, to) {
  to = String(to || "").trim(); if (!to || norm(to) === norm(from) && to === from) return;
  if (isDemo) { const db = demo(); for (const r of db.recipes) r.tags = [...new Set(r.tags.map(t => (norm(t) === norm(from) ? to : t)))]; saveDemo(db); return; }
  const { data: rows, error } = await sb.from("tags").select("id,name_norm").in("name_norm", [norm(from), norm(to)]); if (error) throw error;
  const old = rows.find(t => t.name_norm === norm(from)), target = rows.find(t => t.name_norm === norm(to));
  if (!old) return;
  if (!target || target.id === old.id) { const { error: e } = await sb.from("tags").update({ name: to }).eq("id", old.id); if (e) throw e; return; }
  const { data: links, error: e1 } = await sb.from("recipe_tags").select("recipe_id").eq("tag_id", old.id); if (e1) throw e1;
  if (links.length) { const { error: e2 } = await sb.from("recipe_tags").upsert(links.map(l => ({ recipe_id: l.recipe_id, tag_id: target.id })), { onConflict: "recipe_id,tag_id", ignoreDuplicates: true }); if (e2) throw e2; }
  const { error: e3 } = await sb.from("tags").delete().eq("id", old.id); if (e3) throw e3;
}
// Tags save as soon as they're added or picked (not only with Save): the tag is made, and an existing recipe gets it right away.
export async function saveTags(recipeId, tags) {
  if (isDemo) { const db = demo(); const r = recipeId && db.recipes.find(x => x.id === recipeId); if (r) { r.tags = canonical(tags, db.recipes.filter(x => x !== r).flatMap(x => x.tags)); saveDemo(db); } return; }
  let rows = [];
  if (tags.length) {
    const { data: existing } = await sb.from("tags").select("name");
    const names = canonical(tags, (existing || []).map(t => t.name));
    const { data, error } = await sb.from("tags").upsert(names.map(name => ({ name })), { onConflict: "owner_id,name_norm" }).select("id"); if (error) throw error; rows = data;
  }
  if (!recipeId) return;
  const { error: e1 } = await sb.from("recipe_tags").delete().eq("recipe_id", recipeId); if (e1) throw e1;
  if (rows.length) { const { error: e2 } = await sb.from("recipe_tags").insert(rows.map(t => ({ recipe_id: recipeId, tag_id: t.id }))); if (e2) throw e2; }
}
// Delete a tag: it comes off every recipe; the recipes stay.
export async function deleteTag(name) {
  if (isDemo) { const db = demo(); for (const r of db.recipes) r.tags = r.tags.filter(t => norm(t) !== norm(name)); saveDemo(db); return; }
  const { error } = await sb.from("tags").delete().eq("name_norm", norm(name)); if (error) throw error;
}

export async function getRecipe(id) {
  if (isDemo) {
    const db = demo(), r = db.recipes.find(x => x.id === id); if (!r) return null;
    const out = structuredClone(r), p = demoPantry(db); out.steps = realSteps(out.steps);
    for (const g of out.ingredients) { g.ingredient_id = norm(g.name); g.stock_status = p[norm(g.name)]?.stock_status || g.stock_status;
      g.alts = (g.alts || []).map(a => { const n = altName(a); return { ...ownAmount(a), name: p[norm(n)]?.name || n, ingredient_id: norm(n), stock_status: p[norm(n)]?.stock_status || "out" }; }); }
    out.step_notes ||= {}; out.cook_notes ||= null;
    return out;
  }
  const { data, error } = await sb.from("recipes")
    .select("*, recipe_tags(tags(name)), recipe_ingredients(amount,unit,prep,label,section,position,note,original,alt_ingredient_ids,alt_amounts, ingredients(id,name,stock_status))")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // the other choices on an "or" line (Pecorino or Parmesan), with their stock
  const altIds = [...new Set((data.recipe_ingredients || []).flatMap(x => x.alt_ingredient_ids || []))];
  const alt = {}; if (altIds.length) { const { data: a, error: ea } = await sb.from("ingredients").select("id,name,stock_status").in("id", altIds); if (ea) throw ea; for (const x of a) alt[x.id] = x; }
  return {
    ...data,
    step_notes: data.step_notes || {}, cook_notes: data.cook_notes || null,
    steps: realSteps(data.steps),
    tags: (data.recipe_tags || []).map(x => x.tags?.name).filter(Boolean),
    ingredients: (data.recipe_ingredients || []).sort((a, b) => a.position - b.position)
      .map(x => ({ amount: x.amount, unit: x.unit, prep: x.prep, name: x.ingredients?.name || "", label: x.label || null, section: x.section || null, ingredient_id: x.ingredients?.id, stock_status: x.ingredients?.stock_status || "not_tracked",
        note: x.note || null, original: x.original || null, alts: (x.alt_ingredient_ids || []).map((id, k) => alt[id] && { ...ownAmount(x.alt_amounts?.[k]), name: alt[id].name, ingredient_id: id, stock_status: alt[id].stock_status || "not_tracked" }).filter(Boolean) })),
  };
}

export async function saveRecipe(input) {
  const r = clean(input);
  if (isDemo) {
    const db = demo();
    linkLines(r.ingredients, Object.values(demoPantry(db)));
    r.tags = canonical(r.tags, db.recipes.filter(x => x.id !== r.id).flatMap(x => x.tags));
    if (r.id) { const i = db.recipes.findIndex(x => x.id === r.id); db.recipes[i] = { ...db.recipes[i], ...r }; }
    else { r.id = uid(); r.created_at = new Date().toISOString(); db.recipes.push(r); }
    // de-dup ingredient names case-insensitively, carrying stock status across recipes
    const status = {}; for (const x of db.recipes) for (const g of x.ingredients) status[norm(g.name)] ??= g.stock_status;
    for (const g of r.ingredients) g.stock_status = status[norm(g.name)] || "not_tracked";
    saveDemo(db); return r.id;
  }
  // a photo on another website gets copied into your own photo storage (sites move or block photos)
  if (r.image_url && !ownPhoto(r.image_url)) { try { r.image_url = await uploadPhoto(await photoFromLink(r.image_url)); } catch (e) { console.warn("Kept the outside photo link", e); } }
  const row = { title: r.title, image_url: r.image_url, servings: r.servings, total_minutes: r.total_minutes, steps: r.steps, notes: r.notes, source_url: r.source_url, source_notes: r.source_notes };
  if (r.step_notes !== undefined) row.step_notes = r.step_notes;     // notes and changes written on steps (left alone when the form saves)
  if (r.cook_notes !== undefined) row.cook_notes = r.cook_notes;
  if (!r.image_url) row.image_thumb = null; else if (thumbs.has(r.image_url)) row.image_thumb = thumbs.get(r.image_url);   // unchanged photo keeps its preview
  let id = r.id;
  if (id) { const { error } = await sb.from("recipes").update(row).eq("id", id); if (error) throw error; }
  else { const { data, error } = await sb.from("recipes").insert(row).select("id").single(); if (error) throw error; id = data.id; }
  // tags (unique per owner by normalized name)
  await sb.from("recipe_tags").delete().eq("recipe_id", id);
  if (r.tags.length) {
    const { data: existing } = await sb.from("tags").select("name");
    r.tags = canonical(r.tags, (existing || []).map(t => t.name));
    const { data: tags, error } = await sb.from("tags").upsert(r.tags.map(name => ({ name })), { onConflict: "owner_id,name_norm" }).select("id");
    if (error) throw error;
    const { error: e2 } = await sb.from("recipe_tags").insert(tags.map(t => ({ recipe_id: id, tag_id: t.id }))); if (e2) throw e2;
  }
  // ingredients (de-duplicated: "Cherry tomatoes" and "cherry tomatoes" are one ingredient)
  await sb.from("recipe_ingredients").delete().eq("recipe_id", id);
  if (r.ingredients.length) {
    linkLines(r.ingredients, await fetchAll(() => sb.from("ingredients").select("name,aliases").order("id")));
    const names = [...new Map(r.ingredients.flatMap(g => [g.name, ...(g.alts || []).map(altName)]).map(n => [norm(n), n])).values()];
    const { data: ings, error } = await sb.from("ingredients").upsert(names.map(name => ({ name })), { onConflict: "owner_id,name_norm", ignoreDuplicates: false }).select("id,name_norm");
    if (error) throw error;
    const idByNorm = Object.fromEntries(ings.map(x => [x.name_norm, x.id]));
    const lines = r.ingredients.map((g, i) => ({ recipe_id: id, ingredient_id: idByNorm[norm(g.name)], amount: g.amount, unit: g.unit, prep: g.prep, label: g.label, section: g.section || null, position: i,
      note: g.note || null, original: g.original || null, ...altColumns(g.alts, a => idByNorm[norm(altName(a))]) }));
    const { error: e3 } = await sb.from("recipe_ingredients").insert(lines); if (e3) throw e3;
  }
  return id;
}

export async function archiveRecipe(id) {
  const at = new Date().toISOString();
  if (isDemo) { const db = demo(); const r = db.recipes.find(x => x.id === id); if (r) r.archived_at = at; saveDemo(db); return; }
  const { error } = await sb.from("recipes").update({ archived_at: at }).eq("id", id);
  if (error) throw error;
}

// Delete for good: the recipe, its ingredient lines and tags, its days on This Week, and its photo if it's in your storage.
export async function deleteRecipe(id) {
  if (isDemo) { const db = demo(); db.recipes = db.recipes.filter(x => x.id !== id); db.meal_plan = (db.meal_plan || []).filter(m => m.recipe_id !== id); saveDemo(db); return; }
  const { data: r } = await sb.from("recipes").select("image_url,image_thumb").eq("id", id).maybeSingle();
  let { error } = await sb.from("meal_plan").delete().eq("recipe_id", id); if (error) throw error;
  ({ error } = await sb.from("recipes").delete().eq("id", id)); if (error) throw error;
  const paths = [r?.image_url, r?.image_thumb].filter(u => u && ownPhoto(u)).map(u => u.split("/storage/v1/object/public/recipe-photos/")[1]).filter(Boolean).map(decodeURIComponent);
  if (paths.length) await sb.storage.from("recipe-photos").remove(paths).catch(() => {});
}

// ---------------- This Week (meal plan) ----------------
// Item shape: { id, date: "YYYY-MM-DD", status: "planned"|"made"|"skipped", recipe: { id, title, total_minutes, tags } }

export async function listWeek(start, end) {
  if (isDemo) {
    const db = demo(), byId = Object.fromEntries(db.recipes.map(r => [r.id, r]));
    return (db.meal_plan || []).filter(m => m.date >= start && m.date <= end && byId[m.recipe_id])
      .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at))
      .map(m => ({ id: m.id, date: m.date, status: m.status, choices: m.choices || {}, scale: Number(m.scale) || 1, recipe: summary(byId[m.recipe_id]) }));
  }
  const { data, error } = await sb.from("meal_plan")
    .select("id,plan_date,status,choices,scale,created_at,recipes(id,title,total_minutes,recipe_tags(tags(name)))")
    .gte("plan_date", start).lte("plan_date", end).order("plan_date").order("created_at");
  if (error) throw error;
  return data.filter(m => m.recipes).map(m => ({ id: m.id, date: m.plan_date, status: m.status, choices: m.choices || {}, scale: Number(m.scale) || 1,
    recipe: { id: m.recipes.id, title: m.recipes.title, total_minutes: m.recipes.total_minutes, tags: (m.recipes.recipe_tags || []).map(x => x.tags?.name).filter(Boolean) } }));
}

export async function addToWeek(recipeId, date, scale = 1) {
  scale = Number(scale) || 1;
  if (isDemo) { const db = demo(); (db.meal_plan ||= []).push({ id: uid(), recipe_id: recipeId, date, status: "planned", scale, created_at: new Date().toISOString() }); saveDemo(db); return; }
  const { error } = await sb.from("meal_plan").insert(scale === 1 ? { recipe_id: recipeId, plan_date: date } : { recipe_id: recipeId, plan_date: date, scale }); if (error) throw error;
}

export async function setMealStatus(id, status) {
  if (isDemo) { const db = demo(); const m = (db.meal_plan || []).find(x => x.id === id); if (m) m.status = status; saveDemo(db); return; }
  const { error } = await sb.from("meal_plan").update({ status }).eq("id", id); if (error) throw error;
}

// An "or" line on a planned meal: which choice this meal uses (Parmesan instead of Pecorino). null = the recipe's first choice.
export async function setMealScale(id, scale) {
  scale = Number(scale) || 1;
  if (isDemo) { const db = demo(); const m = (db.meal_plan || []).find(x => x.id === id); if (m) m.scale = scale; saveDemo(db); return; }
  const { error } = await sb.from("meal_plan").update({ scale }).eq("id", id); if (error) throw error;
}

export async function setMealChoice(mealId, mainId, chosenId) {
  const apply = c => { c = { ...(c || {}) }; if (chosenId && String(chosenId) !== String(mainId)) c[mainId] = chosenId; else delete c[mainId]; return c; };
  if (isDemo) { const db = demo(); const m = (db.meal_plan || []).find(x => x.id === mealId); if (m) m.choices = apply(m.choices); saveDemo(db); return; }
  const { data: m, error } = await sb.from("meal_plan").select("choices").eq("id", mealId).single(); if (error) throw error;
  const { error: e2 } = await sb.from("meal_plan").update({ choices: apply(m.choices) }).eq("id", mealId); if (e2) throw e2;
}

export async function moveMeal(id, date) {
  if (isDemo) { const db = demo(); const m = (db.meal_plan || []).find(x => x.id === id); if (m) m.date = date; saveDemo(db); return; }
  const { error } = await sb.from("meal_plan").update({ plan_date: date }).eq("id", id); if (error) throw error;
}

// Cooked (made) on a day: marks that day's planned meal for this recipe as made, or adds it to that day as made.
// Returns { id, added } so it can be undone.
export async function markCooked(recipeId, date) {
  if (isDemo) {
    const db = demo(); db.meal_plan ||= [];
    const m = db.meal_plan.find(x => x.recipe_id === recipeId && x.date === date && x.status !== "made");
    if (m) { m.status = "made"; saveDemo(db); return { id: m.id, added: false }; }
    const n = { id: uid(), recipe_id: recipeId, date, status: "made", created_at: new Date().toISOString() }; db.meal_plan.push(n); saveDemo(db); return { id: n.id, added: true };
  }
  const { data: rows, error } = await sb.from("meal_plan").select("id").eq("recipe_id", recipeId).eq("plan_date", date).neq("status", "made").limit(1); if (error) throw error;
  if (rows.length) { await setMealStatus(rows[0].id, "made"); return { id: rows[0].id, added: false }; }
  const { data: row, error: e2 } = await sb.from("meal_plan").insert({ recipe_id: recipeId, plan_date: date, status: "made" }).select("id").single(); if (e2) throw e2;
  return { id: row.id, added: true };
}

export async function removeFromWeek(id) {
  if (isDemo) { const db = demo(); db.meal_plan = (db.meal_plan || []).filter(x => x.id !== id); saveDemo(db); return; }
  const { error } = await sb.from("meal_plan").delete().eq("id", id); if (error) throw error;
}

// Times made = meals marked "made" (computed, never a separate counter that can drift).
export async function timesMade(recipeId) {
  if (isDemo) return (demo().meal_plan || []).filter(m => m.recipe_id === recipeId && m.status === "made").length;
  const { count, error } = await sb.from("meal_plan").select("id", { count: "exact", head: true }).eq("recipe_id", recipeId).eq("status", "made");
  if (error) throw error;
  return count || 0;
}

// Copy a past week's meals into another week (same weekdays), as planned.
export async function copyWeek(items, dayShift) {
  const shifted = items.map(m => ({ recipe_id: m.recipe.id, date: shiftDate(m.date, dayShift), scale: m.scale || 1 }));
  if (isDemo) { const db = demo(); for (const s of shifted) (db.meal_plan ||= []).push({ id: uid(), recipe_id: s.recipe_id, date: s.date, status: "planned", scale: s.scale, created_at: new Date().toISOString() }); saveDemo(db); return; }
  if (!shifted.length) return;
  const { error } = await sb.from("meal_plan").insert(shifted.map(s => s.scale === 1 ? { recipe_id: s.recipe_id, plan_date: s.date } : { recipe_id: s.recipe_id, plan_date: s.date, scale: s.scale })); if (error) throw error;
}

// ---------------- Import (Notion → Kitchen) ----------------
// payload = { format:"kitchen-import-v1", recipes:[recipe + archived], pantry:[{name, category, stock_status}] }
// Safe to run twice: recipes whose title already exists are skipped; pantry items update in place.
export async function importAll(payload, progress = () => {}) {
  // every title, archived ones included, so a second run never duplicates
  const titles = isDemo ? demo().recipes.map(r => r.title) : ((await sb.from("recipes").select("title")).data || []).map(r => r.title);
  const existing = new Set(titles.map(norm));
  const todo = payload.recipes.filter(r => !existing.has(norm(r.title)));
  const pantry = payload.pantry || [];
  progress({ phase: "pantry", done: 0, total: pantry.length });
  if (isDemo) {
    const db = demo(), p = demoPantry(db);
    for (const g of pantry) p[norm(g.name)] = { name: g.name, category: g.category, stock_status: g.stock_status, in_cart: false };
    saveDemo(db);
  } else if (pantry.length) {
    const cats = await ensureCategories(), catId = Object.fromEntries(cats.map(c => [c.name, c.id]));
    for (let i = 0; i < pantry.length; i += 100) {
      const rows = firstByNormBy(pantry.slice(i, i + 100), g => g.name).map(g => ({ name: g.name, category_id: catId[g.category] || null, stock_status: g.stock_status }));
      const { error } = await sb.from("ingredients").upsert(rows, { onConflict: "owner_id,name_norm" }); if (error) throw error;
      progress({ phase: "pantry", done: Math.min(i + 100, pantry.length), total: pantry.length });
    }
  }
  let done = 0; const failed = [];
  for (const r of todo) {
    try {
      const id = await saveRecipe({ ...r, id: null });
      if (r.archived) await archiveRecipe(id);
    } catch (e) { console.error(r.title, e); failed.push(r.title); }
    progress({ phase: "recipes", done: ++done, total: todo.length });
  }
  return { added: todo.length - failed.length, skipped: payload.recipes.length - todo.length, failed, pantry: pantry.length };
}
const firstByNormBy = (list, key) => { const m = new Map(); for (const x of list) if (!m.has(norm(key(x)))) m.set(norm(key(x)), x); return [...m.values()]; };

// ---------------- Feedback ----------------
// Beta feedback → the send-feedback Edge Function (saves it, then copies it to the backlog sheet).
export async function sendFeedback(f) {
  if (isDemo) { const db = demo(); (db.feedback ||= []).push({ ...f, created_at: new Date().toISOString() }); saveDemo(db); return; }
  const { data, error } = await sb.functions.invoke("send-feedback", { body: f });
  if (error) throw new Error("Couldn’t send it. Try again.");
  if (data?.error) throw new Error(data.error);
}

// ---------------- Link Import ----------------
// Reads a recipe page through the "recipe-from-link" Edge Function → a draft for the New recipe form.
// Returns { draft, message } — message is set when only part of the recipe could be read.
export async function recipeFromLink(url) {
  if (isDemo) throw new Error("Link import works once Supabase is connected.");
  const { data, error } = await sb.functions.invoke("recipe-from-link", { body: { url } });
  if (error) throw new Error(/not found|404/i.test(error.message || "") ? "Link import isn’t set up yet (the recipe-from-link function)." : "Couldn’t reach the link reader — try again.");
  if (data.error && !data.title) throw new Error(data.error);
  return { message: data.error || "", draft: toDraft(data, url) };
}

// Quick Add: 1–3 photos of a recipe → Claude (recipe-from-photo Edge Function) → a draft for the form.
export async function recipeFromPhotos(files) {
  if (isDemo) throw new Error("Quick Add works once Supabase is connected.");
  const images = [];
  for (const f of [...files].slice(0, 3)) {
    const blob = await shrink(f, 1568);                    // Claude reads up to ~1568px; smaller = faster + cheaper
    const b64 = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.onerror = no; fr.readAsDataURL(blob); });
    images.push({ data: b64, media_type: "image/jpeg" });
  }
  const { data, error } = await sb.functions.invoke("recipe-from-photo", { body: { images } });
  if (error) throw new Error(/not found|404/i.test(error.message || "") ? "Quick Add isn’t set up yet (the recipe-from-photo function)." : "Couldn’t reach the photo reader — try again.");
  if (data.error) throw new Error(data.error);
  return { message: "", draft: toDraft(data, "") };
}

// ---------------- Fill in missing recipes (B-48) ----------------
// Recipes with no method or no ingredients, and what each could be filled from.
export async function listIncomplete() {
  if (isDemo) return demo().recipes.filter(r => !r.archived_at && (!realSteps(r.steps).length || !hasAmounts(r.ingredients)))
    .map(r => ({ id: r.id, title: r.title, source_url: r.source_url || null, source_notes: r.source_notes || null, hasSteps: !!realSteps(r.steps).length, hasIngredients: !!(r.ingredients || []).length, hasAmounts: hasAmounts(r.ingredients) })).sort(byTitle);
  const { data, error } = await sb.from("recipes").select("id,title,source_url,source_notes,steps,recipe_ingredients(amount,unit)").is("archived_at", null).order("title");
  if (error) throw error;
  return data.map(r => ({ id: r.id, title: r.title, source_url: r.source_url, source_notes: r.source_notes, hasSteps: !!realSteps(r.steps).length, hasIngredients: !!(r.recipe_ingredients || []).length, hasAmounts: hasAmounts(r.recipe_ingredients) }))
    .filter(r => !r.hasSteps || !r.hasAmounts);
}

// Fill only what's empty: existing title, photo, tags, ingredients or steps are never replaced —
// unless replaceSteps is set (you chose a page photo for a recipe whose "method" is wrong); then the
// old method text is kept at the end of Notes.
export async function fillRecipe(id, draft, { replaceSteps = false } = {}) {
  const r = await getRecipe(id); if (!r) throw new Error("That recipe is gone.");
  const ings = (draft.ingredients || []).filter(g => g && g.name);
  await saveRecipe({ ...r, id,
    steps: r.steps.length && !(replaceSteps && (draft.steps || []).length) ? r.steps : (draft.steps || []),
    // keep your list unless it's empty or has no amounts at all and the photo/link found amounts
    ingredients: r.ingredients.length && (hasAmounts(r.ingredients) || !hasAmounts(ings)) ? r.ingredients : ings,
    notes: [r.notes || draft.notes || "", replaceSteps && r.steps.length && (draft.steps || []).length ? `Earlier method text: ${r.steps.join(" ")}` : ""].filter(Boolean).join("\n\n"),
    total_minutes: r.total_minutes || draft.total_minutes || "",
    servings: r.servings || draft.servings || "",
    source_notes: r.source_notes || draft.source_notes || "",
    image_url: r.image_url || draft.image_url || "" });
}

function toDraft(data, url) {
  const ingredients = toIngredients(data.ingredients || []);   // headings in the list become sections (B-250)
  return { title: data.title || "", servings: data.servings || "", total_minutes: data.total_minutes || "", image_url: data.image_url || "",
    tags: [], ingredients: ingredients.length ? ingredients : [{}, {}, {}], steps: splitSteps(data.steps || []), notes: data.notes || "",
    source_url: data.source_url || url || "", source_notes: data.source_notes || "" };
}

// ---------------- Photos ----------------
export async function setRecipePhoto(id, url) {
  if (isDemo) { const db = demo(); const r = db.recipes.find(x => x.id === id); if (r) r.image_url = url; saveDemo(db); return; }
  const { error } = await sb.from("recipes").update({ image_url: url, image_thumb: url ? thumbs.get(url) || null : null }).eq("id", id); if (error) throw error;
}
// Photos already in your storage (or saved in this browser). Anything else is on another website.
export const ownPhoto = url => !/^https?:/i.test(url) || url.startsWith(`${SUPABASE_URL}/storage/v1/object/public/recipe-photos/`);
// A photo from another website, fetched by the photo-from-link Edge Function (browsers can't read most of them).
export async function photoFromLink(url) {
  if (isDemo) throw new Error("Photos from other sites work once Supabase is connected.");
  const { data, error } = await sb.functions.invoke("photo-from-link", { body: { url } });
  if (error || !(data instanceof Blob) || !data.type.startsWith("image/")) throw new Error("Couldn’t fetch that photo.");
  return data;
}
// Shrinks the photo in the browser first (phone photos are huge), then stores it.
// Supabase: public "recipe-photos" bucket, one folder per account. Demo: a small data URL.
export async function uploadPhoto(file) {
  const blob = await shrink(file, isDemo ? 800 : 1600);
  if (isDemo) return await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(blob); });
  const url = await storePhoto(blob);
  // a small preview for the gallery (about a tenth of the size); the full photo is used everywhere else
  try { thumbs.set(url, await storePhoto(await shrink(blob, THUMB, 0.72))); } catch (e) { console.warn("No preview made", e); }
  return url;
}
const THUMB = 640;              // gallery preview: longest side in pixels
const thumbs = new Map();       // full photo URL → its preview URL, for the save that follows an upload
async function storePhoto(blob) {
  const { data: s } = await sb.auth.getSession(); const user = s.session?.user?.id; if (!user) throw new Error("Not signed in.");
  const path = `${user}/${uid()}.jpg`;
  const { error } = await sb.storage.from("recipe-photos").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
  if (error) throw new Error(/bucket/i.test(error.message) ? "Photo storage isn’t set up yet (run migration 003)." : error.message);
  return sb.storage.from("recipe-photos").getPublicUrl(path).data.publicUrl;
}
// Older photos get their preview made once, quietly in the background, the first time the gallery shows them.
let backfilling = false;
export async function backfillThumbs(recipes) {
  if (isDemo || backfilling) return; backfilling = true;
  try {
    for (const r of recipes.filter(x => x.image_url && /^https?:/i.test(x.image_url) && ownPhoto(x.image_url) && !x.image_thumb)) {
      try {
        const res = await fetch(r.image_url); if (!res.ok) continue;
        const thumb = await storePhoto(await shrink(await res.blob(), THUMB, 0.72));
        const { error } = await sb.from("recipes").update({ image_thumb: thumb }).eq("id", r.id); if (error) throw error;
        r.image_thumb = thumb;
      } catch (e) { console.warn("Preview skipped for", r.title, e); }
    }
  } finally { backfilling = false; }
}
// Some browsers (Safari, older Chrome) reject the orientation option, so each way of reading the photo falls back to the next (B-142).
async function readImage(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
    try { return await createImageBitmap(file); } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(/heic|heif/i.test(file.type + file.name)
      ? "This browser can’t read HEIC photos. Try it from your phone, or save the photo as JPEG first." : "That file isn’t a photo we can read.")); i.src = url; });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function shrink(file, max, quality = 0.85) {
  const img = await readImage(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error("Couldn’t read that photo."))), "image/jpeg", quality));
}

// ---------------- Shopping List ----------------
// Category order matches the store walk: Produce → Protein → Dairy → Pantry → Herbs & Spices → Household.
export const CATEGORIES = [
  { name: "Produce", icon: "produce", sort: 1 }, { name: "Protein", icon: "protein", sort: 2 }, { name: "Dairy", icon: "dairy", sort: 3 },
  { name: "Pantry", icon: "pantry", sort: 4 }, { name: "Herbs & Spices", icon: "herbs", sort: 5 }, { name: "Household", icon: "household", sort: 6 },
];
const GUESS = [
  ["Pantry", /\b(crushed|canned|paste|dried|stock|broth|flour|sugar|oil|vinegar|coffee|tea|rice|pasta|oats|cereal|honey|bread)\b/], // checked first: "crushed tomatoes" is a can, not produce
  ["Herbs & Spices", /\b(cumin|paprika|peppercorns|black pepper|salt|oregano|thyme|rosemary|basil|parsley|cilantro|dill|mint|sage|bay|cinnamon|nutmeg|chili|chile flakes|turmeric|coriander|curry|vanilla|spices?)\b/],
  ["Produce", /\b(onions?|garlic|shallots?|lemons?|limes?|oranges?|apples?|bananas?|berries|tomato(es)?|potato(es)?|carrots?|celery|peppers?|zucchini|squash|spinach|kale|lettuce|greens|arugula|cabbage|broccoli|cauliflower|mushrooms?|cucumbers?|avocados?|scallions?|leeks?|ginger|herbs?|corn|peas|beans? sprouts|eggplant|fennel|radish(es)?|beets?)\b/],
  ["Protein", /\b(chicken|beef|pork|lamb|turkey|sausage|bacon|guanciale|pancetta|fish|salmon|tuna|shrimp|cod|tofu|tempeh|eggs?)\b/],
  ["Dairy", /\b(milk|butter|cream|yogurt|yoghurt|cheese|cheddar|parmesan|pecorino|feta|mozzarella|ricotta|sour cream|creme fraiche)\b/],
  ["Household", /\b(paper towels?|towels?|soap|detergent|foil|wrap|bags?|sponges?|napkins?|tissues?)\b/],
];
export function guessCategory(name) { const n = norm(name); for (const [cat, re] of GUESS) if (re.test(n)) return cat; return "Pantry"; }

// Everything the three tabs need, in one call.
// Returns { categories:[{id,name,icon,sort}], week:[item], extras:[extra], pantry:[ingredient] }
//   item:  { ingredient_id, name, category, stock_status, in_cart, amounts:[{amount,unit}], recipes:[title] }
//   extra: { id, name, category, in_cart, amount, ingredient_id, stock_status }   (ingredient_id when picked from the pantry)
export async function shoppingData(start, end) {
  const meals = (await listWeek(start, end)).filter(m => m.status !== "made");
  if (isDemo) {
    const db = demo(), p = demoPantry(db), byId = Object.fromEntries(db.recipes.map(r => [r.id, r]));
    const week = collect(meals.flatMap(m => (byId[m.recipe.id]?.ingredients || []).map(g => {
      const main = norm(g.name), alts = g.alts || [], options = [main, ...alts.map(a => norm(altName(a)))], key = chosen(m, main, options);
      const qty = k => { const a = alts[options.indexOf(k) - 1]; return a && ownAmount(a).amount !== undefined ? ownAmount(a) : { amount: g.amount, unit: g.unit }; };
      return { key, name: p[key]?.name || g.name, ...times(qty(key), m.scale), recipe: m.recipe.title, date: m.date, ...pick(p[key]),
        swap: options.length > 1 ? { meal: m.id, main, options: options.map(k => ({ id: k, name: p[k]?.name || k, ...times(qty(k), m.scale) })) } : null }; })));
    const pantry = Object.entries(p).map(([key, v]) => ({ ingredient_id: key, ...v })).sort((a, b) => a.name.localeCompare(b.name));
    return { categories: CATEGORIES.map(c => ({ ...c, id: c.name })), week, extras: (db.extras || []).map(x => ({ ...x, ingredient_id: p[x.ingredient_id] ? x.ingredient_id : null, stock_status: p[x.ingredient_id]?.stock_status })), pantry };
  }
  const categories = await ensureCategories();
  const catName = Object.fromEntries(categories.map(c => [c.id, c.name]));
  const catId = Object.fromEntries(categories.map(c => [c.name, c.id]));
  const ids = [...new Set(meals.map(m => m.recipe.id))];
  let lines = [];
  if (ids.length) {
    const { data, error } = await sb.from("recipe_ingredients").select("recipe_id,amount,unit,alt_ingredient_ids,alt_amounts,ingredients(id,name,stock_status,skip_until,category_id,in_cart)").in("recipe_id", ids);
    if (error) throw error; lines = data;
  }
  const ingAll = await fetchAll(() => sb.from("ingredients").select("id,name,stock_status,skip_until,category_id,in_cart,notes,aliases").order("name").order("id"));
  // give uncategorized ingredients a best-guess category (once)
  const missing = ingAll.filter(i => !i.category_id);
  for (const i of missing) { i.category_id = catId[guessCategory(i.name)]; await sb.from("ingredients").update({ category_id: i.category_id }).eq("id", i.id); }
  const ingById = Object.fromEntries(ingAll.map(i => [i.id, i]));
  const titleById = Object.fromEntries(meals.map(m => [m.recipe.id, m.recipe.title]));
  // one row per planned meal, so a recipe planned twice counts twice and each line knows its day
  const rows = lines.flatMap(l => { const first = ingById[l.ingredients?.id]; if (!first) return [];
    const options = [first.id, ...(l.alt_ingredient_ids || []).filter(id => ingById[id])];
    const qty = id => { const k = (l.alt_ingredient_ids || []).indexOf(id), own = k < 0 ? {} : ownAmount(l.alt_amounts?.[k]); return own.amount !== undefined ? own : { amount: l.amount, unit: l.unit }; };
    return meals.filter(m => m.recipe.id === l.recipe_id).map(m => { const i = ingById[chosen(m, first.id, options)];
      return { key: i.id, name: i.name, ...times(qty(i.id), m.scale), recipe: titleById[l.recipe_id], date: m.date, stock_status: i.stock_status, skip_until: i.skip_until, in_cart: i.in_cart, category: catName[i.category_id] || "Pantry",
        swap: options.length > 1 ? { meal: m.id, main: first.id, options: options.map(id => ({ id, name: ingById[id].name, ...times(qty(id), m.scale) })) } : null }; }); });
  const { data: extras, error: e3 } = await sb.from("shopping_extras").select("id,name,category_id,in_cart,amount,ingredient_id").order("created_at"); if (e3) throw e3;
  return {
    categories,
    week: collect(rows),
    extras: extras.map(x => { const i = ingById[x.ingredient_id]; return { id: x.id, name: i?.name || x.name, in_cart: x.in_cart, amount: x.amount || "", ingredient_id: i ? i.id : null, stock_status: i?.stock_status, category: catName[(i || x).category_id] || "Household" }; }),
    pantry: ingAll.map(i => ({ ingredient_id: i.id, name: i.name, stock_status: i.stock_status, skip_until: i.skip_until, in_cart: i.in_cart, notes: i.notes || "", aliases: i.aliases || [], category: catName[i.category_id] || "Pantry" })),
  };
}
// a planned meal made 2×, 7×…: its amounts times that (in the recipe's own units; the list adds them up)
const times = (q, t = 1) => (t === 1 || q.amount == null ? q : { ...q, amount: q.amount * t });

// merge lines for the same ingredient; sum amounts that share a unit
function collect(rows) {
  const by = new Map();
  for (const r of rows) {
    const it = by.get(r.key) || { ingredient_id: r.key, name: r.name, category: r.category, stock_status: r.stock_status, skip_until: r.skip_until || null, in_cart: !!r.in_cart, amounts: [], recipes: [], lines: [] };
    it.lines.push({ recipe: r.recipe, date: r.date, amount: r.amount ?? null, unit: r.unit || null, swap: r.swap || null });   // for the per-recipe breakdown (swap: an "or" line you can switch)
    const u = (r.unit || "").trim().toLowerCase(); const a = it.amounts.find(x => (x.unit || "").toLowerCase() === u);
    if (a) a.amount = a.amount == null || r.amount == null ? null : a.amount + r.amount; else it.amounts.push({ amount: r.amount ?? null, unit: r.unit || null });
    if (r.recipe && !it.recipes.includes(r.recipe)) it.recipes.push(r.recipe);
    by.set(r.key, it);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}
// the choice a planned meal made on an "or" line, or the recipe's first choice
const chosen = (meal, main, options) => { const c = meal.choices?.[main]; return c && options.some(o => String(o) === String(c)) ? c : main; };
const pick = v => (v ? { stock_status: v.stock_status, skip_until: v.skip_until || null, in_cart: v.in_cart, category: v.category } : { stock_status: "out", in_cart: false, category: "Pantry" });

async function ensureCategories() {
  let { data, error } = await sb.from("categories").select("id,name,icon,sort").order("sort");
  if (error) throw error;
  const have = new Set(data.map(c => norm(c.name)));
  const missing = CATEGORIES.filter(c => !have.has(norm(c.name)));
  if (missing.length) { const r = await sb.from("categories").insert(missing).select("id,name,icon,sort"); if (r.error) throw r.error; data = [...data, ...r.data].sort((a, b) => a.sort - b.sort); }
  return data;
}

// A note on an ingredient: the brand you like, where to find it, what to use instead.
export async function setIngredientNotes(ingredientId, notes) {
  notes = String(notes || "").trim() || null;
  if (isDemo) { const db = demo(); demoPantry(db)[ingredientId].notes = notes || ""; saveDemo(db); return; }
  const { error } = await sb.from("ingredients").update({ notes }).eq("id", ingredientId); if (error) throw error;
}

export async function setStock(ingredientId, status) {
  if (isDemo) { const db = demo(), p = demoPantry(db)[ingredientId]; p.stock_status = status; p.skip_until = null; saveDemo(db); return; }
  const { error } = await sb.from("ingredients").update({ stock_status: status, skip_until: null }).eq("id", ingredientId); if (error) throw error;
}
// Skip: "not buying it this week". Off the Shopping list until `until` (the end of the list's window), then back by itself.
export async function setSkip(ingredientId, until) {
  if (isDemo) { const db = demo(); demoPantry(db)[ingredientId].skip_until = until; saveDemo(db); return; }
  const { error } = await sb.from("ingredients").update({ skip_until: until }).eq("id", ingredientId); if (error) throw error;
}
export async function setInCart(ingredientId, inCart) {
  if (isDemo) { const db = demo(); demoPantry(db)[ingredientId].in_cart = inCart; saveDemo(db); return; }
  const { error } = await sb.from("ingredients").update({ in_cart: inCart }).eq("id", ingredientId); if (error) throw error;
}
export async function setCategory(ingredientId, categoryName) {
  if (isDemo) { const db = demo(); demoPantry(db)[ingredientId].category = categoryName; saveDemo(db); return; }
  const cats = await ensureCategories(); const c = cats.find(x => x.name === categoryName);
  const { error } = await sb.from("ingredients").update({ category_id: c?.id || null }).eq("id", ingredientId); if (error) throw error;
}
// A hand-added item. Picked from the pantry: linked to that ingredient (its category and stock status). amount is free text.
export async function addExtra(name, { ingredient_id = null, category = null, amount = null } = {}) {
  category ||= guessCategory(name) === "Pantry" ? "Household" : guessCategory(name);
  // anything you add by hand goes in your pantry too, so it has a stock status and its own page (B-141, B-173)
  if (!ingredient_id) { ingredient_id = await ensureIngredient(name, { category }); }
  if (isDemo) { const db = demo(); (db.extras ||= []).push({ id: uid(), name: name.trim(), category, in_cart: false, ingredient_id, amount: amount || "" }); saveDemo(db); return; }
  const cats = await ensureCategories(); const c = cats.find(x => x.name === category);
  const { error } = await sb.from("shopping_extras").insert({ name: name.trim(), category_id: c?.id || null, ingredient_id, amount: amount || null }); if (error) throw error;
}
export async function setExtraAmount(id, amount) {
  if (isDemo) { const db = demo(); const x = (db.extras || []).find(e => e.id === id); if (x) x.amount = amount; saveDemo(db); return; }
  const { error } = await sb.from("shopping_extras").update({ amount: amount || null }).eq("id", id); if (error) throw error;
}
export async function setExtraInCart(id, inCart) {
  if (isDemo) { const db = demo(); const x = (db.extras || []).find(e => e.id === id); if (x) x.in_cart = inCart; saveDemo(db); return; }
  const { error } = await sb.from("shopping_extras").update({ in_cart: inCart }).eq("id", id); if (error) throw error;
}
// An item added before every hand-added item had a pantry entry: give it one now. Returns the ingredient id.
export async function linkExtra(id) {
  if (isDemo) { const db = demo(), x = (db.extras || []).find(e => e.id === id); const k = await ensureIngredient(x.name, { category: x.category }); const db2 = demo(); const x2 = db2.extras.find(e => e.id === id); x2.ingredient_id = k; saveDemo(db2); return k; }
  const { data: x, error } = await sb.from("shopping_extras").select("name").eq("id", id).single(); if (error) throw error;
  const ing = await ensureIngredient(x.name);
  const r = await sb.from("shopping_extras").update({ ingredient_id: ing }).eq("id", id); if (r.error) throw r.error;
  return ing;
}
// Put a removed item back (Undo).
export async function restoreExtra(x) {
  if (isDemo) { const db = demo(); (db.extras ||= []).push(x); saveDemo(db); return; }
  const cats = await ensureCategories(); const c = cats.find(k => k.name === x.category);
  const { error } = await sb.from("shopping_extras").insert({ name: x.name, category_id: c?.id || null, ingredient_id: x.ingredient_id || null, amount: x.amount || null, in_cart: !!x.in_cart }); if (error) throw error;
}
export async function removeExtra(id) {
  if (isDemo) { const db = demo(); db.extras = (db.extras || []).filter(e => e.id !== id); saveDemo(db); return; }
  const { error } = await sb.from("shopping_extras").delete().eq("id", id); if (error) throw error;
}
// Done shopping: everything in the cart is now in stock; checked extras are cleared.
export async function finishShopping(ingredientIds, linkedExtras = []) {
  ingredientIds = [...new Set([...ingredientIds, ...linkedExtras])];   // pantry items added by hand are in stock now too
  if (isDemo) { const db = demo(), p = demoPantry(db); for (const k of ingredientIds) if (p[k]) { p[k].stock_status = "in_stock"; p[k].in_cart = false; } db.extras = (db.extras || []).filter(x => !x.in_cart); saveDemo(db); return; }
  if (ingredientIds.length) { const { error } = await sb.from("ingredients").update({ stock_status: "in_stock", in_cart: false }).in("id", ingredientIds); if (error) throw error; }
  const { error: e2 } = await sb.from("shopping_extras").delete().eq("in_cart", true); if (e2) throw e2;
}
// ---------------- Ingredient editing (Pantry) ----------------
// Supabase returns at most 1000 rows per request; page through bigger tables.
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999); if (error) throw error;
    out.push(...data); if (data.length < 1000) return out;
  }
}

// How many recipe lines use each ingredient: { [ingredient_id]: n }
export async function ingredientUses() {
  if (isDemo) { const n = {}; for (const r of demo().recipes) for (const g of r.ingredients) n[norm(g.name)] = (n[norm(g.name)] || 0) + 1; return n; }
  const rows = await fetchAll(() => sb.from("recipe_ingredients").select("ingredient_id").order("id"));
  const n = {}; for (const r of rows) n[r.ingredient_id] = (n[r.ingredient_id] || 0) + 1; return n;
}

// [{ id, title, label }] — the recipes that use this ingredient, and how each one words it (label, when it differs)
export async function ingredientRecipes(id) {
  if (isDemo) return demo().recipes.filter(r => !r.archived_at && r.ingredients.some(g => norm(g.name) === id)).map(r => ({ id: r.id, title: r.title, label: r.ingredients.find(g => norm(g.name) === id)?.label || null })).sort(byTitle);
  const { data, error } = await sb.from("recipe_ingredients").select("label,recipes(id,title,archived_at)").eq("ingredient_id", id); if (error) throw error;
  const seen = new Map(); for (const x of data) if (x.recipes && !x.recipes.archived_at && !seen.has(x.recipes.id)) seen.set(x.recipes.id, { id: x.recipes.id, title: x.recipes.title, label: x.label || null });
  return [...seen.values()].sort(byTitle);
}

// Rename. If another ingredient already has that name, the two are merged. Returns the id that remains.
export async function renameIngredient(id, newName) {
  const name = String(newName || "").trim(); if (!name) throw new Error("Give it a name.");
  if (isDemo) {
    const db = demo(), p = demoPantry(db), k = norm(name);
    if (k === id) { p[id].aliases = addAliases(p[id].aliases, p[id].name).filter(a => norm(a) !== k); p[id].name = name; for (const r of db.recipes) for (const g of r.ingredients) if (norm(g.name) === id) g.name = name; saveDemo(db); return id; }
    if (p[k]) { await mergeIngredients(k, [id], { keepPrep: true }); return k; }
    p[k] = { ...p[id], name, aliases: addAliases(p[id].aliases, p[id].name) }; delete p[id];
    for (const x of db.extras || []) if (x.ingredient_id === id) x.ingredient_id = k;
    for (const r of db.recipes) for (const g of r.ingredients) if (norm(g.name) === id) g.name = name;
    saveDemo(db); return k;
  }
  const { data: other } = await sb.from("ingredients").select("id").eq("name_norm", norm(name)).neq("id", id).limit(1);
  if (other?.length) { await mergeIngredients(other[0].id, [id], { keepPrep: true }); return other[0].id; }
  const { data: cur } = await sb.from("ingredients").select("name,aliases").eq("id", id).single();
  const aliases = addAliases(cur?.aliases, cur && norm(cur.name) !== norm(name) ? cur.name : []).filter(a => norm(a) !== norm(name));
  const { error } = await sb.from("ingredients").update({ name, aliases }).eq("id", id); if (error) throw error;
  return id;
}

// Merge sources into target: recipe lines move over (and keep their own wording),
// stock carries over if the target wasn't tracked, then the sources are removed.
export async function mergeIngredients(targetId, sourceIds, { keepPrep = false } = {}) {
  sourceIds = sourceIds.filter(x => x !== targetId); if (!sourceIds.length) return;
  if (isDemo) {
    const db = demo(), p = demoPantry(db), t = p[targetId];
    for (const sid of sourceIds) {
      const src = p[sid]; if (!src) continue;
      for (const r of db.recipes) for (const g of r.ingredients) if (norm(g.name) === sid) { if (!keepPrep) g.label ||= g.name; g.name = t.name; }
      if (t.stock_status === "not_tracked" && src.stock_status !== "not_tracked") t.stock_status = src.stock_status;
      t.in_cart = t.in_cart || src.in_cart; t.aliases = addAliases(t.aliases, src.name, src.aliases || []);
      for (const x of db.extras || []) if (x.ingredient_id === sid) x.ingredient_id = targetId;
      delete p[sid];
    }
    saveDemo(db); return;
  }
  const { data: ings, error } = await sb.from("ingredients").select("id,name,stock_status,in_cart,aliases").in("id", [targetId, ...sourceIds]); if (error) throw error;
  const t = ings.find(x => x.id === targetId); if (!t) throw new Error("That ingredient is gone.");
  let stock = t.stock_status, cart = t.in_cart, aliases = t.aliases || [];
  for (const src of ings.filter(x => x.id !== targetId)) {
    // the recipes keep saying what they said ("Lemon zest"); only the list name changes (B-144)
    if (!keepPrep && norm(src.name) !== norm(t.name)) { const r0 = await sb.from("recipe_ingredients").update({ label: src.name }).eq("ingredient_id", src.id).is("label", null); if (r0.error) throw r0.error; }
    const r1 = await sb.from("recipe_ingredients").update({ ingredient_id: targetId }).eq("ingredient_id", src.id); if (r1.error) throw r1.error;
    if (stock === "not_tracked" && src.stock_status !== "not_tracked") stock = src.stock_status;
    cart = cart || src.in_cart; aliases = addAliases(aliases, src.name, src.aliases || []);
    const rx = await sb.from("shopping_extras").update({ ingredient_id: targetId }).eq("ingredient_id", src.id); if (rx.error) throw rx.error;
    const r2 = await sb.from("ingredients").delete().eq("id", src.id); if (r2.error) throw r2.error;
  }
  aliases = aliases.filter(a => norm(a) !== norm(t.name));
  const r3 = await sb.from("ingredients").update({ stock_status: stock, in_cart: cart, aliases }).eq("id", targetId); if (r3.error) throw r3.error;
}

// Merge one suggested group into a single ingredient called `name` (the closest existing one is kept and renamed).
export async function mergeGroup(name, members, pantry) {
  const want = norm(name);
  let target = members.find(i => norm(i.name) === want) || pantry.find(i => norm(i.name) === want);
  const sources = members.filter(i => i !== target).map(i => String(i.ingredient_id));
  if (!target) { target = members[0]; sources.shift(); }
  await mergeIngredients(String(target.ingredient_id), sources);
  if (target.name !== name) await renameIngredient(String(target.ingredient_id), name);
}

// Remove an ingredient that no recipe uses.
export async function deleteIngredient(id) {
  if (isDemo) { const db = demo(); if (db.recipes.some(r => r.ingredients.some(g => norm(g.name) === id || (g.alts || []).some(a => norm(altName(a)) === id)))) throw new Error("It’s still used in a recipe."); delete demoPantry(db)[id]; saveDemo(db); return; }
  const { error } = await sb.from("ingredients").delete().eq("id", id); if (error) throw new Error("It’s still used in a recipe.");
}

// Demo: one pantry entry per unique ingredient name, built from the recipes.
function demoPantry(db) {
  db.pantry ||= {};
  for (const r of db.recipes) for (const g of r.ingredients) for (const n of [g.name, ...(g.alts || []).map(altName)]) { const k = norm(n); db.pantry[k] ||= { name: n, stock_status: n === g.name ? g.stock_status || "out" : "out", category: guessCategory(n), in_cart: false }; }
  return db.pantry;
}

function shiftDate(iso, days) { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); }

// ---------------- helpers ----------------
const norm = s => String(s || "").trim().toLowerCase();
// Notion templates left empty numbered lines ("1.") as a fake method; they don't count as steps.
// An ingredient list with no amounts or units anywhere (Notion's grocery links) needs filling too.
const hasAmounts = ings => (ings || []).some(g => g.amount != null || (g.unit && String(g.unit).trim()));
const realSteps = steps => (steps || []).filter(s => !/^[\d.\s]*$/.test(String(s)));
const byTitle = (a, b) => a.title.localeCompare(b.title);
const firstByNorm = list => { const m = new Map(); for (const x of list) if (!m.has(norm(x))) m.set(norm(x), x); return [...m.values()]; };
// Snap names to the spelling that already exists ("soup" → "Soup").
const canonical = (names, existing) => { const m = new Map(existing.map(e => [norm(e), e])); return firstByNorm(names.map(n => m.get(norm(n)) || n)); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const summary = r => ({ id: r.id, title: r.title, image_url: r.image_url, servings: r.servings, total_minutes: r.total_minutes, tags: r.tags });
// B-144: a recipe line keeps its own wording (label) and goes on the list under a simple pantry name.
// Lines arrive either as { name: wording, item?: pantry name } (form, links, photos) or, already linked,
// as { name: pantry name, label: wording } (a saved recipe passed back in).
function linkLines(lines, pantry) {
  const names = pantry.map(p => p.name), aliases = aliasMap(pantry);
  const find = w => { const it = pantryFor(w, names, aliases); if (!names.some(n => norm(n) === norm(it))) names.push(it); return it; };
  for (const g of lines) {
    const written = g.label || g.name;
    // B-33: a newly written "Pecorino or Parmesan" is one line with choices: the first one, plus the others
    const ors = g.fresh ? orChoices(written) : null;
    // a choice can bring its own amount: "6 thyme sprigs or 1 rosemary sprig"
    const first = ors ? unitAtEnd({ amount: g.amount, unit: g.unit, name: ors[0] }) : null;
    if (first) g.unit = first.unit;
    const item = ors ? find(first.name) : g.label ? g.name : g.item || find(written);
    if (!names.some(n => norm(n) === norm(item))) names.push(item);
    if (ors) g.alts = ors.slice(1).map(o => { const q = /^[\d½¼¾⅓⅔]/.test(o) ? unitAtEnd(parseIngredient(o) || { name: o }) : { name: o };
      return { name: find(q.name), ...(q.amount != null ? { amount: q.amount, unit: q.unit || null } : {}) }; }).filter(a => norm(a.name) !== norm(item));
    const words = first && first.name !== ors[0] ? written.replace(ors[0], first.name) : written;   // "Thyme sprigs or …" → "Thyme or …" (sprigs is the unit now)
    g.name = item; g.label = norm(words) === norm(item) ? null : words; delete g.item; delete g.fresh;
  }
}
// "Pecorino or Parmesan" → ["Pecorino", "Parmesan"]; "lemon or lime juice" → ["Lemon juice", "Lime juice"]. null when there's no "or".
// "Rosemary sprig" with no unit → unit sprig, name Rosemary
function unitAtEnd(q) { const m = String(q.name || "").match(/^(.+?)\s+([A-Za-z]+)$/); const u = m && !q.unit && q.amount != null && UNITS[m[2].toLowerCase()];
  return u ? { ...q, unit: u, name: m[1][0].toUpperCase() + m[1].slice(1) } : q; }
// an "or" choice: a name, or { name, amount, unit } when it has its own amount
const altName = a => (typeof a === "string" ? a : a?.name || "");
const ownAmount = a => (a && typeof a === "object" && (a.amount != null || a.unit) ? { amount: a.amount == null ? null : Number(a.amount), unit: a.unit || null } : {});
const altColumns = (alts, idOf) => { alts = (alts || []).map(a => ({ id: idOf(a), own: ownAmount(a) })).filter(a => a.id);
  return { alt_ingredient_ids: alts.map(a => a.id), alt_amounts: alts.some(a => a.own.amount !== undefined) ? alts.map(a => (a.own.amount !== undefined ? a.own : null)) : null }; };
function orChoices(name) {
  const parts = String(name || "").split(/\s+or\s+/i).map(x => x.trim()).filter(Boolean);
  if (parts.length < 2 || parts.some(x => x.split(/\s+/).length > 4)) return null;
  const last = parts[parts.length - 1].split(/\s+/);
  // single words share the last choice's ending: "lemon or lime juice", "chicken or vegetable stock"
  const out = parts.map((x, i) => i < parts.length - 1 && !/\s/.test(x) && last.length > 1 ? `${x} ${last.slice(1).join(" ")}` : x);
  return out.map(x => x[0].toUpperCase() + x.slice(1));
}
// Names an ingredient used to have (merged or renamed away), so they find it again (B-143).
const aliasMap = pantry => { const m = new Map(); for (const p of pantry) for (const a of p.aliases || []) m.set(norm(a), p.name); return m; };
const addAliases = (have, ...more) => [...new Set([...(have || []), ...more.flat()].map(x => String(x || "").trim()).filter(Boolean))];

// Find the pantry ingredient for a name (exact, an old name, or the same thing), or make one. Returns its id.
export async function ensureIngredient(name, { category = null, stock_status = "out" } = {}) {
  name = String(name || "").trim(); if (!name) throw new Error("Give it a name.");
  if (isDemo) {
    const db = demo(), p = demoPantry(db), list = Object.values(p);
    const pick = pantryFor(name, list.map(x => x.name), aliasMap(list)), k = norm(pick);
    p[k] ||= { name: pick, category: category || guessCategory(pick), stock_status, in_cart: false, aliases: [] };
    saveDemo(db); return k;
  }
  const all = await fetchAll(() => sb.from("ingredients").select("id,name,aliases").order("id"));
  const pick = pantryFor(name, all.map(x => x.name), aliasMap(all));
  const found = all.find(x => norm(x.name) === norm(pick)); if (found) return found.id;
  const cats = await ensureCategories(); const c = cats.find(x => x.name === (category || guessCategory(pick)));
  const { data, error } = await sb.from("ingredients").insert({ name: pick, category_id: c?.id || null, stock_status }).select("id").single(); if (error) throw error;
  return data.id;
}

function clean(r) {
  const num = v => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
  const str = v => (v == null ? null : String(v).trim() || null);
  return {
    id: r.id || null,
    title: String(r.title || "").trim(),
    image_url: str(r.image_url),
    servings: num(r.servings) ? Math.max(1, Math.round(num(r.servings))) : null,   // optional
    total_minutes: num(r.total_minutes) ? Math.round(num(r.total_minutes)) : null,
    steps: (r.steps || []).map(s => String(s).trim()).filter(Boolean),
    notes: str(r.notes), source_url: str(r.source_url), source_notes: str(r.source_notes),
    // written on the recipe page: notes and changes on steps (by the step's text), and notes for next time. Left out when not given.
    ...(r.step_notes !== undefined ? { step_notes: Object.fromEntries(Object.entries(r.step_notes || {}).filter(([k, v]) => (r.steps || []).some(s => String(s).trim() === k) && (str(v?.note) || str(v?.original))).map(([k, v]) => [k, { note: str(v.note), original: str(v.original) }])) } : {}),
    ...(r.cook_notes !== undefined ? { cook_notes: str(r.cook_notes) } : {}),
    tags: firstByNorm((r.tags || []).map(t => String(t).trim()).filter(Boolean)),
    ingredients: (r.ingredients || []).filter(g => String(g.name || "").trim())
      .map(g => ({ amount: num(g.amount), unit: str(g.unit), name: String(g.name).trim(), label: str(g.label), section: str(g.section), item: str(g.item), prep: str(g.prep), stock_status: g.stock_status || "out",
        note: str(g.note), original: str(g.original), alts: (g.alts || []).map(a => ({ name: str(altName(a)), ...ownAmount(a) })).filter(a => a.name), fresh: !g.ingredient_id && !g.label })),
  };
}
function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
function safeDel(k) { try { localStorage.removeItem(k); } catch {} }

// ---------------- Demo backend ----------------
const DEMO_KEY = "kitchen-demo-v1";
let memoryDb = null;
function demo() {
  if (memoryDb) return memoryDb;
  const raw = safeGet(DEMO_KEY);
  memoryDb = raw ? JSON.parse(raw) : { recipes: SEED };
  if (!memoryDb.meal_plan) memoryDb.meal_plan = seedWeek();
  if (!raw || !JSON.parse(raw).meal_plan) saveDemo(memoryDb);
  return memoryDb;
}
function saveDemo(db) { memoryDb = db; safeSet(DEMO_KEY, JSON.stringify(db)); }
function seedWeek() {
  const now = new Date(), mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const day = n => { const d = new Date(mon); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const at = new Date().toISOString();
  return [["lemon-chicken", 0, "made"], ["pasta-e-fagioli", 1, "planned"], ["miso-soup", 1, "planned"], ["shakshuka", 3, "planned"], ["fish-tacos", 8, "planned"], ["lemon-chicken", 9, "planned"], ["focaccia", 5, "planned"], ["tomato-pie", 6, "planned"],
          ["cacio-e-pepe", -7, "made"], ["minestrone", -6, "made"], ["lemon-chicken", -4, "planned"]]
    .map(([recipe_id, n, status], i) => ({ id: "seed-" + i, recipe_id, date: day(n), status, created_at: at }));
}

const ing = (amount, unit, name, prep, stock_status = "out") => ({ amount, unit, name, prep, stock_status });
const SEED = [
  { id: "pasta-e-fagioli", title: "Pasta e Fagioli", servings: 4, total_minutes: 45, tags: ["Soup", "Pasta", "Weeknight"], source_url: "https://cooking.nytimes.com", notes: "Double the garlic. Parmesan rind in the pot if we have one.",
    ingredients: [ing(2, "tbsp", "Olive oil", null, "in_stock"), ing(1, null, "Onion", "diced", "low"), ing(3, "cloves", "Garlic", "minced", "in_stock"), ing(1, "can", "White beans", "drained", "out"), ing(1, "cup", "Ditalini", null, "in_stock"), ing(4, "cups", "Stock", null, "low")],
    steps: ["Warm the oil in a heavy pot. Add the onion; cook until soft, about 8 minutes.", "Add the garlic and cook 1 minute, until fragrant.", "Add the beans and stock. Simmer 15 minutes; mash a ladleful against the pot.", "Stir in the pasta and cook until tender. Season and serve."] },
  { id: "lemon-chicken", title: "Lemon Chicken", servings: 4, total_minutes: 40, tags: ["Weeknight"], notes: "Crisp the skin first.",
    ingredients: [ing(2, "lb", "Chicken thighs", null, "out"), ing(2, null, "Lemons", "sliced", "out"), ing(1, "tbsp", "Olive oil", null, "in_stock"), ing(4, "cloves", "Garlic", "smashed", "in_stock")],
    steps: ["Heat oven to 425°F.", "Brown the chicken skin-side down in an oven-safe pan.", "Add lemons and garlic, then roast 25 minutes."] },
  { id: "shakshuka", title: "Shakshuka", servings: 2, total_minutes: 30, tags: ["Weeknight", "Vegetarian"],
    ingredients: [ing(1, "can", "Crushed tomatoes"), ing(1, null, "Red pepper", "sliced"), ing(4, null, "Eggs", null, "low"), ing(1, "tsp", "Cumin", null, "in_stock"), ing(2, "oz", "Feta", "crumbled", "out")],
    steps: ["Soften the pepper in oil.", "Add tomatoes and cumin; simmer 10 minutes.", "Make wells and crack in the eggs. Cover until set.", "Top with feta."] },
  { id: "focaccia", title: "Focaccia", servings: 8, total_minutes: 180, tags: ["Baking"],
    ingredients: [ing(4, "cups", "Bread flour", null, "low"), ing(2, "tsp", "Yeast", null, "in_stock"), ing(2, "cups", "Water", "warm"), ing(0.25, "cup", "Olive oil", null, "in_stock"), ing(1, "tsp", "Flaky salt")],
    steps: ["Mix flour, yeast, water and salt into a shaggy dough.", "Rest 2 hours, folding twice.", "Press into an oiled pan, dimple, and bake at 450°F for 25 minutes."] },
  { id: "minestrone", title: "Minestrone", servings: 6, total_minutes: 50, tags: ["Soup", "Vegetarian"],
    ingredients: [ing(1, null, "Onion", "diced", "low"), ing(2, null, "Carrots", "diced"), ing(1, "can", "White beans", null, "out"), ing(6, "cups", "Stock", null, "low"), ing(1, "cup", "Ditalini", null, "in_stock")],
    steps: ["Sweat the vegetables in oil.", "Add stock and beans; simmer 20 minutes.", "Add pasta and cook until tender."] },
  { id: "miso-soup", title: "Miso Soup", servings: 2, total_minutes: 20, tags: ["Soup", "Weeknight"],
    ingredients: [ing(4, "cups", "Dashi"), ing(3, "tbsp", "White miso"), ing(7, "oz", "Silken tofu", "cubed"), ing(2, null, "Scallions", "sliced")],
    steps: ["Warm the dashi without boiling.", "Whisk in the miso off the heat.", "Add tofu and scallions."] },
  { id: "tomato-pie", title: "Tomato Pie", servings: 6, total_minutes: 60, tags: ["Baking"],
    ingredients: [ing(2, "lb", "Tomatoes", "sliced"), ing(1, null, "Pie crust", "blind-baked"), ing(1, "cup", "Cheddar", "grated")],
    steps: ["Salt and drain the tomatoes.", "Layer into the crust with cheese.", "Bake at 375°F for 35 minutes."] },
  { id: "fish-tacos", title: "Fish Tacos", servings: 4, total_minutes: 30, tags: ["Weeknight"],
    ingredients: [ing(1, "lb", "White fish"), ing(8, null, "Corn tortillas"), { ...ing(1, null, "Lemons", "cut in wedges"), label: "Lemon or lime", alts: ["Limes"] }, ing(2, "cups", "Cabbage", "shredded")],
    steps: ["Season the fish and sear 3 minutes a side.", "Warm the tortillas.", "Fill with fish and cabbage; squeeze the lemon over."] },
  { id: "cacio-e-pepe", title: "Cacio e Pepe", servings: 2, total_minutes: 20, tags: ["Pasta", "Weeknight"],
    ingredients: [ing(8, "oz", "Spaghetti"), { ...ing(1, "cup", "Pecorino", "finely grated"), label: "Pecorino or Parmesan", alts: ["Parmesan"] }, ing(2, "tsp", "Black pepper", "coarsely ground", "in_stock")],
    steps: ["Cook pasta in less water than usual; save a cup.", "Toast the pepper, add a splash of pasta water.", "Toss pasta with cheese and water off the heat until glossy."] },
];

// ---------- Sharing (B-242): Share sends the PDF and a link that opens it in Kitchen ----------
const LIST_HOURS = 24;
const newToken = () => { const a = "abcdefghjkmnpqrstuvwxyz23456789", r = crypto.getRandomValues(new Uint8Array(8)); return [...r].map(x => a[x % a.length]).join(""); };
export const shareUrl = token => `${location.origin}${location.pathname}#/s/${token}`;
// A link is ready before Share is tapped (phones only open the share sheet straight after a tap),
// but nothing is saved until the share sheet actually sends: cancel, and no link exists.
// A recipe keeps one link for good (no expiry, no stop); it ends only if the recipe is deleted.
export async function recipeShare(recipeId) {
  if (isDemo) return null;
  const { data } = await sb.from("shares").select("token").eq("kind", "recipe").eq("recipe_id", recipeId).limit(1);
  if (data?.[0]) return { token: data[0].token, save: async () => {} };
  const token = newToken();
  return { token, save: async () => { const { error } = await sb.from("shares").insert({ token, kind: "recipe", recipe_id: recipeId }); if (error && error.code !== "23505") throw error; } };
}
// your shopping list's live link (one at a time), or null
export async function myListShare() {
  if (isDemo) return null;
  const { data } = await sb.from("shares").select("token,expires_at,created_at").eq("kind", "list").is("stopped_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1);
  return data?.[0] || null;
}
// Share a list: the live link if there is one (still 24 h from when it was first sent), or a new one
export async function listShare() {
  if (isDemo) return null;
  const cur = await myListShare();
  const token = cur?.token || newToken();
  return { token, save: async (items, dates) => {
    if (cur) return pushListItems(token, items, dates);
    const { error } = await sb.from("shares").insert({ token, kind: "list", items, dates, expires_at: new Date(Date.now() + LIST_HOURS * 3600e3).toISOString() }); if (error) throw error;
  } };
}
// the sharer's app keeps the shared list current whenever her list shows
export async function pushListItems(token, items, dates) {
  const { error } = await sb.from("shares").update({ items, dates }).eq("token", token); if (error) throw error;
}
export async function stopListShare(token) {
  // one shared list at a time: stopping ends any that are still live
  const { error } = await sb.from("shares").update({ stopped_at: new Date().toISOString() }).eq("kind", "list").is("stopped_at", null); if (error) throw error;
}
export async function listMembers(token) {
  const { data, error } = await sb.from("share_members").select("name,joined_at").eq("token", token).is("removed_at", null).order("joined_at"); if (error) throw error;
  return data || [];
}
// everything that crosses accounts goes through the share function
export async function shareCall(action, body = {}) {
  if (isDemo) return action === "lists" ? [] : null;
  const { data, error } = await sb.functions.invoke("share", { body: { action, ...body } });
  const msg = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error);
  if (msg || error) { const e = new Error(msg || "Couldn’t reach Kitchen. Try again."); e.code = msg; throw e; }
  return data;
}
