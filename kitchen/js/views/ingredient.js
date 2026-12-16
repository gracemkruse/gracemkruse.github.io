import * as data from "../data.js";
import { icon } from "../icons.js";
import { esc, $, $$, toast, sheet, amount, iso, addDays, weekStart, fromIso, dayLabel, niceTitle, sentence } from "../ui.js";
import { pickStatus, pickFrom, STOCK } from "../pickers.js";
import { accountButton, wireAccount } from "../account.js";

// Ingredient page: tap an ingredient on the Shopping List or in the Pantry.
//   Title (tap it to rename) · Stock ▾ · Category ▾ · This week's amount
//   Merge into another ingredient · Remove from pantry (only when no recipe uses it)
//   Notes · In your meal plan (open) · Used in N recipes (folded), each with how that recipe words it (B-144)
// iPad and desktop: notes and meal plan on the left, recipes on the right.
export async function ingredientView(app, id, from = "") {
  const start = new Date(), end = addDays(weekStart(), 13);     // the same meals as the Shopping List
  const [d, recipes] = await Promise.all([data.shoppingData(iso(start), iso(end)), data.ingredientRecipes(id).catch(() => [])]);
  const it = d.pantry.find(i => String(i.ingredient_id) === String(id));
  const back = from === "pantry" ? ["#/list?tab=pantry", "Pantry"] : from === "shop" ? ["#/list?mode=shop", "Shopping list"]
    : from.startsWith("recipe-") ? [`#/recipe/${from.slice(7)}`, "Recipe"] : ["#/list", "Shopping list"];
  if (!it) { app.innerHTML = `<section class="ingredient"><div class="topline"><a class="btn-text grey t-label" href="${back[0]}">${icon("back", true)} ${back[1]}</a></div><p class="t-item">That ingredient isn’t here anymore.</p></section>`; return; }
  const week = d.week.find(i => String(i.ingredient_id) === String(id));
  const lines = week ? [...week.lines].sort((a, b) => String(a.date).localeCompare(String(b.date))) : [];
  const total = week ? week.amounts.map(a => amount(a.amount, a.unit)).filter(Boolean).join(" + ") : "";
  const [stockLabel, stockCls] = (STOCK.find(([k]) => k === it.stock_status) || STOCK[3]).slice(1);
  const rerender = () => ingredientView(app, id, from);

  app.innerHTML = `
    <section class="ingredient">
      <div class="topline"><a class="btn-text grey t-label" href="${back[0]}">${icon("back", true)} ${back[1]}</a>${accountButton()}</div>
      <form class="ing-title" autocomplete="off">
        <input class="t-page" name="n" value="${esc(it.name)}" aria-label="Name: tap to rename" enterkeyhint="done" spellcheck="false">
      </form>
      <div class="ing-facts">
        <div><span class="t-label grey">Stock</span><button class="status t-label ${stockCls}" data-stock aria-haspopup="menu" aria-expanded="false">${esc(stockLabel)}${icon("down", true)}</button></div>
        <div><span class="t-label grey">Category</span><button class="status t-label" data-cat aria-haspopup="menu" aria-expanded="false">${esc(it.category)}${icon("down", true)}</button></div>
        <div><span class="t-label grey">This week</span><span class="t-item">${esc(total || (week ? `${lines.length} recipe${lines.length === 1 ? "" : "s"}` : "Not needed"))}</span></div>
      </div>
      <div class="ing-actions">
        <button class="btn-text grey t-label" data-merge>Merge into another ingredient</button>
        ${recipes.length ? "" : `<button class="btn-text grey t-label" data-del>Remove from pantry</button>`}
      </div>
      <div class="ing-body">
        <div class="ing-left">
          <label class="ing-notes"><span class="t-label">Notes</span><textarea class="t-ing" data-notes rows="1" placeholder="Add a note">${esc(it.notes || "")}</textarea></label>
          ${lines.length ? `
          <details class="ing-sec" open>
            <summary class="t-label"><span>In your meal plan</span><span class="grey">${lines.length}</span></summary>
            ${lines.map(l => `<div class="ing-line plan-line"><span class="t-ing grey">${esc(amount(l.amount, l.unit) || "")}</span><span class="t-ing"><span class="recipe-name">${esc(niceTitle(l.recipe || ""))}</span>${l.date ? ` · ${esc(dayLabel(fromIso(l.date)).split(" ")[0])}` : ""}</span></div>`).join("")}
          </details>` : ""}
        </div>
        <div class="ing-right">
          <details class="ing-sec">
            <summary class="t-label"><span>${recipes.length ? `Used in ${recipes.length} recipe${recipes.length === 1 ? "" : "s"}` : "Not used in any recipe"}</span>${recipes.length ? `<span class="grey show-hide"></span>` : ""}</summary>
            ${recipes.map(r => `<a class="ing-line" href="#/recipe/${encodeURIComponent(r.id)}"><span class="t-item recipe-name">${esc(niceTitle(r.title))}</span>${r.label ? `<span class="t-label grey">“${esc(sentence(r.label))}”</span>` : ""}</a>`).join("")}
          </details>
        </div>
      </div>
    </section>`;

  wireAccount(app);
  const run = async (fn, msg) => { try { await fn(); if (msg) toast(msg); return true; } catch (e) { console.error(e); toast(e.message || "Couldn’t save — try again."); return false; } };

  // Rename: tap the name, type, Enter (or tap away). Taking another ingredient's name merges the two.
  const form = $(".ing-title", app), input = form.n;
  const rename = async () => {
    const n = input.value.trim(); if (!n || n === it.name) { input.value = it.name; return; }
    const clash = d.pantry.find(x => x.name.toLowerCase() === n.toLowerCase() && String(x.ingredient_id) !== String(id));
    if (clash && !confirm(`“${clash.name}” already exists. Merge “${it.name}” into it?`)) { input.value = it.name; return; }
    let to = id;
    if (await run(async () => { to = await data.renameIngredient(String(id), n); }, clash ? `Merged into ${clash.name}.` : "Renamed.")) {
      if (String(to) !== String(id)) location.replace(`#/ingredient/${encodeURIComponent(to)}${from ? "?from=" + from : ""}`); else it.name = n;
    } else input.value = it.name;
  };
  form.onsubmit = e => { e.preventDefault(); input.blur(); };
  input.addEventListener("blur", rename);

  $("[data-stock]", app).onclick = async e => { const next = await pickStatus(e.currentTarget, it.stock_status); if (next && await run(() => data.setStock(String(id), next))) rerender(); };
  $("[data-cat]", app).onclick = async e => {
    const next = await pickFrom(e.currentTarget, d.categories.map(c => [c.name, c.name, ""]), it.category, "Category");
    if (next && await run(() => data.setCategory(String(id), next))) rerender();
  };

  // Notes save when you leave the box
  const notes = $("[data-notes]", app);
  notes.addEventListener("blur", () => { const v = notes.value.trim(); if (v === (it.notes || "").trim()) return; run(() => data.setIngredientNotes(String(id), v), "Note saved.").then(ok => { if (ok) it.notes = v; }); });

  const del = $("[data-del]", app);
  if (del) del.onclick = async () => { if (!confirm(`Remove “${it.name}” from your pantry?`)) return; if (await run(() => data.deleteIngredient(String(id)), "Removed.")) location.hash = back[0]; };

  $("[data-merge]", app).onclick = () => {
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-label">Merge “${esc(it.name)}” into…</span><button class="t-label grey" data-close>Cancel</button></div>
      <label class="input-line">${icon("search", false, "grey")}<input class="t-item" data-mq placeholder="Search"></label>
      <div class="pick-list merge-list"></div>`, `Merge ${it.name}`);
    const mq = $("[data-mq]", el), ml = $(".merge-list", el);
    mq.oninput = () => {
      const q = mq.value.trim().toLowerCase();
      const hits = q ? d.pantry.filter(x => String(x.ingredient_id) !== String(id) && x.name.toLowerCase().includes(q)).slice(0, 8) : [];
      ml.innerHTML = hits.map(x => `<button class="pick-row" data-into="${esc(x.ingredient_id)}"><span class="t-item">${esc(x.name)}</span><span class="meta t-label grey">${esc(x.category)}</span></button>`).join("");
    };
    setTimeout(() => mq.focus(), 50);
    ml.onclick = async e => {
      const b = e.target.closest("[data-into]"); if (!b) return;
      const into = d.pantry.find(x => String(x.ingredient_id) === b.dataset.into);
      if (!confirm(`Merge “${it.name}” into “${into.name}”? Recipes keep their own wording; the list uses “${into.name}”.`)) return;
      if (await run(() => data.mergeIngredients(String(into.ingredient_id), [String(id)]), `Merged into ${into.name}.`)) { close(); location.replace(`#/ingredient/${encodeURIComponent(into.ingredient_id)}${from ? "?from=" + from : ""}`); }
    };
  };
}
