import * as data from "../data.js";
import { icon, tagIcon } from "../icons.js";
import { esc, $, $$, toast, minutes, amount, photoStyle, sourceName, isWebLink, notionNote, niceTitle, iso, pref, sentence } from "../ui.js";
import { pickDay, pickStatus } from "../pickers.js";
import { directShare } from "./share.js";
import { accountButton, wireAccount } from "../account.js";
import { showTag } from "./gallery.js";

// Recipe page. Phone: one column (photo + facts, ingredients, method).
// iPad and desktop: ingredients stay on the left while the method scrolls on the right.
// Tap a step to check it off; it dims.
export async function detailView(id, app) {
  const r = await data.getRecipe(id);
  const made = r ? await data.timesMade(r.id) : 0;
  if (!r) { app.innerHTML = `<p class="t-item">That recipe isn’t here anymore.</p><p><a class="btn-text" href="#/recipes">Back to recipes</a></p>`; return; }
  // stock status is a dropdown: In stock / Low / Out / Unknown (B-146, B-147)
  const STATUS = { out: ["Out", "clay"], low: ["Low", "grey"], in_stock: ["In stock", "green"], not_tracked: ["Unknown", "grey"] };
  const status = g => { const [l, c] = STATUS[g.stock_status] || STATUS.not_tracked;
    return g.ingredient_id ? `<button class="stock t-label ${c}" data-ing="${esc(g.ingredient_id)}" data-now="${esc(g.stock_status)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(g.name)}: ${l}. Change">${l}${icon("down", true)}</button>` : ""; };
  const link = isWebLink(r.source_url) ? r.source_url : null;
  const host = link ? sourceName(link) : "";
  const bookNote = [link || !r.source_url ? "" : notionNote(r.source_url), r.source_notes].filter(Boolean).join(", ");
  const facts = [
    r.servings ? ["serves", "Serves", r.servings] : null,
    r.total_minutes ? ["time", "Time", minutes(r.total_minutes).replace("′", " min")] : null,
    ["made", "Made", made ? `${made}×` : "Not yet"],
    link ? ["source", "Source", `<a href="${esc(link)}" target="_blank" rel="noopener">${esc(host || "Link")}</a>`, true] : bookNote ? ["source", "Source", esc(bookNote), true] : null,
    r.tags.length ? ["", "Tags", `<span class="pills">${r.tags.map(t => `<button class="pill t-ing" data-tag="${esc(t)}">${esc(t)}</button>`).join("")}</span>`, true, "tags"] : null,
  ].filter(Boolean);
  const done = doneSteps(r.id);

  app.innerHTML = `
    <article class="detail">
      <div class="topline">
        <a class="btn-text grey t-label" href="#/recipes">${icon("back", true)} Recipes</a>
        ${accountButton()}
      </div>
      <div class="pinned-title" aria-hidden="true"><span class="t-recipe recipe-name">${esc(niceTitle(r.title))}</span></div>
      <h1 class="t-page page-title recipe-name">${esc(niceTitle(r.title))}</h1>
      <div class="toolbar">
        <button class="btn-outline t-label" data-act="week">${icon("plus", true)} This week</button>
        <span class="toolbar-group toolbar-end">
          <button class="btn-icon" data-act="share" aria-label="Share" title="Share">${icon("share", true)}</button>
          <a class="btn-icon" href="#/recipe/${encodeURIComponent(r.id)}/edit" aria-label="Edit" title="Edit">${icon("edit", true)}</a>
        </span>
      </div>

      <div class="detail-body">
        <div class="detail-hero">
          <button class="photo" style="${photoStyle(r)}" aria-label="${esc(r.title)}: enlarge photo" ${r.image_url ? "" : "disabled"}></button>
          <div class="facts">
            ${facts.map(([ic, k, v, html, key = ic]) => `<div class="fact${key === "tags" ? " wide" : ""}" data-fact="${key}"><div class="k t-label">${ic ? icon(ic, true) : ""} ${k}</div><div class="t-item">${html ? v : esc(v)}</div></div>`).join("")}
          </div>
        </div>

        <aside class="detail-ings" aria-label="Ingredients">
          <div class="section-head"><span class="t-label">Ingredients</span>${r.servings ? `<span class="t-label grey">for ${esc(r.servings)}</span>` : ""}</div>
          ${r.ingredients.length ? r.ingredients.map((g, i) => `${g.section && g.section !== r.ingredients[i - 1]?.section ? secHead(g.section, "i" + i) : ""}
            <div class="ing-row"${g.section ? ` data-in="i${r.ingredients.findIndex(x => x.section === g.section)}"` : ""}>
              <span class="qty t-ing">${esc(amount(g.amount, g.unit))}</span>
              <span class="name t-ing">${g.ingredient_id ? `<a class="ing-link" href="#/ingredient/${encodeURIComponent(g.ingredient_id)}?from=recipe-${encodeURIComponent(r.id)}">${esc(sentence(g.label || g.name))}</a>` : esc(sentence(g.label || g.name))}${g.prep ? `, ${esc(g.prep)}` : ""}</span>
              ${status(g)}
            </div>`).join("") : `<p class="t-ing grey">No ingredients yet.</p>`}
        </aside>

        <section class="detail-method">
          ${r.steps.length || r.notes ? `<div class="section-head"><span class="t-label">Method</span></div>` : ""}
          ${r.notes ? `<details class="notes-box"${pref.get("notes", "open") === "open" ? " open" : ""}><summary class="t-label grey">Description ${icon("down", true)}</summary><p class="notes t-instr">${esc(r.notes)}</p></details>` : ""}
          ${r.steps.length ? `<ol class="steps">${stepList(r.steps, done)}</ol>` : ""}
          <button class="btn-primary t-label done-cook" data-act="cooked" aria-pressed="false">${icon("check", true)} Done cooking</button>
          <div class="danger-zone"><button class="btn-text grey t-label" data-act="delete">Delete</button></div>
        </section>
      </div>
    </article>`;

  wireAccount(app);
  // a tag opens Recipes filtered to it
  $$(".pill[data-tag]", app).forEach(b => b.onclick = () => { showTag(b.dataset.tag); location.hash = "#/recipes"; });
  $('[data-act="week"]', app).onclick = () => pickDay(r);
  // the title stays pinned at the top once it scrolls away
  const h1 = $(".detail > .page-title", app), pin = $(".pinned-title", app);
  if (h1 && pin && "IntersectionObserver" in window) {
    const io = new IntersectionObserver(([e]) => { if (!document.body.contains(h1)) return io.disconnect(); pin.classList.toggle("on", !e.isIntersecting && e.boundingClientRect.top < 0); });
    io.observe(h1);
  }
  // the description folds away; the choice is remembered for every recipe
  const notes = $(".notes-box", app); if (notes) notes.addEventListener("toggle", () => pref.set("notes", notes.open ? "open" : "closed"));
  // Done cooking (under the method): marks it made today on the Meal Plan; then it reads "Cooked today" with a check.
  // Tapping again (or Undo) takes it back off. Counts toward Made.
  const cookedBtn = $('[data-act="cooked"]', app), today = iso(new Date());
  const madeEl = $('[data-fact="made"] .t-item', app);
  let cooked = null;   // { id, added } for today's made meal
  const paintCooked = () => { cookedBtn.innerHTML = `${icon("check", true)} ${cooked ? "Cooked today" : "Done cooking"}`; cookedBtn.setAttribute("aria-pressed", !!cooked); cookedBtn.classList.toggle("is-done", !!cooked); };
  const showMade = async () => { const n = await data.timesMade(r.id); if (madeEl) madeEl.textContent = n ? `${n}×` : "Not yet"; };
  data.listWeek(today, today).then(ms => { const m = ms.find(x => x.recipe.id === r.id && x.status === "made"); if (m) { cooked = { id: m.id, added: false }; paintCooked(); } }).catch(() => {});
  const uncook = async () => {
    const c = cooked; if (!c) return;
    try { c.added ? await data.removeFromWeek(c.id) : await data.setMealStatus(c.id, "planned"); cooked = null; paintCooked(); await showMade(); }
    catch (e) { console.error(e); toast("Couldn’t undo. Try again."); }
  };
  cookedBtn.onclick = async () => {
    if (cooked) return uncook();
    cookedBtn.disabled = true;
    try { cooked = await data.markCooked(r.id, today); paintCooked(); await showMade(); toast("Marked as cooked today.", { label: "Undo", run: uncook }); }
    catch (e) { console.error(e); toast("Couldn’t mark it. Try again."); }
    cookedBtn.disabled = false;
  };
  // tap a step to check it off (it dims); remembered until the tab is closed
  $$("[data-sec]", app).forEach(b => b.onclick = () => {
    const open = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", open);
    $$(`[data-in="${b.dataset.sec}"]`, app).forEach(el => el.hidden = !open);
  });
  $$("[data-step]", app).forEach(b => b.onclick = () => {
    const i = +b.dataset.step; done.has(i) ? done.delete(i) : done.add(i);
    window.dispatchEvent(new Event("kitchen:step"));   // the tour waits for this
    b.classList.toggle("done", done.has(i)); b.setAttribute("aria-pressed", done.has(i)); saveDone(r.id, done);
  });
  // tap a status → choose a new one in place
  $$(".stock", app).forEach(b => b.onclick = async () => {
    const next = await pickStatus(b, b.dataset.now); if (!next) return;
    try { await data.setStock(b.dataset.ing, next); const [l, c] = STATUS[next]; b.innerHTML = `${l}${icon("down", true)}`; b.setAttribute("aria-label", `${b.closest(".ing-row")?.querySelector(".name")?.textContent || ""}: ${l}. Change`); b.className = `stock t-label ${c}`; b.dataset.now = next; }
    catch (e) { console.error(e); toast("Couldn’t update — try again."); }
  });
  // tap the photo → full screen; pinch to zoom on phones
  const photo = $(".detail-hero .photo", app);
  if (photo && r.image_url) photo.onclick = () => {
    const box = document.createElement("div");
    box.className = "lightbox"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", r.title);
    box.innerHTML = `<img src="${esc(r.image_url)}" alt="${esc(r.title)}"><button class="lightbox-close grey" aria-label="Close">${icon("close")}</button>`;
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = e => { if (e.key === "Escape") close(); };
    box.onclick = e => { if (e.target === box || e.target.closest(".lightbox-close")) close(); };
    document.addEventListener("keydown", onKey); document.body.appendChild(box);
  };
  directShare(r, $('[data-act="share"]', app));
  $('[data-act="delete"]', app).onclick = async () => {
    if (!confirm(`Delete “${niceTitle(r.title)}” for good? This can’t be undone.`)) return;
    try { await data.deleteRecipe(r.id); toast("Deleted."); location.hash = "#/recipes"; }
    catch (e) { console.error(e); toast("Couldn’t delete. Try again."); }
  };
}

// A section heading ("Sauce") with an arrow: tap to fold its lines away, tap again to show them.
function secHead(name, key) {
  return `<button class="sec-head t-label" data-sec="${key}" aria-expanded="true"><span class="fold">${icon("down", true)}</span>${esc(name)}</button>`;
}
function stepList(steps, done) {
  // a step ending in ":" is a section heading (Sauce:); numbers count only real steps
  let n = 0, sec = null;
  return steps.map((s, i) => /:\s*$/.test(s) && s.length < 60
    ? `<li class="step-head">${secHead(s.replace(/:\s*$/, ""), sec = "m" + i)}</li>`
    : `<li${sec ? ` data-in="${sec}"` : ""}><button class="step${done.has(i) ? " done" : ""}" data-step="${i}" aria-pressed="${done.has(i)}"><span class="n t-label">${String(++n).padStart(2, "0")}</span><span class="t-instr">${esc(s)}</span></button></li>`).join("");
}
// Checked-off steps per recipe, kept until the tab is closed.
function doneSteps(id) { try { return new Set(JSON.parse(sessionStorage.getItem("kitchen-steps-" + id) || "[]")); } catch { return new Set(); } }
function saveDone(id, set) { try { sessionStorage.setItem("kitchen-steps-" + id, JSON.stringify([...set])); } catch {} }
