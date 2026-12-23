// Bottom-sheet pickers used by This Week and Recipe Detail.
import * as data from "./data.js";
import { icon, tagIcon } from "./icons.js";
import { esc, sheet, iso, addDays, weekStart, dayLabel, toast, minutes, niceTitle, timesLabel } from "./ui.js";

// Day grid (this week + next week, past days disabled). Resolves "YYYY-MM-DD", or null if cancelled.
export function chooseDay(heading, current = null) {
  return new Promise(resolve => {
    const today = iso(new Date());
    const weeks = [["This week", weekStart()], ["Next week", addDays(weekStart(), 7)]];
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-label">${heading}</span><button class="t-label grey" data-close>Cancel</button></div>
      ${weeks.map(([label, start]) => `
        <div class="t-label grey sheet-sub">${label}</div>
        <div class="day-grid">${[0,1,2,3,4,5,6].map(i => { const d = addDays(start, i), v = iso(d); const past = v < today;
          return `<button class="day-btn t-label${v === today ? " today" : ""}" data-date="${v}" ${past || v === current ? "disabled" : ""}>${dayLabel(d)}</button>`; }).join("")}</div>`).join("")}`, "Pick a day");
    el.closest(".sheet-wrap").querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => resolve(null)));
    el.addEventListener("click", e => { const b = e.target.closest(".day-btn"); if (!b || b.disabled) return; close(); resolve({ date: b.dataset.date, label: b.textContent }); });
  });
}

// Pick a day for a recipe and add it. Resolves after it's added.
export async function pickDay(recipe, scale = 1) {
  const day = await chooseDay(`Add “<span class="recipe-name">${esc(niceTitle(recipe.title))}</span>” to…`);
  if (!day) return null;
  try { await data.addToWeek(recipe.id, day.date, scale); toast(`Added to ${day.label}${scale !== 1 ? ` (${timesLabel(scale)}×)` : ""}.`); window.dispatchEvent(new Event("kitchen:planned")); return day.date; }
  catch (err) { console.error(err); toast("Couldn’t add — try again."); return null; }
}

// Pick a recipe to put on a given day.
export async function pickRecipe(date, label) {
  const recipes = await data.listRecipes();
  return new Promise(resolve => {
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-label">Add to ${esc(label)}</span><button class="t-label grey" data-close>Cancel</button></div>
      <label class="input-line">${icon("search", false, "grey")}<input class="t-item" type="search" placeholder="Search ${recipes.length} recipes"></label>
      <div class="pick-list"></div>`, "Pick a recipe");
    const list = el.querySelector(".pick-list"), input = el.querySelector("input");
    const paint = () => {
      const q = input.value.trim().toLowerCase();
      const shown = recipes.filter(r => !q || r.title.toLowerCase().includes(q));
      list.innerHTML = shown.length ? shown.map(r => { const ic = tagIcon(r.tags); const meta = [r.tags[0], minutes(r.total_minutes)].filter(Boolean).join(" · ");
        return `<button class="pick-row" data-id="${esc(r.id)}"><span class="t-recipe recipe-name">${esc(niceTitle(r.title))}</span><span class="meta t-label grey">${ic ? icon(ic, true) : ""}${esc(meta)}</span></button>`; }).join("")
        : `<p class="t-item grey">${recipes.length ? "No match." : "No recipes yet — add one first."}</p>`;
    };
    paint(); input.oninput = paint; input.focus();
    list.addEventListener("click", async e => {
      const b = e.target.closest(".pick-row"); if (!b) return;
      try { await data.addToWeek(b.dataset.id, date); close(); resolve(true); }
      catch (err) { console.error(err); toast("Couldn’t add — try again."); }
    });
  });
}

// Tap a stock status → a small dropdown opens under it (the ingredient's name stays visible); pick one to set it.
// Resolves the new status, or null if cancelled. "Unknown" is the stored not_tracked (B-147).
export const STOCK = [["in_stock", "In stock", "green"], ["low", "Low", "grey"], ["out", "Out", "clay"], ["not_tracked", "Unknown", "grey"]];
export function pickStatus(btn, current, { skip = false } = {}) {
  return pickFrom(btn, skip ? [...STOCK, ["skip", "Skip this week", "grey"]] : STOCK, current, "Stock status");
}
// The same dropdown for any short list of choices: options = [[value, label, colour class]].
export function pickFrom(btn, options, current, label = "Choose") {
  return new Promise(resolve => {
    if (Date.now() - (btn._closedAt || 0) < 400) return resolve(null);   // the tap that closed it shouldn't reopen it
    document.querySelector(".status-menu")?.remove();
    const menu = document.createElement("div");
    menu.className = "status-menu"; menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", label);
    // an option can have a grey line under it: [value, label, colour, sub]
    menu.innerHTML = options.map(([k, l, c, sub]) =>
      `<button class="t-label ${c || ""}${sub ? " has-sub" : ""}" role="menuitemradio" data-s="${esc(k)}" aria-checked="${k === current}">${sub ? `<span class="opt"><span>${esc(l)}</span><span class="sub t-instr grey">${esc(sub)}</span></span>` : esc(l)}${k === current ? icon("check", true) : ""}</button>`).join("");
    document.body.appendChild(menu);
    // under the button, right edges lined up; above it if there's no room below
    const r = btn.getBoundingClientRect(), h = menu.offsetHeight, w = menu.offsetWidth;
    const below = r.bottom + h + 8 < window.innerHeight - 80;
    menu.style.top = `${Math.round(window.scrollY + (below ? r.bottom + 4 : r.top - h - 4))}px`;
    menu.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)))}px`;
    btn.setAttribute("aria-expanded", "true");
    (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button")).focus({ preventScroll: true });
    const done = v => { menu.remove(); btn.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key); window.removeEventListener("resize", cancel); resolve(v); };
    const cancel = () => done(null);
    const away = e => { if (!menu.contains(e.target)) { if (btn.contains(e.target)) btn._closedAt = Date.now(); done(null); } };
    const key = e => {
      if (e.key === "Escape") { done(null); btn.focus(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const bs = [...menu.querySelectorAll("button")]; const i = bs.indexOf(document.activeElement); bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length].focus(); }
    };
    menu.addEventListener("click", e => { const b = e.target.closest("[data-s]"); if (b) done(b.dataset.s === current ? null : b.dataset.s); });
    setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", key); window.addEventListener("resize", cancel); });
  });
}
