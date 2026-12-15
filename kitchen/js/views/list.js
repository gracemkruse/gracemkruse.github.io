import * as data from "../data.js";
import { icon, ingredientIcon, catIcon } from "../icons.js";
import { suggestGroups, titleCase } from "../ingredients.js";
import { esc, $, $$, toast, sheet, amount, iso, addDays, weekStart, monthDay, fromIso, dayLabel, niceTitle, pref } from "../ui.js";
import { parseIngredient } from "../parse.js";
import { pickStatus } from "../pickers.js";
import { accountButton, wireAccount } from "../account.js";

// Shopping List: two tabs.
//   Shopping list — one list with two modes:
//     Full list — every ingredient the upcoming meals need, with its status (In stock · Low · Out · Unknown · Skip). Opens here.
//     Shopping  — what's Low or Out (not skipped) plus hand-added items. Tick → In the cart → Done shopping (always on screen).
//   Pantry — every ingredient you've ever used: status, search, filter, category.
const TABS = [["list", "Shopping list"], ["pantry", "Pantry"]];
// not_tracked shows as Unknown (B-147). Skip is only for the upcoming list.
const STATUS = { in_stock: ["In stock", "green"], low: ["Low", "grey"], out: ["Out", "clay"], not_tracked: ["Unknown", "grey"], skip: ["Skip", "grey"] };
let pantryQuery = "", pantryFilter = "all";

export async function listView(app, tab = "list", mode = "full") {
  // Upcoming meals: today through the end of next week (so weekend shopping covers next week's plan).
  const start = new Date(), end = addDays(weekStart(), 13);
  const d = await data.shoppingData(iso(start), iso(end));
  const order = d.categories.map(c => c.name);
  const today = iso(new Date());
  const skipped = i => !!i.skip_until && i.skip_until >= today;
  const toBuy = d.week.filter(i => (i.stock_status !== "in_stock" && !skipped(i)) || i.in_cart);
  const rerender = () => listView(app, tab, mode);

  const qty = i => i.amounts.map(a => amount(a.amount, a.unit)).filter(Boolean).join(" + ");
  const flag = s => s === "out" ? `<span class="t-label clay">Out</span>` : s === "low" ? `<span class="t-label grey">Low</span>` : s === "not_tracked" ? `<span class="t-label grey">Unknown</span>` : "";
  const qtyBtn = i => i.lines?.length ? `<button class="qty t-label grey" data-qty="${esc(i.ingredient_id)}" aria-label="${esc(i.name)}: ${esc(qty(i))}. See amounts by recipe">${esc(qty(i) || `${i.lines.length} recipe${i.lines.length > 1 ? "s" : ""}`)}</button>` : "";
  // status word with a ▾; tap → a dropdown under it (B-97). Skip only applies to the upcoming list.
  const statusBtn = (i, withSkip) => { const now = withSkip && skipped(i) ? "skip" : (STATUS[i.stock_status] ? i.stock_status : "out"); const [label, cls] = STATUS[now];
    return `<button class="status t-label ${cls}" data-status="${esc(i.ingredient_id)}" data-now="${now}"${withSkip ? " data-skip" : ""} aria-haspopup="menu" aria-expanded="false" aria-label="${esc(i.name)}: ${label}. Change">${label}${icon("down", true)}</button>`; };
  const box = (on, attr) => `<button class="box${on ? " on" : ""}" ${attr} aria-pressed="${on}" aria-label="${on ? "In the cart — tap to undo" : "Got it"}">${on ? icon("check", true) : ""}</button>`;

  // Rows grouped under vertical category labels, in store order. Tap a label to fold that section (B-99); remembered per tab.
  const foldKey = "folded-" + (tab === "pantry" ? "pantry" : "list");
  const folded = new Set((() => { try { return JSON.parse(pref.get(foldKey, "[]")); } catch { return []; } })());
  let shownCats = [];
  const groups = (items, row, label = null) => {
    const by = new Map(order.map(n => [n, []]));
    for (const it of items) { const c = by.has(it.category) ? it.category : "Pantry"; by.get(c).push(it); }
    const list = [...by].filter(([, l]) => l.length); shownCats = list.map(([c]) => c);
    return (list.length > 1 ? `<div class="fold-all"><button class="btn-text grey t-label" data-fold-all>${list.every(([c]) => folded.has(c)) ? "Open all" : "Fold all"}</button></div>` : "") +
      list.map(([cat, l]) => `
      <div class="group${folded.has(cat) ? " folded" : ""}" style="min-height:${Math.ceil(((label || cat).length * 8 + 32) / 4) * 4}px">
        <button class="cat t-label" data-fold="${esc(cat)}" aria-expanded="${!folded.has(cat)}" aria-label="${esc(label || cat)}, ${l.length} item${l.length === 1 ? "" : "s"}: ${folded.has(cat) ? "show" : "fold away"}">${icon(catIcon(cat), true)}<span>${esc(label || cat)}</span><span class="n grey">· ${l.length}</span><span class="fold">${icon("down", true)}</span></button>
        <div class="rows">${l.map(row).join("")}</div>
      </div>`).join("");
  };

  let body = "";
  // hand-added items: a quantity you can change, and a status when it's one of your pantry ingredients (B-103)
  const rowExtra = x => `<div class="srow${x.in_cart ? " done" : ""}">
      ${mode === "shop" ? box(x.in_cart, `data-extra="${esc(x.id)}"`) : ""}
      ${icon(ingredientIcon(x.name, x.category), false, "ing")}
      <span class="name t-item">${esc(x.name)}</span>
      <button class="xqty qty t-label grey" data-xqty="${esc(x.id)}" aria-label="${esc(x.name)}: ${x.amount ? esc(x.amount) : "no quantity"}. Change quantity">${x.amount ? esc(x.amount) : "+ Qty"}</button>
      <span class="spacer"></span>${x.ingredient_id && mode !== "shop" ? statusBtn(x, false) : ""}
      <button class="rm grey" data-rm="${esc(x.id)}" aria-label="Remove ${esc(x.name)}">${icon("close", true)}</button>
    </div>`;
  const addForm = `<div class="add-wrap"><form class="add-item input-line" autocomplete="off">${icon("plus", false, "green")}<input class="t-item" name="item" placeholder="Add an item" aria-label="Add an item" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="add-suggest"></form><div class="add-suggest" id="add-suggest" role="listbox" hidden></div></div>`;
  if (tab === "list" && mode === "shop") {
    const rowIng = i => `<div class="srow${i.in_cart ? " done" : ""}">
        ${box(i.in_cart, `data-cart="${esc(i.ingredient_id)}"`)}
        ${icon(ingredientIcon(i.name, i.category), false, "ing")}
        <span class="name t-item">${esc(i.name)}</span>${i.in_cart ? "" : flag(i.stock_status)}
        <span class="spacer"></span>${qtyBtn(i)}
      </div>`;
    const open = [...toBuy.filter(i => !i.in_cart).map(i => ({ ...i, row: rowIng })), ...d.extras.filter(x => !x.in_cart).map(x => ({ ...x, row: rowExtra }))];
    const cart = [...toBuy.filter(i => i.in_cart).map(i => ({ ...i, row: rowIng })), ...d.extras.filter(x => x.in_cart).map(x => ({ ...x, row: rowExtra }))];
    body = `
      ${addForm}
      ${open.length ? groups(open, x => x.row(x)) : `<p class="t-item grey list-empty">${cart.length ? "Everything’s in the cart." : "Nothing to buy. Plan meals in Meal Plan, or add an item above."}</p>`}
      ${cart.length ? `
        <div class="cart-head t-label">In the cart · ${cart.length}</div>
        <div class="cart">${cart.map(x => x.row(x)).join("")}</div>` : ""}
      <div class="done-bar">
        <button class="btn-primary t-label" data-finish>${icon("check", true)} Done shopping</button>
        <p class="t-instr grey">Marks everything in your cart as In stock.</p>
      </div>`;
  } else if (tab === "list") {
    const rowWeek = i => `<div class="srow${skipped(i) ? " skipped" : ""}">
        ${icon(ingredientIcon(i.name, i.category), false, "ing")}
        <span class="name t-item" title="${esc(i.recipes.join(", "))}">${esc(i.name)}</span>
        ${qtyBtn(i)}<span class="spacer"></span>${statusBtn(i, true)}
      </div>`;
    const items = [...d.week.map(i => ({ ...i, row: rowWeek })), ...d.extras.map(x => ({ ...x, row: rowExtra }))];
    body = `
      ${addForm}
      ${items.length ? groups(items, x => x.row(x)) : `<p class="t-item grey list-empty">No meals planned between now and the end of next week. <a class="green" href="#/week">Plan some</a>, or add an item above.</p>`}`;
  } else {
    const q = pantryQuery.trim().toLowerCase();
    const shown = d.pantry.filter(i => (!q || i.name.toLowerCase().includes(q)) && (pantryFilter === "all" || i.stock_status === pantryFilter));
    const rowPantry = i => `<div class="srow">
        ${icon(ingredientIcon(i.name, i.category), false, "ing")}
        <button class="name t-item" data-ing="${esc(i.ingredient_id)}" aria-label="Edit ${esc(i.name)}">${esc(i.name)}</button>
        <span class="spacer"></span>${statusBtn(i, false)}
      </div>`;
    const count = s => d.pantry.filter(i => i.stock_status === s).length;
    const dupes = suggestGroups(d.pantry).length;
    body = `
      ${dupes ? `<div class="tidy-line"><span class="t-label grey">Some ingredients look like the same thing.</span><button class="btn-text t-label" data-tidy>Tidy up · ${dupes}</button></div>` : ""}
      <label class="input-line">${icon("search", false, "grey")}<input class="t-item" type="search" data-q placeholder="Search ${d.pantry.length} ingredients" value="${esc(pantryQuery)}"></label>
      <div class="chips filters">${[["all", "All"], ["out", `Out ${count("out")}`], ["low", `Low ${count("low")}`], ["in_stock", `In stock ${count("in_stock")}`], ["not_tracked", `Unknown ${count("not_tracked")}`]].filter(([k]) => k !== "not_tracked" || count(k) || pantryFilter === k)
        .map(([k, l]) => `<button class="chip t-label" aria-pressed="${pantryFilter === k}" data-filter="${k}">${l}</button>`).join("")}</div>
      ${shown.length ? groups(shown, rowPantry) : `<p class="t-item grey list-empty">${d.pantry.length ? "No match." : "Ingredients appear here once you add recipes."}</p>`}`;
  }

  app.innerHTML = `
    <section class="list">
      <div class="title-row"><h1 class="t-page page-title">Shopping List</h1>${accountButton()}</div>
      <nav class="list-tabs">${TABS.map(([k, l]) => `<a class="t-label${k === tab ? " active" : ""}" href="#/list${k === "list" ? "" : "?tab=" + k}">${l}</a>`).join("")}</nav>
      ${tab === "pantry" ? "" : `
        <nav class="chips list-mode" aria-label="List mode">${[["full", "Full list", "#/list"], ["shop", "Shopping", "#/list?mode=shop"]]
          .map(([k, l, h]) => `<a class="chip t-label" href="${h}" aria-pressed="${mode === k}">${l}</a>`).join("")}</nav>
        <div class="t-label grey list-sub">Ingredients for meals ${esc(monthDay(start))} — ${esc(monthDay(end))}</div>`}
      ${body}
    </section>`;

  wireAccount(app);
  const run = async (fn, msg = "Couldn’t update — try again.") => { try { await fn(); } catch (e) { console.error(e); toast(msg); } rerender(); };
  const tick = () => window.dispatchEvent(new Event("kitchen:cart"));   // the tour waits for this
  $$("[data-cart]", app).forEach(b => b.onclick = () => { b.classList.toggle("on"); run(() => data.setInCart(b.dataset.cart, b.getAttribute("aria-pressed") !== "true")).then(tick); });
  $$("[data-extra]", app).forEach(b => b.onclick = () => { b.classList.toggle("on"); run(() => data.setExtraInCart(b.dataset.extra, b.getAttribute("aria-pressed") !== "true")).then(tick); });
  $$("[data-rm]", app).forEach(b => b.onclick = () => run(() => data.removeExtra(b.dataset.rm)));
  // status: tap → pick one of the four in place
  $$("[data-status]", app).forEach(b => b.onclick = async () => { const next = await pickStatus(b, b.dataset.now, { skip: b.hasAttribute("data-skip") }); if (!next) return;
    run(() => next === "skip" ? data.setSkip(b.dataset.status, iso(end)) : data.setStock(b.dataset.status, next)).then(() => window.dispatchEvent(new Event("kitchen:status"))); });
  // quantity: tap → which recipes need it, and how much each
  $$("[data-qty]", app).forEach(b => b.onclick = () => {
    const it = d.week.find(i => String(i.ingredient_id) === b.dataset.qty); if (!it) return;
    const lines = [...it.lines].sort((a, c) => String(a.date).localeCompare(String(c.date)));
    sheet(`
      <div class="sheet-head"><span class="t-label">${esc(it.name)}</span><button class="t-label grey" data-close>Close</button></div>
      <div class="pick-list">${lines.map(l => `
        <div class="qty-line"><span class="t-recipe recipe-name">${esc(niceTitle(l.recipe || ""))}</span>
          <span class="meta t-label grey">${l.date ? esc(dayLabel(fromIso(l.date))) : ""}</span>
          <span class="t-item">${esc(amount(l.amount, l.unit) || "—")}</span></div>`).join("")}</div>
      <div class="qty-total"><span class="t-label">Total</span><span class="t-item">${esc(qty(it) || "—")}</span></div>`, `${it.name}: amounts by recipe`);
  });
  const finish = $("[data-finish]", app);
  if (finish) finish.onclick = () => { if (!toBuy.some(i => i.in_cart) && !d.extras.some(x => x.in_cart)) { toast("Nothing in the cart yet. Tick things as they go in."); return; } run(async () => {
    const ids = toBuy.filter(i => i.in_cart).map(i => i.ingredient_id), linked = d.extras.filter(x => x.in_cart && x.ingredient_id).map(x => x.ingredient_id);
    const n = new Set([...ids, ...linked]).size;
    await data.finishShopping(ids, linked); veggieConfetti(n);
  }); };
  // fold / open a section, or all of them
  const saveFolds = () => pref.set(foldKey, JSON.stringify([...folded]));
  $$("[data-fold]", app).forEach(b => b.onclick = () => { const c = b.dataset.fold; folded.has(c) ? folded.delete(c) : folded.add(c); saveFolds(); rerender(); });
  const foldAll = $("[data-fold-all]", app);
  if (foldAll) foldAll.onclick = () => { const all = shownCats.every(c => folded.has(c)); shownCats.forEach(c => all ? folded.delete(c) : folded.add(c)); saveFolds(); rerender(); };
  // quantity on a hand-added item
  $$("[data-xqty]", app).forEach(b => b.onclick = async () => {
    const x = d.extras.find(e => String(e.id) === b.dataset.xqty); if (!x) return;
    const v = await askQty(x.name, x.amount || ""); if (v == null || v === (x.amount || "")) return;
    run(() => data.setExtraAmount(x.id, v));
  });
  // Add an item: as you type, your pantry ingredients show in a dropdown; pick one or add what you typed.
  // "2 lemons" finds Lemons and keeps the 2 as its quantity.
  const add = $(".add-item", app);
  if (add) {
    const input = add.item, list = $(".add-suggest", app);
    let hits = [], sel = -1, typed = null;
    const same = (a, b) => { const k = x => x.toLowerCase().trim().replace(/(es|s)$/, ""); return k(a) === k(b); };
    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); sel = -1; };
    const paint = () => {
      const raw = input.value.trim(); if (!raw) { close(); return; }
      const g = parseIngredient(raw); const q = (g?.name || raw).toLowerCase(), qty = g && g.amount != null ? amount(g.amount, g.unit) : "";
      typed = { name: g?.name || raw, amount: qty };
      const words = q.split(/\s+/).filter(Boolean).map(w => (w.length > 3 ? w.replace(/(es|s)$/, "") : w));   // "lemons" finds Lemon
      hits = d.pantry.filter(i => words.every(w => i.name.toLowerCase().includes(w)))
        .sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.length - b.name.length).slice(0, 6);
      const exact = hits.some(i => same(i.name, q));
      list.innerHTML = hits.map((i, n) => `<button type="button" role="option" data-pick="${n}" aria-selected="${n === sel}">${icon(ingredientIcon(i.name, i.category), true)}<span class="t-item">${esc(i.name)}</span><span class="spacer"></span>${qty ? `<span class="t-label grey">${esc(qty)}</span>` : ""}<span class="t-label ${STATUS[i.stock_status]?.[1] || "grey"}">${STATUS[i.stock_status]?.[0] || ""}</span></button>`).join("") +
        (exact ? "" : `<button type="button" role="option" data-pick="new" aria-selected="${sel === hits.length}">${icon("plus", true, "green")}<span class="t-item">Add “${esc(typed.name)}”${qty ? ` · ${esc(qty)}` : ""}</span></button>`);
      list.hidden = false; input.setAttribute("aria-expanded", "true");
    };
    const choose = which => {
      const it = which === "new" || which == null ? null : hits[which];
      const name = it ? it.name : typed?.name || input.value.trim(); if (!name) return;
      close();
      run(async () => { await data.addExtra(name, { ingredient_id: it?.ingredient_id || null, category: it?.category || null, amount: typed?.amount || null });
        toast(`Added ${name}.`); requestAnimationFrame(() => $(".add-item input", app)?.focus()); }, "Couldn’t add — try again.");
    };
    input.oninput = () => { sel = -1; paint(); };
    input.onfocus = () => { if (input.value.trim()) paint(); };
    input.onkeydown = e => {
      const n = list.querySelectorAll("[data-pick]").length; if (list.hidden || !n) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n; list.querySelectorAll("[data-pick]").forEach((b, k) => b.setAttribute("aria-selected", k === sel)); }
      else if (e.key === "Escape") close();
    };
    list.addEventListener("pointerdown", e => e.preventDefault());   // keep the keyboard up while picking
    list.onclick = e => { const b = e.target.closest("[data-pick]"); if (b) choose(b.dataset.pick === "new" ? "new" : +b.dataset.pick); };
    input.addEventListener("blur", () => setTimeout(close, 150));
    add.onsubmit = e => { e.preventDefault(); if (!input.value.trim()) return;
      const b = sel >= 0 ? list.querySelectorAll("[data-pick]")[sel] : null;
      if (b) return choose(b.dataset.pick === "new" ? "new" : +b.dataset.pick);
      paint(); const i = hits.findIndex(h => same(h.name, typed?.name || ""));
      choose(i >= 0 ? i : "new"); };
  }
  // Search filters the rows in place (no reload per keystroke).
  const qIn = $("[data-q]", app);
  const filterRows = () => {
    const q = pantryQuery.trim().toLowerCase();
    $$(".group", app).forEach(gr => { let any = false;
      $$(".srow", gr).forEach(r => { const hit = !q || r.querySelector(".name").textContent.toLowerCase().includes(q); r.hidden = !hit; any ||= hit; });
      gr.hidden = !any; });
  };
  if (qIn) { qIn.oninput = () => { pantryQuery = qIn.value; filterRows(); }; }
  $$("[data-filter]", app).forEach(b => b.onclick = () => { pantryFilter = b.dataset.filter; rerender(); });
  $$("[data-ing]", app).forEach(b => b.onclick = () => editIngredient(d.pantry.find(i => String(i.ingredient_id) === b.dataset.ing), d.pantry, order, rerender));
  const tidy = $("[data-tidy]", app); if (tidy) tidy.onclick = () => tidySheet(d.pantry, rerender);
}

// ---------- Edit one ingredient: name, category, stock, recipes, merge ----------
async function editIngredient(it, pantry, order, done) {
  const id = String(it.ingredient_id);
  const { el, close } = sheet(`
    <div class="sheet-head"><span class="t-label">Ingredient</span><button class="t-label grey" data-close>Close</button></div>
    <form class="rename input-line" autocomplete="off">${icon(ingredientIcon(it.name, it.category))}<input class="t-item" name="n" value="${esc(it.name)}" aria-label="Name"><button class="btn-text t-label" type="submit">Save</button></form>
    <div class="t-label grey sheet-sub">Stock</div>
    <div class="chips">${Object.entries(STATUS).filter(([k]) => k !== "skip").map(([k, [l]]) => `<button class="chip t-label" data-st="${k}" aria-pressed="${it.stock_status === k}">${l}</button>`).join("")}</div>
    <div class="t-label grey sheet-sub">Category</div>
    <div class="chips">${order.map(c => `<button class="chip t-label" data-c="${esc(c)}" aria-pressed="${c === it.category}">${esc(c)}</button>`).join("")}</div>
    <div class="t-label grey sheet-sub" data-used>Used in…</div>
    <div class="used"></div>
    <div class="t-label grey sheet-sub">Merge into another ingredient</div>
    <label class="input-line">${icon("search", false, "grey")}<input class="t-item" data-mq placeholder="Search to merge “${esc(it.name)}” into…"></label>
    <div class="pick-list merge-list"></div>`, "Edit ingredient");
  let changed = false;
  const finish = () => { close(); if (changed) done(); };
  el.querySelectorAll("[data-close]").forEach(b => b.onclick = finish);
  const act = async (fn, msg) => { try { await fn(); changed = true; if (msg) toast(msg); } catch (e) { console.error(e); toast(e.message || "Couldn’t save — try again."); } };

  el.querySelector(".rename").onsubmit = async e => {
    e.preventDefault(); const n = e.target.n.value.trim(); if (!n || n === it.name) return;
    const clash = pantry.find(x => x.name.toLowerCase() === n.toLowerCase() && String(x.ingredient_id) !== id);
    if (clash && !confirm(`“${clash.name}” already exists. Merge “${it.name}” into it?`)) return;
    await act(() => data.renameIngredient(id, n), clash ? `Merged into ${clash.name}.` : "Renamed."); finish();
  };
  el.querySelectorAll("[data-st]").forEach(b => b.onclick = () => act(async () => { await data.setStock(id, b.dataset.st); el.querySelectorAll("[data-st]").forEach(x => x.setAttribute("aria-pressed", x === b)); }));
  el.querySelectorAll("[data-c]").forEach(b => b.onclick = () => act(async () => { await data.setCategory(id, b.dataset.c); el.querySelectorAll("[data-c]").forEach(x => x.setAttribute("aria-pressed", x === b)); }));

  const recipes = await data.ingredientRecipes(id).catch(() => []);
  el.querySelector("[data-used]").textContent = recipes.length ? `Used in ${recipes.length} recipe${recipes.length === 1 ? "" : "s"}` : "Not used in any recipe";
  el.querySelector(".used").innerHTML = recipes.length
    ? recipes.map((r, n) => `<a class="used-row t-item" href="#/recipe/${encodeURIComponent(r.id)}"${n >= 5 ? " hidden" : ""}>${esc(r.title)}</a>`).join("") +
      (recipes.length > 5 ? `<button class="btn-text grey t-label" data-more>Show all ${recipes.length}</button>` : "")
    : `<button class="btn-text grey t-label" data-del>Remove from pantry</button>`;
  el.querySelectorAll(".used-row").forEach(a => a.addEventListener("click", () => close()));
  const more = el.querySelector("[data-more]"); if (more) more.onclick = () => { el.querySelectorAll(".used-row").forEach(a => (a.hidden = false)); more.remove(); };
  const del = el.querySelector("[data-del]");
  if (del) del.onclick = async () => { if (!confirm(`Remove “${it.name}”?`)) return; await act(() => data.deleteIngredient(id), "Removed."); finish(); };

  const mq = el.querySelector("[data-mq]"), ml = el.querySelector(".merge-list");
  mq.oninput = () => {
    const q = mq.value.trim().toLowerCase();
    const hits = q ? pantry.filter(x => String(x.ingredient_id) !== id && x.name.toLowerCase().includes(q)).slice(0, 8) : [];
    ml.innerHTML = hits.map(x => `<button class="pick-row" data-into="${esc(x.ingredient_id)}"><span class="t-item">${esc(x.name)}</span><span class="meta t-label grey">${esc(x.category)}</span></button>`).join("");
  };
  ml.onclick = async e => {
    const b = e.target.closest("[data-into]"); if (!b) return;
    const into = pantry.find(x => String(x.ingredient_id) === b.dataset.into);
    if (!confirm(`Merge “${it.name}” into “${into.name}”? Recipes that use “${it.name}” will use “${into.name}”.`)) return;
    await act(() => data.mergeIngredients(String(into.ingredient_id), [id]), `Merged into ${into.name}.`); finish();
  };
}

// ---------- Tidy up: review suggested duplicate groups, merge the ones you keep ----------
// Settings → Tidy up opens the same sheet.
export function openTidy(pantry, done) { return tidySheet(pantry, done); }
function tidySheet(pantry, done) {
  const groups = suggestGroups(pantry);
  const off = new Set();                      // "g:i" member keys you excluded
  const { el, close } = sheet(`
    <div class="sheet-head"><span class="t-label">Tidy up · ${groups.length} groups</span><button class="t-label grey" data-close>Cancel</button></div>
    <p class="t-instr" style="margin:12px 0 0">Each group becomes one ingredient. Tap a name to leave it out. Recipes keep their own wording (“lemon zest” still says lemon zest); only the list and pantry use the one name.</p>
    <div class="tidy-list">${groups.map((g, gi) => `
      <div class="tidy-group" data-g="${gi}">
        <div class="tidy-head"><button class="box on" data-gon="${gi}" aria-pressed="true" aria-label="Merge this group">${icon("check", true)}</button>
          <input class="t-item tidy-name" data-gname="${gi}" value="${esc(g.name)}" aria-label="Merged name"></div>
        <div class="chips tidy-members">${g.members.map((m, mi) => `<button class="chip t-label" data-m="${gi}:${mi}" aria-pressed="true">${esc(m.name)}</button>`).join("")}</div>
      </div>`).join("")}</div>
    <div class="tidy-foot"><button class="btn-primary t-label" data-merge>Merge ${groups.length} groups</button><span class="t-label grey" data-tstatus></span></div>`, "Tidy up ingredients");
  const chosen = () => groups.map((g, gi) => ({ g, gi, on: el.querySelector(`[data-gon="${gi}"]`).classList.contains("on"),
    members: g.members.filter((m, mi) => !off.has(`${gi}:${mi}`)), name: el.querySelector(`[data-gname="${gi}"]`).value.trim() || g.name }))
    .filter(x => x.on && x.members.length > 1);
  const count = () => { const n = chosen().length; const b = el.querySelector("[data-merge]"); b.textContent = `Merge ${n} group${n === 1 ? "" : "s"}`; b.disabled = !n; };
  el.addEventListener("click", e => {
    const g = e.target.closest("[data-gon]");
    if (g) { const on = !g.classList.contains("on"); g.classList.toggle("on", on); g.setAttribute("aria-pressed", on); g.innerHTML = on ? icon("check", true) : ""; g.closest(".tidy-group").classList.toggle("off", !on); count(); return; }
    const m = e.target.closest("[data-m]");
    if (m) { const k = m.dataset.m; off.has(k) ? off.delete(k) : off.add(k); m.setAttribute("aria-pressed", !off.has(k)); count(); }
  });
  el.querySelector("[data-merge]").onclick = async e => {
    const list = chosen(); if (!list.length) return;
    const btn = e.currentTarget, st = el.querySelector("[data-tstatus]"); btn.disabled = true;
    let n = 0;
    for (const x of list) {
      st.textContent = `Merging ${++n} of ${list.length}: ${x.name}…`;
      try { await data.mergeGroup(titleCase(x.name), x.members, pantry); }
      catch (err) { console.error(err); toast(`Couldn’t merge ${x.name} — the rest continue.`); }
    }
    toast(`Merged ${list.length} groups.`); close(); done();
  };
  count();
}

// Quantity for a hand-added item: type anything ("2", "1 bag"), or − / + for plain numbers. Resolves the text, or null if cancelled.
function askQty(name, now) {
  return new Promise(resolve => {
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-label">${esc(name)} · quantity</span><button class="t-label grey" data-close>Cancel</button></div>
      <form class="qty-form" autocomplete="off">
        <div class="qty-step"><button type="button" data-d="-1" aria-label="Less">−</button><input class="t-item input-line" name="q" value="${esc(now)}" placeholder="e.g. 2 or 1 bag" aria-label="Quantity"><button type="button" data-d="1" aria-label="More">+</button></div>
        <div class="qty-actions"><button class="btn-primary t-label" type="submit">Save</button>${now ? `<button class="btn-text grey t-label" type="button" data-clear>Clear</button>` : ""}</div>
      </form>`, `${name}: quantity`);
    let settled = false; const done = v => { if (settled) return; settled = true; close(); resolve(v); };
    el.closest(".sheet-wrap")?.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => { if (!settled) { settled = true; resolve(null); } }));
    const f = el.querySelector(".qty-form"), q = f.q;
    el.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { const m = q.value.match(/^\s*(\d+(?:\.\d+)?)(.*)$/); const n = m ? +m[1] : 0; const next = Math.max(0, n + +b.dataset.d);
      q.value = next ? `${next}${m ? m[2] : ""}` : (m ? m[2].trim() : ""); });
    const clr = el.querySelector("[data-clear]"); if (clr) clr.onclick = () => done("");
    f.onsubmit = e => { e.preventDefault(); done(q.value.trim()); };
    setTimeout(() => q.focus(), 50);
  });
}

// Done shopping (B-152): like the stirring whisk, the page dims and a panel sits in the centre;
// chopped vegetables burst out of it and tumble down like confetti. Same 1px line drawings as the ingredient icons,
// plus little diced bits. With Reduce Motion on, the panel still shows, just without the flying pieces.
// Tap anywhere to close; it closes by itself after a moment.
const CONFETTI = ["carrot", "tomato", "onion", "garlic", "bell-pepper", "broccoli", "mushroom", "lemon", "celery", "peas", "chile", "cucumber", "corn", "radish", "parsley", "zucchini"];
function veggieConfetti(n) {
  document.querySelector(".celebrate")?.remove();
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || !Element.prototype.animate;
  const el = document.createElement("div");
  el.className = "busy celebrate"; el.setAttribute("role", "status");
  el.innerHTML = `<div class="busy-panel celebrate-panel">
      <span class="celebrate-veg">${["carrot", "tomato", "broccoli"].map(v => icon(v)).join("")}</span>
      <span class="t-label">All stocked up!</span>
      <span class="t-label grey">${n ? `${n} item${n === 1 ? "" : "s"} marked in stock` : "Cart cleared"}</span>
    </div>`;
  document.body.appendChild(el);
  const close = () => { el.classList.add("leaving"); setTimeout(() => el.remove(), 250); };
  el.onclick = close; setTimeout(close, calm ? 2200 : 3000);
  if (calm) return;
  const panel = el.querySelector(".celebrate-panel").getBoundingClientRect();
  const x0 = panel.left + panel.width / 2, y0 = panel.top + panel.height / 2;
  const colors = ["var(--chartreuse)", "var(--chartreuse)", "var(--ink)", "var(--clay)"];
  const count = window.innerWidth < 600 ? 30 : 44;
  for (let k = 0; k < count; k++) {
    const piece = document.createElement("span");
    const diced = k % 3 === 2;   // every third piece is a little chopped bit
    piece.className = "confetti-piece" + (diced ? " diced" : "");
    piece.innerHTML = diced ? "" : icon(CONFETTI[k % CONFETTI.length]);
    piece.style.color = colors[k % colors.length];
    piece.style.left = `${x0}px`; piece.style.top = `${y0}px`;
    el.appendChild(piece);
    // out from the panel in every direction (a little more upward), then down with gravity
    const angle = (k / count) * Math.PI * 2 + Math.random() * 0.4, power = 140 + Math.random() * Math.min(260, window.innerWidth * 0.45);
    const dx = Math.cos(angle) * power, dy = Math.sin(angle) * power * 0.8 - 90;
    const fall = window.innerHeight - y0 + 60 + Math.random() * 120, spin = (Math.random() < .5 ? -1 : 1) * (180 + Math.random() * 540);
    const size = diced ? 0.6 + Math.random() * 0.5 : 0.9 + Math.random() * 0.6, t = 2000 + Math.random() * 800;
    piece.animate([
      { transform: `translate(-50%, -50%) scale(${size * .3}) rotate(0deg)`, opacity: 0 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${size}) rotate(${spin * .3}deg)`, opacity: 1, offset: .28 },
      { transform: `translate(calc(-50% + ${dx * 1.25}px), calc(-50% + ${fall}px)) scale(${size}) rotate(${spin}deg)`, opacity: .85 },
    ], { duration: t, delay: 120 + Math.random() * 150, easing: "cubic-bezier(.2,.65,.45,1)", fill: "both" });
  }
}
