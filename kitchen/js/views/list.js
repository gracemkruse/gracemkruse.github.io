import * as data from "../data.js";
import { icon, ingredientIcon, catIcon } from "../icons.js";
import { suggestGroups, titleCase, keepApart } from "../ingredients.js";
import { esc, $, $$, toast, cheers, untilText, sheet, amount, iso, addDays, weekStart, monthDay, fromIso, dayLabel, niceTitle, pref, swipeToRemove } from "../ui.js";
import { parseIngredient } from "../parse.js";
import { pickStatus, pickFrom } from "../pickers.js";
import { accountButton, wireAccount } from "../account.js";
import { wireListShare } from "../list-share.js";

// Shopping List: two tabs. Tap an ingredient's name to open its page (views/ingredient.js).
//   Shopping list — one list with two modes:
//     Full list — every ingredient the upcoming meals need, with its status (In stock · Low · Out · Unknown · Skip). Opens here.
//     Shopping  — what's Low or Out (not skipped) plus hand-added items. Ticked items stay in place; Done shopping (always on screen) puts them away.
//   Pantry — every ingredient you've ever used: status, search, filter, category.
const TABS = [["list", "Shopping list"], ["pantry", "Pantry"]];
// not_tracked shows as Unknown (B-147). Skip is only for the upcoming list.
const STATUS = { in_stock: ["In stock", "green"], low: ["Low", "grey"], out: ["Out", "clay"], not_tracked: ["Unknown", "grey"], skip: ["Skip", "grey"] };
let pantryQuery = "", pantryFilter = "all", shift = 0;

export async function listView(app, tab = "list", mode = "full") {
  // Upcoming meals: today through the end of next week (so weekend shopping covers next week's plan).
  const start = shift === 0 ? new Date() : addDays(weekStart(), 7 * shift), end = addDays(weekStart(), 7 * shift + 13);
  // lists someone shared with you (live for 24 hours) show as their own tab
  const [d, shared] = await Promise.all([data.shoppingData(iso(start), iso(end)), data.shareCall("lists").catch(() => [])]);
  const theirs = shared[0] || null;
  if (tab === "shared" && !theirs) tab = "list";
  const order = d.categories.map(c => c.name);
  const today = iso(new Date());
  const skipped = i => !!i.skip_until && i.skip_until >= today;
  const toBuy = d.week.filter(i => (i.stock_status !== "in_stock" && !skipped(i)) || i.in_cart);
  const rerender = () => listView(app, tab, mode);

  const qty = i => i.amounts.map(a => amount(a.amount, a.unit)).filter(Boolean).join(" + ");
  const qtyBtn = i => i.lines?.length ? `<button class="qty t-ing grey" data-qty="${esc(i.ingredient_id)}" aria-label="${esc(i.name)}: ${esc(qty(i))}. See amounts by recipe">${esc(qty(i) || `${i.lines.length} recipe${i.lines.length > 1 ? "s" : ""}`)}</button>` : "";
  // status word with a ▾; tap → a dropdown under it (B-97). Skip only applies to the upcoming list.
  const statusBtn = (i, withSkip) => { const now = withSkip && skipped(i) ? "skip" : (STATUS[i.stock_status] ? i.stock_status : "out"); const [label, cls] = STATUS[now];
    return `<button class="status t-label ${cls}" data-status="${esc(i.ingredient_id)}" data-now="${now}"${withSkip ? " data-skip" : ""} aria-haspopup="menu" aria-expanded="false" aria-label="${esc(i.name)}: ${label}. Change">${label}${icon("down", true)}</button>`; };
  const from = tab === "pantry" ? "?from=pantry" : mode === "shop" ? "?from=shop" : "";
  const nameLink = (id, name, extra = "") => `<a class="name t-item" href="#/ingredient/${encodeURIComponent(id)}${from}"${extra}>${esc(name)}</a>`;
  // B-33: an ingredient where a meal could use something else (lemon or lime) gets an arrow; tap it to switch
  const orBtn = i => i.lines?.some(l => l.swap) ? `<button class="or-arrow grey" data-or="${esc(i.ingredient_id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(i.name)}: choices">${icon("down", true)}</button>` : "";
  // ⋯ on a computer: the same Remove as a swipe
  const rowMenu = (key, name, kind) => `<button class="row-menu grey" data-rmenu="${esc(key)}" data-kind="${kind}" aria-label="More for ${esc(name)}">⋯</button>`;
  const box = (on, attr) => `<button class="box${on ? " on" : ""}" ${attr} aria-pressed="${on}" aria-label="${on ? "In the cart — tap to undo" : "Got it"}">${on ? icon("check", true) : ""}</button>`;

  // Rows grouped under vertical category labels, in store order. Tap a label to fold that section (B-99); remembered per tab.
  const foldKey = "folded-" + (tab === "pantry" ? "pantry" : "list");
  const folded = new Set((() => { try { return JSON.parse(pref.get(foldKey, "[]")); } catch { return []; } })());
  const groups = (items, row, label = null) => {
    const by = new Map(order.map(n => [n, []]));
    for (const it of items) { const c = by.has(it.category) ? it.category : "Pantry"; by.get(c).push(it); }
    const list = [...by].filter(([, l]) => l.length);
    return list.map(([cat, l]) => `
      <div class="group${folded.has(cat) ? " folded" : ""}" style="min-height:${Math.ceil(((label || cat).length * 8 + 72) / 4) * 4}px">
        <div class="cat-col"><button class="cat t-label" data-fold="${esc(cat)}" aria-expanded="${!folded.has(cat)}" aria-label="${esc(label || cat)}, ${l.length} item${l.length === 1 ? "" : "s"}: ${folded.has(cat) ? "show" : "fold away"}"><span class="fold">${icon("down", true)}</span><span class="cat-label">${icon(catIcon(cat), true)}<span>${esc(label || cat)}</span><span class="n grey">· ${l.length}</span></span></button></div>
        <div class="rows">${l.map(row).join("")}</div>
      </div>`).join("");
  };

  // every row can be swiped left to take it off (Undo brings it back)
  const swipe = (kind, key, inner) => `<div class="swipe-wrap" data-swipe="${kind}" data-key="${esc(key)}"><div class="swipe-under t-label" aria-hidden="true">Remove</div>${inner}</div>`;
  let body = "";
  // hand-added items: a quantity you can change, and a status when it's one of your pantry ingredients (B-103)
  const xStatus = x => x.ingredient_id ? statusBtn({ ...x, stock_status: x.stock_status || "out" }, false)
    : `<button class="status t-label grey" data-xstatus="${esc(x.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(x.name)}: Unknown. Change">Unknown${icon("down", true)}</button>`;
  const rowExtra = x => swipe("extra", x.id, `
    <div class="srow${x.in_cart ? " done" : ""}">
      ${mode === "shop" ? box(x.in_cart, `data-extra="${esc(x.id)}"`) : ""}
      ${icon(ingredientIcon(x.name, x.category), false, "ing")}
      ${x.ingredient_id ? nameLink(x.ingredient_id, x.name) : `<span class="name t-item">${esc(x.name)}</span>`}
      <button class="xqty qty t-ing grey" data-xqty="${esc(x.id)}" aria-label="${esc(x.name)}: ${x.amount ? esc(x.amount) : "no quantity"}. Change quantity">${x.amount ? esc(x.amount) : "+ Qty"}</button>
      <span class="spacer"></span>${xStatus(x)}
      <button class="row-menu grey" data-xmenu="${esc(x.id)}" aria-label="More for ${esc(x.name)}">⋯</button>
    </div>`);
  const addForm = `<div class="add-wrap"><form class="add-item input-line" autocomplete="off">${icon("plus", false, "green")}<input class="t-item" name="item" placeholder="Add an item" aria-label="Add an item" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="add-suggest"></form><div class="add-suggest" id="add-suggest" role="listbox" hidden></div></div>`;
  if (tab === "shared") {
    const rowTheirs = x => `<div class="srow${x.in_cart ? " done" : ""}">
        ${box(x.in_cart, `data-their="${esc(x.id)}" data-x="${x.extra ? 1 : ""}"`)}
        ${icon(ingredientIcon(x.name, x.category), false, "ing")}
        <span class="name t-item">${esc(x.name)}</span>
        ${x.qty ? `<span class="qty t-ing grey">${esc(x.qty)}</span>` : ""}<span class="spacer"></span>
      </div>`;
    body = `
      ${theirs.items.length ? groups(theirs.items, rowTheirs) : `<p class="t-item grey list-empty">Nothing left to buy.</p>`}
      <div class="danger-zone"><button class="btn-text grey t-label" data-leave>Remove ${esc(theirs.from)}’s list</button></div>`;
  } else if (tab === "list" && mode === "shop") {
    const rowIng = i => swipe("week", i.ingredient_id, `<div class="srow${i.in_cart ? " done" : ""}">
        ${box(i.in_cart, `data-cart="${esc(i.ingredient_id)}"`)}
        ${icon(ingredientIcon(i.name, i.category), false, "ing")}
        ${nameLink(i.ingredient_id, i.name)}${orBtn(i)}
        ${qtyBtn(i)}<span class="spacer"></span>${statusBtn(i, false)}
        ${rowMenu(i.ingredient_id, i.name, "week")}
      </div>`);
    // ticked things move down to "In the cart"; tap again to put one back
    const all = [...toBuy.map(i => ({ ...i, row: rowIng })), ...d.extras.map(x => ({ ...x, row: rowExtra }))];
    const open = all.filter(x => !x.in_cart), cart = all.filter(x => x.in_cart);
    body = `
      ${addForm}
      ${open.length ? groups(open, x => x.row(x)) : `<p class="t-item grey list-empty">${cart.length ? "Everything’s in the cart." : "Nothing to buy. Plan meals in Meal Plan, or add an item above."}</p>`}
      ${cart.length ? `<div class="cart-head t-label">In the cart · ${cart.length}</div><div class="cart">${cart.map(x => x.row(x)).join("")}</div>` : ""}
      <div class="done-bar">
        <button class="btn-primary t-label" data-finish>${icon("check", true)} Done shopping</button>
      </div>`;
  } else if (tab === "list") {
    const rowWeek = i => swipe("week", i.ingredient_id, `<div class="srow">
        ${icon(ingredientIcon(i.name, i.category), false, "ing")}
        ${nameLink(i.ingredient_id, i.name, ` title="${esc(i.recipes.join(", "))}"`)}${orBtn(i)}
        ${qtyBtn(i)}<span class="spacer"></span>${statusBtn(i, true)}
        ${rowMenu(i.ingredient_id, i.name, "week")}
      </div>`);
    // an ingredient you've taken off (swiped away, or set to Skip) leaves the list until the next dates
    const items = [...d.week.filter(i => !skipped(i)).map(i => ({ ...i, row: rowWeek })), ...d.extras.map(x => ({ ...x, row: rowExtra }))];
    body = `
      ${addForm}
      ${items.length ? groups(items, x => x.row(x)) : `<p class="t-item grey list-empty">No meals planned between now and the end of next week. <a class="green" href="#/week">Plan some</a>, or add an item above.</p>`}`;
  } else {
    const q = pantryQuery.trim().toLowerCase();
    const shown = d.pantry.filter(i => (!q || i.name.toLowerCase().includes(q)) && (pantryFilter === "all" || i.stock_status === pantryFilter));
    const rowPantry = i => swipe("pantry", i.ingredient_id, `<div class="srow">
        ${icon(ingredientIcon(i.name, i.category), false, "ing")}
        ${nameLink(i.ingredient_id, i.name)}
        <span class="spacer"></span>${statusBtn(i, false)}
        ${rowMenu(i.ingredient_id, i.name, "pantry")}
      </div>`);
    const count = s => d.pantry.filter(i => i.stock_status === s).length;
    const dupes = suggestGroups(d.pantry).length;
    body = `
      ${dupes ? `<div class="tidy-line"><span class="t-label grey">Some ingredients look like the same thing.</span><button class="btn-text t-label" data-tidy>Tidy up · ${dupes}</button></div>` : ""}
      <div class="tags filters" role="group" aria-label="Show">${[["all", "All"], ["out", "Out"], ["low", "Low"], ["in_stock", "In stock"], ["not_tracked", "Unknown"]]
        .map(([k, l]) => `<button class="tag t-ing" aria-pressed="${pantryFilter === k}" data-filter="${k}" aria-label="${l}, ${k === "all" ? d.pantry.length : count(k)}">${l}</button>`).join("")}</div>
      <label class="input-line">${icon("search", false, "grey")}<input class="t-item" type="search" data-q placeholder="Search" aria-label="Search ${d.pantry.length} ingredients" value="${esc(pantryQuery)}"></label>
      <form class="add-ing input-line" autocomplete="off">${icon("plus", false, "green")}<input class="t-item" name="n" placeholder="Add an ingredient" aria-label="Add an ingredient to your pantry"></form>
      ${shown.length ? groups(shown, rowPantry) : `<p class="t-item grey list-empty">${d.pantry.length ? "No match." : "Ingredients appear here once you add recipes."}</p>`}`;
  }

  app.innerHTML = `
    <section class="list${tab === "list" && mode === "shop" ? " shop" : ""}">
      <div class="topline list-top"><span></span>${accountButton()}</div>
      <h1 class="t-page page-title">Shopping List</h1>
      <nav class="dot-tabs">${(theirs ? [TABS[0], ["shared", `${theirs.from}’s list`], TABS[1]] : TABS).map(([k, l]) => `<a class="t-label${k === tab ? " active" : ""}" href="#/list${k === "list" ? "" : "?tab=" + k}"${k === tab ? ' aria-current="page"' : ""}>${esc(l)}</a>`).join("")}</nav>
      ${tab === "shared" ? `<p class="t-label green list-live">Live until ${esc(untilText(theirs.expires_at))}</p>` : tab === "pantry" ? "" : `
        <div class="switch-row">
          <a class="switch" href="${mode === "shop" ? "#/list" : "#/list?mode=shop"}" role="switch" aria-checked="${mode === "shop"}" aria-label="Shopping mode">
          <span class="t-label${mode === "shop" ? " grey" : ""}">Full list</span><span class="track${mode === "shop" ? " on" : ""}" aria-hidden="true"><span class="knob"></span></span><span class="t-label${mode === "shop" ? "" : " grey"}">Start shopping</span>
        </a>
          <button class="btn-icon" type="button" data-share-list aria-label="Share what’s left to buy" title="Share">${icon("share", true)}</button>
        </div>
        <div class="weeknav list-dates">
          <button class="grey" data-shift="-1" aria-label="A week earlier">${icon("back")}</button>
          <span class="t-label" title="${mode === "shop" ? "Ingredients to buy for meals" : "Ingredients for meals"} ${esc(monthDay(start))} — ${esc(monthDay(end))}">${esc(rangeText(start, end))}</span>
          <button class="grey" data-shift="1" aria-label="A week later">${icon("open")}</button>
        </div>`}
      ${body}
    </section>`;

  wireAccount(app);
  // their list: ticks go in their cart; it refreshes while it's open
  if (tab === "shared") {
    $$("[data-their]", app).forEach(b => b.onclick = async () => {
      const on = b.getAttribute("aria-pressed") !== "true"; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.innerHTML = on ? icon("check", true) : ""; b.closest(".srow").classList.toggle("done", on);
      try { await data.shareCall("tick", { token: theirs.token, id: b.dataset.their, extra: !!b.dataset.x, in_cart: on }); }
      catch (e) { console.error(e); toast(e.code === "ended" ? `${theirs.from}’s list has ended.` : "Couldn’t tick that. Try again."); if (e.code === "ended") location.hash = "#/list"; }
    });
    $("[data-leave]", app).onclick = async () => { try { await data.shareCall("leave", { token: theirs.token }); } catch (e) { console.error(e); } location.hash = "#/list"; };
    clearTimeout(listPoll); listPoll = setTimeout(() => { if (location.hash === "#/list?tab=shared" && !document.querySelector(".status-menu")) rerender(); }, 20000);
  }
  if (tab === "list") watchMyShare(app, () => itemsToShare(toBuy, d.extras, qty), rangeText(start, end));
  // Share: what's still to buy (not in stock, not in the cart yet), by aisle, as a PDF
  const shareBtn = $("[data-share-list]", app);
  if (shareBtn) wireListShare(shareBtn, () => itemsToShare(toBuy, d.extras, qty).filter(x => !x.in_cart), rangeText(start, end), order,
    () => itemsToShare(toBuy, d.extras, qty));
  $$("[data-shift]", app).forEach(b => b.onclick = () => { shift += Number(b.dataset.shift); rerender(); });
  const run = async (fn, msg = "Couldn’t update — try again.") => { try { await fn(); } catch (e) { console.error(e); toast(msg); } rerender(); };
  const tick = () => window.dispatchEvent(new Event("kitchen:cart"));   // the tour waits for this
  $$("[data-cart]", app).forEach(b => b.onclick = () => { b.classList.toggle("on"); run(() => data.setInCart(b.dataset.cart, b.getAttribute("aria-pressed") !== "true")).then(tick); });
  $$("[data-extra]", app).forEach(b => b.onclick = () => { b.classList.toggle("on"); run(() => data.setExtraInCart(b.dataset.extra, b.getAttribute("aria-pressed") !== "true")).then(tick); });
  // hand-added items: swipe left to remove (Undo), or ⋯ → Quantity / Remove on a computer
  const removeX = async id => { const x = d.extras.find(e => String(e.id) === String(id)); if (!x) return;
    try { await data.removeExtra(x.id); } catch (e) { console.error(e); toast("Couldn’t remove — try again."); }
    rerender(); toast(`Removed ${x.name}.`, { label: "Undo", run: async () => { await data.restoreExtra(x); rerender(); } }); };
  // recipe ingredients come off this list (until the next dates); pantry ingredients are deleted unless a recipe uses them
  const removeWeek = async id => { const it = d.week.find(i => String(i.ingredient_id) === String(id)); if (!it) return;
    const before = it.skip_until || null;
    try { await data.setSkip(it.ingredient_id, iso(end)); } catch (e) { console.error(e); toast("Couldn’t remove — try again."); }
    rerender(); toast(`Removed ${it.name}.`, { label: "Undo", run: async () => { await data.setSkip(it.ingredient_id, before); rerender(); } }); };
  const removePantry = async id => { const it = d.pantry.find(i => String(i.ingredient_id) === String(id)); if (!it) return;
    try { await data.deleteIngredient(String(it.ingredient_id)); }
    catch (e) { console.error(e); rerender(); toast(`${it.name} is in a recipe, so it stays. Set it to Unknown if you don’t keep it.`); return; }
    rerender(); toast(`Removed ${it.name}.`, { label: "Undo", run: async () => { await data.ensureIngredient(it.name, { category: it.category, stock_status: it.stock_status }); rerender(); } }); };
  const removeBy = { extra: removeX, week: removeWeek, pantry: removePantry };
  $$(".swipe-wrap", app).forEach(w => swipeToRemove(w, $(".srow", w), () => removeBy[w.dataset.swipe](w.dataset.key)));
  $$("[data-rmenu]", app).forEach(b => b.onclick = async () => {
    const pick = await pickFrom(b, [["remove", "Remove", "clay"]], null, "More"); if (pick === "remove") removeBy[b.dataset.kind](b.dataset.rmenu);
  });
  $$("[data-xmenu]", app).forEach(b => b.onclick = async () => {
    const pick = await pickFrom(b, [["qty", "Quantity", ""], ["remove", "Remove", "clay"]], null, "More"); if (!pick) return;
    if (pick === "remove") return removeX(b.dataset.xmenu);
    $(`[data-xqty="${b.dataset.xmenu}"]`, app)?.click();
  });
  // an item added before it had a pantry entry gets one when you set its status
  $$("[data-xstatus]", app).forEach(b => b.onclick = async () => { const next = await pickStatus(b, "not_tracked"); if (!next) return;
    run(async () => { const ing = await data.linkExtra(b.dataset.xstatus); await data.setStock(ing, next); }); });
  // Shopping: tap anywhere on a row to tick it, like a paper list (links and buttons keep their own job)
  if (mode === "shop") $$(".srow", app).forEach(r => r.addEventListener("click", e => { if (e.target.closest("a, button, input")) return; const b = r.querySelector("[data-cart], [data-extra]"); if (b) b.click(); }));
  // Pantry: add an ingredient by hand → its page
  const addIng = $(".add-ing", app);
  if (addIng) addIng.onsubmit = async e => { e.preventDefault(); const n = addIng.n.value.trim(); if (!n) return;
    try { const id = await data.ensureIngredient(n, { stock_status: "not_tracked" }); location.hash = `#/ingredient/${encodeURIComponent(id)}?from=pantry`; }
    catch (err) { console.error(err); toast("Couldn’t add — try again."); } };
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
  // "or" choices: keep it as it is, or switch one meal's share ("3 lemons + 1 lime", for Fish tacos)
  const one = (n, a) => (a === 1 && /[^s]s$/i.test(n) ? n.replace(/s$/i, "") : n).replace(/^./, c => c.toLowerCase());
  const total = lines => { const by = []; for (const l of lines) { const u = (l.unit || "").toLowerCase(), x = by.find(b => b.u === u); if (x) x.a = x.a == null || l.amount == null ? null : x.a + l.amount; else by.push({ u, a: l.amount ?? null, unit: l.unit }); }
    return by.map(b => amount(b.a, b.unit)).filter(Boolean).join(" + "); };
  const says = (lines, name) => { const q = total(lines), n = lines.length === 1 && !lines[0].unit ? one(name, lines[0].amount) : one(name, 2); return [q, n].filter(Boolean).join(" "); };
  $$("[data-or]", app).forEach(b => b.onclick = async () => {
    const it = d.week.find(i => String(i.ingredient_id) === b.dataset.or); if (!it) return;
    const opts = [["keep", says(it.lines, it.name), ""]], moves = {};
    it.lines.forEach((l, k) => { if (!l.swap) return; const rest = it.lines.filter(x => x !== l);
      for (const o of l.swap.options) if (String(o.id) !== String(it.ingredient_id)) {
        const v = `${k}|${o.id}`; moves[v] = { l, o };
        opts.push([v, [rest.length ? says(rest, it.name) : "", says([{ ...l, amount: o.amount ?? l.amount, unit: o.amount !== undefined ? o.unit : l.unit }], o.name)].filter(Boolean).join(" + "), "", `The ${one(o.name, 1)} is for ${niceTitle(l.recipe || "")}${l.date ? `, ${dayLabel(fromIso(l.date))}` : ""}`]); } });
    const v = await pickFrom(b, opts, "keep", `${it.name}: choices`); if (!v || !moves[v]) return;
    const { l, o } = moves[v];
    run(() => data.setMealChoice(l.swap.meal, l.swap.main, String(o.id) === String(l.swap.main) ? null : o.id));
  });
  const finish = $("[data-finish]", app);
  if (finish) finish.onclick = () => { if (!toBuy.some(i => i.in_cart) && !d.extras.some(x => x.in_cart)) { toast("Nothing in the cart yet. Tick things as they go in."); return; } run(async () => {
    const ids = toBuy.filter(i => i.in_cart).map(i => i.ingredient_id), linked = d.extras.filter(x => x.in_cart && x.ingredient_id).map(x => x.ingredient_id);
    await data.finishShopping(ids, linked); veggieConfetti(); window.dispatchEvent(new Event("kitchen:finished"));   // the tour waits for this
  }); };
  // fold / open a section, or all of them
  const saveFolds = () => pref.set(foldKey, JSON.stringify([...folded]));
  $$("[data-fold]", app).forEach(b => b.onclick = () => { const c = b.dataset.fold; folded.has(c) ? folded.delete(c) : folded.add(c); saveFolds(); rerender(); });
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
      // B-143: a name you've tidied away before ("extra-virgin olive oil") still finds the one you kept
      const known = i => [i.name, ...(i.aliases || [])].map(n => n.toLowerCase());
      hits = d.pantry.filter(i => known(i).some(n => words.every(w => n.includes(w))))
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
  const tidy = $("[data-tidy]", app); if (tidy) tidy.onclick = () => tidySheet(d.pantry, rerender);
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
          <input class="t-item tidy-name" data-gname="${gi}" value="${esc(g.name)}" aria-label="Merged name">
          <button class="btn-text grey t-label" data-apart="${gi}">Keep separate</button></div>
        <div class="chips tidy-members">${g.members.map((m, mi) => `<button class="chip t-label" data-m="${gi}:${mi}" aria-pressed="true">${esc(m.name)}</button>`).join("")}</div>
      </div>`).join("")}</div>
    <div class="tidy-foot"><button class="btn-primary t-label" data-merge>Merge ${groups.length} groups</button><span class="t-label grey" data-tstatus></span></div>`, "Tidy up ingredients");
  let changed = false;   // a "Keep separate" updates the Tidy up count when the sheet closes
  el.closest(".sheet-wrap")?.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => { if (changed) done(); }));
  const chosen = () => groups.map((g, gi) => ({ g, gi, on: el.querySelector(`[data-gon="${gi}"]`).classList.contains("on"),
    members: g.members.filter((m, mi) => !off.has(`${gi}:${mi}`)), name: el.querySelector(`[data-gname="${gi}"]`).value.trim() || g.name }))
    .filter(x => x.on && x.members.length > 1);
  const count = () => { const n = chosen().length; const b = el.querySelector("[data-merge]"); b.textContent = `Merge ${n} group${n === 1 ? "" : "s"}`; b.disabled = !n; };
  el.addEventListener("click", e => {
    const ap = e.target.closest("[data-apart]");
    if (ap) {
      const gi = +ap.dataset.apart, grp = ap.closest(".tidy-group"), names = groups[gi].members.map(m => m.name);
      keepApart(names); changed = true; grp.hidden = true; grp.querySelector("[data-gon]").classList.remove("on"); count();
      toast(`Keeping ${names.join(" and ")} separate.`, { label: "Undo", run: () => { keepApart(names, false); grp.hidden = false; grp.querySelector("[data-gon]").classList.add("on"); count(); } });
      return;
    }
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

// Done shopping (B-152): the same panel as the stirring whisk — the page dims, and inside the panel
// chopped vegetables and little diced bits tumble down like confetti, over "All stocked up".
// Same 1px line drawings as the ingredient icons. With Reduce Motion on, the pieces sit still.
// Tap anywhere to close; it closes by itself after a moment.
const CONFETTI = ["carrot", "tomato", "onion", "garlic", "bell-pepper", "broccoli", "mushroom", "lemon", "celery", "peas", "chile", "corn"];
function veggieConfetti() {
  document.querySelector(".celebrate")?.remove();
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const colors = ["var(--chartreuse)", "var(--chartreuse)", "var(--ink)", "var(--clay)"];
  // one burst from the bottom, like iMessage confetti: pieces shoot up fast, slow at the top,
  // drift down with a little sway and spin, and fade as they fall
  const N = 14;
  const pieces = Array.from({ length: N }, (_, k) => {
    const diced = k % 3 === 1, lane = (k * 5) % N;                          // mixed order so both sides go up together
    const x0 = Math.round(-70 + lane * (140 / (N - 1))), x1 = x0 + ((k % 2 ? 1 : -1) * (10 + (k * 7) % 16));
    const up = -(40 + ((k * 37) % 50)), rot = (k % 2 ? 1 : -1) * (180 + (k * 53) % 240);
    const style = `color:${colors[k % colors.length]};--x0:${x0}px;--x1:${x1}px;--up:${up}px;--r:${rot}deg;--d:${((k * 3) % 7) * 0.03}s`;
    return `<span class="confetti-piece${diced ? " diced" : ""}" style="${style}">${diced ? "" : icon(CONFETTI[k % CONFETTI.length])}</span>`;
  }).join("");
  const el = document.createElement("div");
  el.className = "busy celebrate" + (calm ? " calm" : ""); el.setAttribute("role", "status");
  el.innerHTML = `<div class="busy-panel celebrate-panel"><div class="confetti-box" aria-hidden="true">${pieces}</div><span class="t-label">All stocked up</span></div>`;
  document.body.appendChild(el);
  const close = () => { el.classList.add("leaving"); setTimeout(() => el.remove(), 250); };
  const start = Date.now();   // a tap can't close it before 2 seconds (every animation stays at least that long)
  el.onclick = () => { if (Date.now() - start >= 2000) close(); }; setTimeout(close, 2800);
}

// "Dec 16 — 27", or "Dec 30 — Jan 12" across months
// what's left to buy, for the PDF and for a shared list
const itemsToShare = (toBuy, extras, qty) => [
  ...toBuy.map(i => ({ id: i.ingredient_id, name: i.name, qty: qty(i), category: i.category, in_cart: !!i.in_cart })),
  ...extras.map(x => ({ id: x.id, extra: true, name: x.name, qty: x.amount || "", category: x.category, in_cart: !!x.in_cart })),
];
let listPoll = null;

// Your list is shared: keep it current, show who's on it (their initials beside yours), cheers when someone joins.
// Tap an initial: Stop sharing.
async function watchMyShare(app, items, dates) {
  const cur = await data.myListShare().catch(() => null); if (!cur) return;
  data.pushListItems(cur.token, items(), dates).catch(e => console.error(e));
  const stop = async () => { try { await data.stopListShare(cur.token); toast("Stopped sharing your list."); } catch (e) { console.error(e); toast("Couldn’t stop. Try again."); } listView(app, "list", location.hash.includes("mode=shop") ? "shop" : "full"); };
  const row = app.querySelector(".switch-row");
  if (row && !app.querySelector(".sharing-line")) {
    const line = document.createElement("div"); line.className = "sharing-line";
    line.innerHTML = `<span class="t-label green">Shared until ${esc(untilText(cur.expires_at))}</span><button class="btn-text t-label" type="button" data-stop-share>Stop sharing</button>`;
    row.after(line); line.querySelector("[data-stop-share]").onclick = stop;
  }
  const people = await data.listMembers(cur.token).catch(() => []); if (!people.length) return;
  const pair = app.querySelector(".account-pair"); if (!pair) return;
  for (const p of people) {
    const b = document.createElement("button"); b.type = "button"; b.className = "account-btn member-btn t-label";
    b.textContent = (p.name || "·").trim().charAt(0).toUpperCase(); b.setAttribute("aria-label", `${p.name} is on your list`); b.setAttribute("aria-haspopup", "menu");
    b.onclick = async () => { const v = await pickFrom(b, [["stop", "Stop sharing"]], null, `${people.map(x => x.name).join(", ")} on your list`);
      if (v === "stop") stop(); };
    pair.insertBefore(b, pair.querySelector("[data-account]"));
  }
  const seenKey = "kitchen-joined-" + cur.token, seen = Number(localStorage.getItem(seenKey) || 0);
  const fresh = people.filter(p => new Date(p.joined_at).getTime() > seen);
  if (fresh.length) { localStorage.setItem(seenKey, String(Math.max(...people.map(p => new Date(p.joined_at).getTime())))); cheers(`Cheers! ${fresh[0].name} joined your list`); }
}

function rangeText(a, b) {
  const m = d => d.toLocaleDateString("en-US", { month: "short" });
  return `${m(a)} ${a.getDate()} — ${m(a) === m(b) ? "" : m(b) + " "}${b.getDate()}`;
}
