import * as data from "../data.js";
import { icon, tagIcon, densityGlyph } from "../icons.js";
import { esc, $, $$, minutes, photoStyle, pref, niceTitle, sheet, duration } from "../ui.js";
import { pickDay } from "../pickers.js";
import { accountButton, wireAccount } from "../account.js";

// Gallery state survives navigation within the session.
const state = { tag: "All", q: "", searching: false };
export function showTag(t) { state.tag = t; state.q = ""; state.searching = false; }   // from a tag on a recipe page   // search opens from the magnifier at the top of the tag bar

export async function galleryView(app) {
  const [recipes, tags] = await Promise.all([data.listRecipes(), data.listTags()]);
  let view = Number(pref.get("view", "2")); if (![1, 2, 4].includes(view)) view = 2;
  data.backfillThumbs(recipes);   // quiet, once per session: makes gallery previews for older photos

  function paint() {
    const q = state.q.trim().toLowerCase();
    // every word you type must appear somewhere: title, tag, ingredient or source ("lemons chicken" finds Lemon Chicken)
    const terms = q.split(/\s+/).filter(Boolean).map(t => (t.length > 3 ? t.replace(/(es|s)$/, "") : t));
    const shown = recipes.filter(r => (state.tag === "All" || r.tags.includes(state.tag)) && terms.every(t => (r.words || r.title.toLowerCase()).includes(t)));
    const title = state.tag === "All" ? "Recipes" : state.tag;
    app.innerHTML = `
      <div class="gallery">
        <aside class="sidebar" aria-label="Tags">
          <button class="side-search${state.searching ? " on" : ""}" data-search aria-label="Search recipes" aria-expanded="${state.searching}">${icon("search")}</button>
          ${["All", ...tags].map(t => `<button class="tag-v t-label${t === state.tag ? " active" : ""}" data-tag="${esc(t)}" aria-pressed="${t === state.tag}">${esc(t)}</button>`).join("")}
        </aside>
        <section class="gallery-main">
          <div class="gallery-title"><h1 class="t-page page-title">${esc(title)}</h1>${accountButton()}</div>
          ${state.searching ? `<label class="input-line search-line">${icon("search", false, "grey")}<input class="t-item" type="search" placeholder="Search recipes" aria-label="Search recipes" value="${esc(state.q)}"></label>` : ""}
          <div class="view-row">
            <span class="t-label">View</span>
            <span class="view-switch" role="group" aria-label="Recipes per row">
              ${[1, 2, 4].map(n => `<button data-view="${n}" aria-pressed="${n === view}" aria-label="${n} per row">${densityGlyph(n, n === view)}</button>`).join("")}
            </span>
          </div>
          ${shown.length ? `<div class="cards v${view}">${shown.map(r => card(r, view)).join("")}</div>`
                         : `<p class="empty t-item">${recipes.length ? "Nothing matches — try another tag or search." : "No recipes yet. Add your first with the + button."}</p>`}
        </section>
        <a class="fab" href="#/add" aria-label="Add recipe" title="Add recipe">${icon("plus")}</a>
      </div>`;

    wireAccount(app);
    $$(".tag-v", app).forEach(b => b.onclick = () => { state.tag = b.dataset.tag; paint(); });
    $$(".tile-more", app).forEach(b => b.onclick = () => more(recipes.find(x => x.id === b.dataset.id)));
    $$(".view-switch button", app).forEach(b => b.onclick = () => { view = Number(b.dataset.view); pref.set("view", String(view)); paint(); });
    $("[data-search]", app).onclick = () => {
      if (state.searching && !state.q) { state.searching = false; paint(); return; }
      state.searching = true; paint(); $(".search-line input", app)?.focus();
    };
    const input = $(".search-line input", app);
    if (input) input.oninput = () => { state.q = input.value; const pos = input.selectionStart; paint(); const again = $(".search-line input", app); again.focus(); again.setSelectionRange(pos, pos); };
  }

  // Smallest view: photos only. A + on each photo (always on touch screens, on hover with a mouse)
  // opens the name with Add to this week; with a mouse the name also shows on hover.
  // No photo: the name box (the hover look) and the + always show.
  function tile(r) {
    const name = esc(niceTitle(r.title));
    return `<div class="card tile${r.image_url ? "" : " no-photo"}">
      <a class="photo" href="#/recipe/${encodeURIComponent(r.id)}" style="${photoStyle(r, true)}" aria-label="${name}"><span class="tile-name" aria-hidden="true"><span class="t-label recipe-name">${name}</span>${r.total_minutes ? `<span class="t-label grey">About ${esc(duration(r.total_minutes))}</span>` : ""}</span></a>
      <button class="tile-more" data-id="${esc(r.id)}" aria-label="${name}: add to this week or open">${icon("plus", true)}</button>
    </div>`;
  }
  function more(r) {
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-recipe recipe-name">${esc(niceTitle(r.title))}</span><button class="t-label grey" data-close>Close</button></div>
      ${r.total_minutes ? `<p class="tile-time t-label">${icon("time", true)} About ${esc(duration(r.total_minutes))}</p>` : ""}
      ${r.tags[0] ? `<p class="t-label grey">${esc(r.tags.join(" · "))}</p>` : ""}
      <div class="tile-actions">
        <button class="btn-text t-label" data-act="week">${icon("plus", true)} Add to this week</button>
        <a class="btn-text grey t-label" href="#/recipe/${encodeURIComponent(r.id)}">Open recipe ${icon("open", true)}</a>
      </div>`, r.title, { center: "wide" });
    el.querySelector('[data-act="week"]').onclick = () => { close(); pickDay(r); };
    el.querySelector("a").onclick = () => close();
  }

  function card(r, v) {
    if (v === 4) return tile(r);
    const ic = tagIcon(r.tags);
    const meta = [r.tags[0], minutes(r.total_minutes)].filter(Boolean).join(" · ");
    return `<a class="card" href="#/recipe/${encodeURIComponent(r.id)}">
      <div class="photo" style="${photoStyle(r, v !== 1)}" role="img" aria-label="${esc(r.title)}"></div>
      <span class="name t-recipe recipe-name">${esc(niceTitle(r.title))}</span>${meta ? `<span class="meta t-label">${ic ? icon(ic, true) : ""}${esc(meta)}</span>` : ""}
    </a>`;
  }

  paint();
}
