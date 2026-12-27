import * as data from "../data.js";
import { icon, tagIcon } from "../icons.js";
import { esc, $, $$, toast, minutes, amount, scaleAmount, timesLabel, photoStyle, sourceName, isWebLink, notionNote, niceTitle, iso, pref, sentence, addDays, fromIso, dayLabel, sheet } from "../ui.js";
import { pickDay, pickStatus, pickFrom } from "../pickers.js";
import { parseIngredient } from "../parse.js";
import { holdable, diffHtml, writeCard, maybeTip } from "../write.js";
import { directShare } from "./share.js";
import { accountButton, wireAccount } from "../account.js";
import { showTag } from "./gallery.js";

// Made ½×, 2×, 7×…: kept while you stay on the recipe (a note redraws the page), back to 1× when you leave.
let kept = null;
window.addEventListener("hashchange", () => { kept = null; });

// Recipe page. Phone: one column (photo + facts, ingredients, method).
// iPad and desktop: ingredients stay on the left while the method scrolls on the right.
// Tap a step to check it off; it dims.
export async function detailView(id, app) {
  const r = await data.getRecipe(id);
  const made = r ? await data.timesMade(r.id) : 0;
  if (!r) { app.innerHTML = `<p class="t-item">That recipe isn’t here anymore.</p><p><a class="btn-text" href="#/recipes">Back to recipes</a></p>`; return; }
  // stock status is a dropdown: In stock / Low / Out / Unknown (B-146, B-147)
  const STATUS = { out: ["Out", "clay"], low: ["Low", "grey"], in_stock: ["In stock", "green"], not_tracked: ["Unknown", "grey"] };
  // "Or" lines (B-33): the choice is kept on the next planned meal of this recipe; when it isn't planned, just while you look.
  const today = iso(new Date());
  const upcoming = (await data.listWeek(today, iso(addDays(new Date(), 13))).catch(() => [])).find(m => m.recipe.id === r.id && m.status === "planned");
  // how many times over: the planned meal's amount, or 1×
  let times = kept?.id === r.id ? kept.t : (upcoming?.scale || 1);
  const serves = () => { const n = parseFloat(r.servings); return n ? String(r.servings).replace(String(n), timesLabel(n * times)) : r.servings; };
  const forLabel = () => [r.servings ? `for ${serves()}` : "", times !== 1 || !r.servings ? `${timesLabel(times)}×` : ""].filter(Boolean).join(" · ");
  const status = g => { const [l, c] = STATUS[g.stock_status] || STATUS.not_tracked;
    return g.ingredient_id ? `<button class="stock t-label ${c}" data-ing="${esc(g.ingredient_id)}" data-now="${esc(g.stock_status)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(g.name)}: ${l}. Change">${l}${icon("down", true)}</button>` : ""; };
  const link = isWebLink(r.source_url) ? r.source_url : null;
  const host = link ? sourceName(link) : "";
  const bookNote = [link || !r.source_url ? "" : notionNote(r.source_url), r.source_notes].filter(Boolean).join(", ");
  const facts = [
    r.servings ? ["serves", "Serves", serves()] : null,
    r.total_minutes ? ["time", "Time", minutes(r.total_minutes).replace("′", " min")] : null,
    ["made", "Made", made ? `${made}×` : "Not yet"],
    r.shared_by ? ["share", "Shared by", esc(r.shared_by)] : null,
    link ? ["source", "Source", `<a href="${esc(link)}" target="_blank" rel="noopener">${esc(host || "Link")}</a>`, true] : bookNote ? ["source", "Source", esc(bookNote), true] : null,
    r.tags.length ? ["", "Tags", `<span class="pills">${r.tags.map(t => `<button class="pill t-ing" data-tag="${esc(t)}">${esc(t)}</button>`).join("")}</span>`, true, "tags"] : null,
  ].filter(Boolean);
  const done = doneSteps(r.id);
  const orKey = "kitchen-or-" + r.id;
  const picks = upcoming ? { ...upcoming.choices } : (() => { try { return JSON.parse(sessionStorage.getItem(orKey) || "{}"); } catch { return {}; } })();
  // each choice with its amount: its own ("1 rosemary sprig") or the line's
  const choicesOf = g => [{ name: g.name, ingredient_id: g.ingredient_id, stock_status: g.stock_status, amount: g.amount, unit: g.unit },
    ...(g.alts || []).map(a => ({ ...a, amount: a.amount !== undefined ? a.amount : g.amount, unit: a.amount !== undefined ? a.unit : g.unit }))];
  const pickOf = g => choicesOf(g).find(a => String(a.ingredient_id) === String(picks[g.ingredient_id])) || choicesOf(g)[0];
  // Writing on a line: notes in grey under it; a change shows the recipe's words crossed out and yours in green.
  const marks = r.step_notes || {};
  const lineText = g => [amount(g.amount, g.unit), sentence(g.label || g.name) + (g.prep ? `, ${g.prep}` : "")].filter(Boolean).join(" ");
  const ingRow = (g, i) => {
    const was = g.original ? parseIngredient(g.original) : null;
    const cur = g.alts?.length ? pickOf(g) : g;
    const sc = (a, u) => { const q = scaleAmount(a, u, times); return amount(q.amount, q.unit); };
    const nowQ = sc(cur.amount, cur.unit), wasQ = was ? sc(was.amount, was.unit) : nowQ;
    const qty = wasQ !== nowQ ? `<span class="now">${esc(nowQ || "—")}</span><s class="was">${esc(wasQ || "—")}</s>` : esc(nowQ);
    const words = sentence(g.label || g.name) + (g.prep ? `, ${g.prep}` : ""), wasWords = was ? sentence(was.name) + (was.prep ? `, ${was.prep}` : "") : words;
    const name = g.alts?.length
      ? `<button class="or-pick" data-or="${i}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(sentence(cur.name))}, or ${esc(choicesOf(g).filter(a => a !== cur).map(a => a.name).join(", "))}. Choose"><span>${esc(sentence(cur.name))}${g.prep ? `, ${esc(g.prep)}` : ""}</span>${icon("down", true)}</button>`
      : wasWords !== words ? diffHtml(wasWords, words)
      : g.ingredient_id ? `<a class="ing-link" href="#/ingredient/${encodeURIComponent(g.ingredient_id)}?from=recipe-${encodeURIComponent(r.id)}">${esc(sentence(g.label || g.name))}</a>${g.prep ? `, ${esc(g.prep)}` : ""}` : esc(words);
    return `<div class="ing-row" data-line="${i}"${g.section ? ` data-in="i${r.ingredients.findIndex(x => x.section === g.section)}"` : ""}>
              <span class="qty t-ing">${qty}</span>
              <span class="name t-ing">${name}</span>
              ${status({ ...cur, name: cur.name })}
              ${g.note ? `<p class="line-note t-note">${esc(g.note)}</p>` : ""}
            </div>`;
  };
  const cookNotes = String(r.cook_notes || "").split("\n").map(x => x.trim()).filter(Boolean);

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
          <div class="section-head"><span class="t-label">Ingredients</span><button class="serves-btn t-label" type="button" data-scale aria-haspopup="menu" aria-expanded="false" aria-label="Amounts: ${esc(forLabel())}. Change"><span>${esc(forLabel())}</span>${icon("down", true)}</button></div>
          ${r.ingredients.length ? r.ingredients.map((g, i) => `${g.section && g.section !== r.ingredients[i - 1]?.section ? secHead(g.section, "i" + i) : ""}
            ${ingRow(g, i)}`).join("") : `<p class="t-ing grey">No ingredients yet.</p>`}
        </aside>

        <section class="detail-method">
          ${r.steps.length || r.notes ? `<div class="section-head"><span class="t-label">Method</span></div>` : ""}
          ${r.notes ? `<details class="notes-box"${pref.get("notes", "open") === "open" ? " open" : ""}><summary class="t-label grey">Description ${icon("down", true)}</summary><p class="notes t-instr">${esc(r.notes)}</p></details>` : ""}
          ${r.steps.length ? `<ol class="steps">${stepList(r.steps, done, marks)}</ol>` : ""}
          <div class="section-head cook-head"><span class="t-label">Notes</span></div>
          <div class="cook-notes">
            ${cookNotes.map((t, k) => `<button class="cook-note t-note" data-cn="${k}">${esc(t)}</button>`).join("")}
            <button class="cook-note t-instr grey" data-cn="new">Add a note for next time</button>
          </div>
          <button class="btn-primary t-label done-cook" data-act="cooked" aria-pressed="false">${icon("check", true)} Done cooking</button>
          <div class="danger-zone"><button class="btn-text grey t-label" data-act="delete">Delete</button></div>
        </section>
      </div>
    </article>`;

  wireAccount(app);
  // a tag opens Recipes filtered to it
  $$(".pill[data-tag]", app).forEach(b => b.onclick = () => { showTag(b.dataset.tag); location.hash = "#/recipes"; });
  $('[data-act="week"]', app).onclick = () => pickDay(r, times);
  // Amounts: ½, Original, 2×, or any number (B-239). Redraws the page in place; a planned meal follows so the list matches.
  const scaleBtn = $("[data-scale]", app);
  const setTimes = async t => {
    t = Math.max(0.5, Math.round(t * 2) / 2); if (t === times) return;
    times = t; kept = { id: r.id, t };
    if (upcoming) { upcoming.scale = t; data.setMealScale(upcoming.id, t).catch(err => { console.error(err); toast("Couldn’t save that amount on the Meal Plan."); }); }
    const y = (document.querySelector(".app")?.scrollTop) ?? 0, wy = window.scrollY;
    await detailView(r.id, app);
    const box = document.querySelector(".app"); if (box) box.scrollTop = y; window.scrollTo(0, wy);
  };
  scaleBtn.onclick = async () => {
    const base = parseFloat(r.servings);
    const lab = (t, name) => name + (base ? ` · ${timesLabel(base * t)}` : "");
    const v = await pickFrom(scaleBtn, [["0.5", lab(0.5, "½")], ["1", lab(1, "Original")], ["2", lab(2, "2×")], ["other", "Other amount…"]], null, "Amounts");
    if (!v) return;
    if (v !== "other") return setTimes(Number(v));
    const t = await askTimes(times, base);
    if (t) setTimes(t);
  };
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
  const cookedBtn = $('[data-act="cooked"]', app);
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
  // the "hold a line" tip, a moment after the recipe opens (first 3 recipes)
  setTimeout(() => { if (document.body.contains(app.querySelector(".detail"))) maybeTip(r.id); }, 1200);
  // ---- writing on the recipe ----
  // after saving, redraw only if you're still on this recipe (the tour, or you, may have moved on meanwhile)
  const here = () => location.hash === `#/recipe/${encodeURIComponent(r.id)}`;
  const save = async changes => { await data.saveRecipe({ ...r, ...changes }); if (here()) await detailView(r.id, app); };
  // a step: change its words, add a note
  $$("[data-step]", app).forEach(b => holdable(b, () => {
    const i = +b.dataset.step, text = r.steps[i], m = marks[text] || {};
    writeCard(b, { line: text, note: m.note, original: m.original,
      onSave: async ({ line, note }) => {
        if (!line) throw new Error("Write the step, or Cancel.");
        const original = m.original || text, steps = [...r.steps], step_notes = { ...marks };
        steps[i] = line; delete step_notes[text];
        if (note || original !== line) step_notes[line] = { note: note || null, original: original !== line ? original : null };
        await save({ steps, step_notes });
      },
      onUndo: async () => { const steps = [...r.steps], step_notes = { ...marks }; steps[i] = m.original; delete step_notes[text]; if (m.note) step_notes[m.original] = { note: m.note, original: null }; await save({ steps, step_notes }); },
    });
  }));
  // an ingredient: change the amount or the words, add a note
  $$("[data-line]", app).forEach(row => holdable(row, () => {
    const i = +row.dataset.line, g = r.ingredients[i], text = lineText(g);
    writeCard(row, { line: text, note: g.note, original: g.original, lineClass: "t-ing",
      onSave: async ({ line, note }) => {
        const ings = [...r.ingredients], original = g.original || text;
        if (line === text) ings[i] = { ...g, note };
        else {
          const p = parseIngredient(line); if (!p) throw new Error("Write the ingredient, or Cancel.");
          const back = line === original ? null : original;
          // same ingredient, new amount or prep: it stays linked to your pantry; new words: linked afresh
          ings[i] = p.name.toLowerCase() === String(g.label || g.name).toLowerCase()
            ? { ...g, amount: p.amount, unit: p.unit, prep: p.prep, note, original: back }
            : { amount: p.amount, unit: p.unit, name: p.name, prep: p.prep, section: g.section, note, original: back };
        }
        await save({ ingredients: ings });
      },
      onUndo: async () => { const p = parseIngredient(g.original); const ings = [...r.ingredients];
        ings[i] = p && p.name.toLowerCase() === String(g.label || g.name).toLowerCase() ? { ...g, amount: p.amount, unit: p.unit, prep: p.prep, original: null } : { ...p, section: g.section, note: g.note, original: null };
        await save({ ingredients: ings }); },
    });
  }));
  // Notes for next time: tap one to change it (empty it to remove it), or add one
  $$("[data-cn]", app).forEach(b => {
    const open = () => { const k = b.dataset.cn, nw = k === "new";
      writeCard(b, { note: nw ? "" : cookNotes[+k], placeholder: "A note for next time",
        onSave: async ({ note }) => { const list = [...cookNotes]; if (nw) { if (!note) return; list.push(note); } else if (note) list[+k] = note; else list.splice(+k, 1);
          await save({ cook_notes: list.join("\n") || null }); } }); };
    b.onclick = open; holdable(b, open);
  });
  // an "or" line: pick which one you're using (its stock shows beside each)
  $$("[data-or]", app).forEach(b => b.onclick = async () => {
    const g = r.ingredients[+b.dataset.or], all = choicesOf(g), cur = pickOf(g);
    const own = new Set(all.map(a => amount(a.amount, a.unit))).size > 1;   // "6 sprigs Thyme" / "1 sprig Rosemary" when the amounts differ
    const v = await pickFrom(b, all.map(a => [String(a.ingredient_id), `${own ? amount(a.amount, a.unit) + " " : ""}${sentence(a.name)} · ${STATUS[a.stock_status]?.[0] || "Unknown"}`, ""]), String(cur.ingredient_id), "Choose one");
    if (!v) return;
    const main = String(g.ingredient_id), name = sentence(all.find(a => String(a.ingredient_id) === v).name);
    try {
      if (upcoming) await data.setMealChoice(upcoming.id, g.ingredient_id, v === main ? null : v);
      else { if (v === main) delete picks[main]; else picks[main] = v; sessionStorage.setItem(orKey, JSON.stringify(picks)); }
      await detailView(r.id, app);
      toast(upcoming ? `${name} for ${dayLabel(fromIso(upcoming.date))}, on its shopping list too.` : `Using ${name}.`);
    } catch (e) { console.error(e); toast("Couldn’t change it. Try again."); }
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
function stepList(steps, done, marks = {}) {
  // a step ending in ":" is a section heading (Sauce:); numbers count only real steps
  let n = 0, sec = null;
  return steps.map((s, i) => /:\s*$/.test(s) && s.length < 60
    ? `<li class="step-head">${secHead(s.replace(/:\s*$/, ""), sec = "m" + i)}</li>`
    : `<li${sec ? ` data-in="${sec}"` : ""}><button class="step${done.has(i) ? " done" : ""}" data-step="${i}" aria-pressed="${done.has(i)}"><span class="n t-label">${String(++n).padStart(2, "0")}</span><span class="t-instr">${marks[s]?.original ? diffHtml(marks[s].original, s) : esc(s)}</span>${marks[s]?.note ? `<span class="line-note t-note">${esc(marks[s].note)}</span>` : ""}</button></li>`).join("");
}
// Checked-off steps per recipe, kept until the tab is closed.
function doneSteps(id) { try { return new Set(JSON.parse(sessionStorage.getItem("kitchen-steps-" + id) || "[]")); } catch { return new Set(); } }
function saveDone(id, set) { try { sessionStorage.setItem("kitchen-steps-" + id, JSON.stringify([...set])); } catch {} }

// "How many times?" − 7× +, how many it serves, Done. Resolves the number, or null.
function askTimes(start, base) {
  return new Promise(resolve => {
    let t = start;
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-label">How many times?</span><button class="t-label grey" type="button" data-close>Cancel</button></div>
      <div class="times-step">
        <button class="times-btn" type="button" data-d="-1" aria-label="Fewer">${icon("minus", true)}</button>
        <span class="times-n t-page" aria-live="polite"></span>
        <button class="times-btn" type="button" data-d="1" aria-label="More">${icon("plus", true)}</button>
      </div>
      <p class="times-serves t-label grey"></p>
      <button class="btn-primary t-label times-done" type="button">Done</button>`, "How many times?", { center: "wide" });
    const show = () => { el.querySelector(".times-n").textContent = `${timesLabel(t)}×`; el.querySelector(".times-serves").textContent = base ? `Serves ${timesLabel(base * t)}` : ""; el.querySelector('[data-d="-1"]').disabled = t <= 0.5; };
    el.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { const d = Number(b.dataset.d); t = d > 0 ? (t < 1 ? 1 : t + 1) : (t <= 1 ? 0.5 : t - 1); show(); });
    el.closest(".sheet-wrap").querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => resolve(null)));
    el.querySelector(".times-done").onclick = () => { close(); resolve(t); };
    show();
  });
}
