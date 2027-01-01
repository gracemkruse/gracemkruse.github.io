import * as data from "../data.js";
import { icon, whiskIcon } from "../icons.js";
import { esc, $, $$, toast, photoStyle, niceTitle, isWebLink, amount, sheet } from "../ui.js";
// In the form, only the first letter is raised so saving never changes how a name is stored.
const capFirst = s => (s = String(s ?? "").trim()) && s[0].toUpperCase() + s.slice(1);
import { parseIngredient, parseRecipeText, toIngredients, splitSteps, ingredientHeading } from "../parse.js";

// Add and edit a recipe. Only the name is required.
// One page: the name, a photo (of the dish, or of a recipe to read in), a link (read right away when adding),
// then serves / time, tags, ingredients (one per line), method, description. Matches Figma 05 "Add & edit recipe".
// A new recipe in progress is kept in this browser until it's saved or cancelled (B-49).
const DRAFT = "kitchen-draft-new";
// "Sauce:" — a short line ending in a colon, with no amount in front, is a section heading
const isHeading = l => /^[^\d¼½¾⅓⅔⅛].{0,40}:\s*$/.test(String(l).trim());

export async function editView(id, app, draft = null) {
  const existing = id ? await data.getRecipe(id) : null;
  if (id && !existing) { app.innerHTML = `<p class="t-item">That recipe isn’t here anymore.</p>`; return; }
  const allTags = await data.listTags();
  let restored = false;
  if (!id && !draft) { const saved = loadDraft(); if (saved) { draft = saved; restored = true; } }
  // Editing and filling from a link, text or photo: what was found replaces those parts; tags and anything not found stay.
  const found = (k, v) => k !== "tags" && k !== "id" && (Array.isArray(v) ? (k === "ingredients" ? v.some(g => g && g.name) : v.length > 0) : v !== "" && v != null);
  const r = existing && draft ? { ...existing, ...Object.fromEntries(Object.entries(draft).filter(([k, v]) => found(k, v))) }
    : existing || draft || { title: "", servings: "", total_minutes: "", image_url: "", tags: [], ingredients: [], steps: [], notes: "", source_url: "", source_notes: "" };
  const selected = new Set(r.tags || []);
  // Each line shows the recipe's own wording; the pantry item it's linked to is remembered so saving keeps that link (B-144).
  const linked = new Map((existing?.ingredients || []).map(g => [String(g.label || g.name).trim().toLowerCase(), g.name]));
  const lineText = g => [amount(g.amount, g.unit), capFirst(g.label || g.name) + (g.prep ? `, ${g.prep}` : "")].filter(Boolean).join(" ");
  // a line ending in ":" ("Sauce:") starts a section; it's shown before the first line of each section
  const ingText = (r.ingredients || []).filter(g => g && g.name).map((g, i, all) => (g.section && g.section !== all[i - 1]?.section ? `${g.section}:\n` : "") + lineText(g)).join("\n");
  const unchanged = new Map((existing?.ingredients || []).map(g => [lineText(g), g]));     // a line you didn't touch saves exactly as it was
  const back = id ? `#/recipe/${encodeURIComponent(id)}` : "#/recipes";

  app.innerHTML = `
    <form class="form" novalidate>
      <div class="topline"><a class="btn-text grey t-label" href="${back}">${icon("back", true)} ${id ? "Recipe" : "Recipes"}</a></div>
      <textarea class="t-page title-input" name="title" rows="1" required placeholder="Recipe name" aria-label="Recipe name">${esc(niceTitle(r.title))}</textarea>

      ${id ? "" : `<div class="scan">
        <div class="btn-outline t-label scan-btn" role="button" tabindex="0" data-act="scan" title="Click to choose photos, or drag or paste them here">${icon("camera", false)} Scan a recipe
          <div class="paste-catch" contenteditable="true" inputmode="none" aria-label="Paste photos of a recipe here" tabindex="-1"></div></div>
        <input type="file" accept="image/*" multiple data-scan hidden>
        ${draft?._scanned ? `<button type="button" class="btn-text grey t-label" data-act="add-page">Add another page</button>` : ""}
      </div>`}

      <label class="field">${id ? `<span class="t-label">Link</span>` : ""}<input class="t-item" type="url" name="source_url" inputmode="url" autocomplete="off" placeholder="Paste a link to a recipe" aria-label="Link" value="${esc(r.source_url ?? "")}"></label>
      <p class="t-label clay" data-fill-status hidden></p>
      ${id ? `<label class="field"><span class="t-label">Recipe by</span><input class="t-item" name="source_notes" value="${esc(r.source_notes ?? "")}" placeholder="Optional"></label>` : ""}

      <div class="field">
        <span class="t-label">Dish photo</span>
        <div class="photo-box${r.image_url ? "" : " empty"}" style="${r.image_url ? photoStyle({ ...r, id: id || "new" }) : ""}" role="button" tabindex="0" aria-label="Dish photo: choose one, or drop or paste one here">
          <span class="photo-hint t-item"><span class="touch-only">Tap to take or choose a photo<br>or hold to paste one</span><span class="mouse-only">Click to choose a photo<br>or drag or paste one here</span></span>
          <div class="paste-catch" contenteditable="true" inputmode="none" aria-label="Paste a photo here" tabindex="-1"></div>
        </div>
        <input type="file" accept="image/*" data-file hidden>
        <div class="photo-actions">
          <button type="button" class="btn-text grey t-label" data-act="rm-photo" ${r.image_url ? "" : "hidden"}>Remove photo</button>
          <span class="hint t-label" data-photo-status></span>
        </div>
      </div>

      <div class="two">
        <label class="field"><span class="t-label">Serves</span><input class="t-item" name="servings" inputmode="numeric" value="${esc(r.servings ?? "")}" placeholder="4"></label>
        <label class="field"><span class="t-label">Time</span><input class="t-item" name="total_minutes" value="${esc(r.total_minutes ? r.total_minutes + " min" : "")}" placeholder="45 min"></label>
      </div>

      <div class="field">
        <span class="tags-head"><span class="t-label">Tags</span><button type="button" class="btn-text grey t-label" data-act="edit-tags" aria-pressed="false">Edit tags</button></span>
        <div class="chips">${[...new Set([...allTags, ...selected])].map(t => `<button type="button" class="chip t-ing" data-tag="${esc(t)}" aria-pressed="${selected.has(t)}">${esc(t)}</button>`).join("")}</div>
        <label class="input-line">${icon("plus", false, "green")}<input class="t-item" name="newtag" placeholder="New tag"></label>
      </div>

      <label class="field"><span class="field-head"><span class="t-label">Ingredients</span><span class="t-label">A line ending in : adds a section</span></span><span class="lined dots"><span class="lined-mirror t-ing" aria-hidden="true"></span><textarea class="t-ing grow" name="ingredients" placeholder="8 oz spaghetti&#10;1 cup pecorino, finely grated&#10;2 tsp black pepper, coarsely ground">${esc(ingText)}</textarea></span></label>
      <label class="field"><span class="field-head"><span class="t-label">Method</span><span class="t-label">A line ending in : adds a section</span></span><span class="lined nums"><span class="lined-mirror t-instr" aria-hidden="true"></span><textarea class="t-instr grow" name="steps" placeholder="One step per line">${esc((r.steps || []).join("\n"))}</textarea></span></label>
      <label class="field"><span class="t-label">Description</span><textarea class="t-instr grow" name="notes" placeholder="Optional">${esc(r.notes ?? "")}</textarea></label>

      <div class="form-actions">
        <span class="error t-label clay" aria-live="assertive"></span>
        <button class="btn-primary t-label" type="submit">${id ? "Save changes" : "Save recipe"}</button>
        <a class="btn-text grey t-label" href="${back}" data-act="cancel">Cancel</a>
      </div>
    </form>`;

  const form = $(".form", app), F = form.elements, chips = $(".chips", app);
  const fillStatus = $("[data-fill-status]", app);
  const say = (el, msg) => { el.textContent = msg; el.hidden = !msg; };

  // the name wraps and grows like a heading; Enter doesn't add a line
  // Ingredients get a dot and Method a number on each line, so separate lines are easy to see.
  // A see-through copy of the text sits behind the box and draws the marks in the margin; blank lines and "Sauce:" get none.
  const marks = el => {
    const m = el.previousElementSibling; if (!m?.classList.contains("lined-mirror")) return;
    const cs = getComputedStyle(el); Object.assign(m.style, { fontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing });
    let n = 0;
    m.innerHTML = (el.value || "").split("\n").map(l => { const t = l.trim(); const head = /:\s*$/.test(t) && t.length <= 40;
      return `<span class="ln${t && !head ? "" : " none"}" data-n="${t && !head ? String(++n).padStart(2, "0") : ""}">${esc(l) || " "}</span>`; }).join("");
  };
  const grow = el => { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; marks(el); };
  F.title.addEventListener("input", () => { F.title.value = F.title.value.replace(/\n/g, " "); grow(F.title); });
  F.title.addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });
  grow(F.title); requestAnimationFrame(() => grow(F.title)); document.fonts.ready.then(() => grow(F.title));

  // tags
  let editingTags = false;
  // an existing recipe keeps its tags as soon as you change them; a new tag is made right away either way
  const saveTagsNow = newTag => { if (!id && !newTag) return; data.saveTags(id || null, id ? [...selected] : [newTag]).catch(e => { console.error(e); toast("Couldn’t save the tag. Try again."); }); };
  const wireChip = c => c.onclick = () => {
    if (editingTags) return editTag(c);
    const t = c.dataset.tag; selected.has(t) ? selected.delete(t) : selected.add(t); c.setAttribute("aria-pressed", selected.has(t)); keep(); saveTagsNow();
  };
  const tagBtn = $('[data-act="edit-tags"]', app);
  tagBtn.onclick = () => { editingTags = !editingTags; chips.classList.toggle("editing", editingTags); tagBtn.textContent = editingTags ? "Done" : "Edit tags"; tagBtn.setAttribute("aria-pressed", editingTags); };
  // rename or delete a tag on every recipe (saved right away, not with the recipe)
  function editTag(c) {
    const name = c.dataset.tag;
    const { el, close } = sheet(`
      <div class="sheet-head"><span class="t-label">Edit tag</span><button type="button" class="t-label grey" data-close>Cancel</button></div>
      <label class="input-line"><input class="t-item" name="tagname" value="${esc(name)}" aria-label="Tag name"></label>
      <p class="t-label grey">Changes this tag on every recipe.</p>
      <div class="tile-actions"><button type="button" class="btn-text t-label" data-act="rename">Rename</button><button type="button" class="btn-text grey t-label" data-act="delete">Delete tag</button></div>`, "Edit tag");
    const input = el.querySelector("input"); input.focus(); input.select();
    const rename = async () => {
      const to = input.value.trim(); if (!to || to === name) { close(); return; }
      try {
        await data.renameTag(name, to); close();
        const twin = [...$$(".chip", chips)].find(x => x !== c && x.dataset.tag.toLowerCase() === to.toLowerCase());
        const on = selected.has(name) || (twin && selected.has(twin.dataset.tag)); selected.delete(name);
        if (twin) { c.remove(); if (on) { selected.add(twin.dataset.tag); twin.setAttribute("aria-pressed", "true"); } }
        else { c.dataset.tag = to; c.textContent = to; if (on) selected.add(to); }
        keep(); toast(`Renamed to “${to}”.`);
      } catch (e) { console.error(e); toast("Couldn’t rename. Try again."); }
    };
    el.querySelector('[data-act="rename"]').onclick = rename;
    input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); rename(); } });
    el.querySelector('[data-act="delete"]').onclick = async () => {
      if (!confirm(`Delete the tag “${name}”? It comes off every recipe; the recipes stay.`)) return;
      try { await data.deleteTag(name); close(); selected.delete(name); c.remove(); keep(); toast("Tag deleted."); }
      catch (e) { console.error(e); toast("Couldn’t delete. Try again."); }
    };
  }
  $$(".chip", chips).forEach(wireChip);
  // a new tag is added on Enter, or when you leave the box (or tap Save) with one typed, and saved right away
  const addTyped = () => {
    const t = F.newtag.value.trim(); if (!t) return;
    const known = [...selected, ...allTags, ...[...$$(".chip", chips)].map(c => c.dataset.tag)].find(x => x.toLowerCase() === t.toLowerCase());
    if (!known) { chips.insertAdjacentHTML("beforeend", `<button type="button" class="chip t-ing" data-tag="${esc(t)}" aria-pressed="true">${esc(t)}</button>`); wireChip(chips.lastElementChild); selected.add(t); }
    else { selected.add(known); const c = [...$$(".chip", chips)].find(x => x.dataset.tag === known); if (c) c.setAttribute("aria-pressed", "true"); }
    F.newtag.value = ""; keep(); saveTagsNow(!known ? t : null);
  };
  F.newtag.addEventListener("keydown", e => { if (e.key !== "Enter") return; e.preventDefault(); addTyped(); });
  F.newtag.addEventListener("blur", addTyped);

  // ---- dish photo (B-142): tap or click to take or choose one, drag one on, hold and Paste (phone) or ⌘V (computer) ----
  let photo = r.image_url || "", uploading = false;
  const box = $(".photo-box", app), photoStatus = $("[data-photo-status]", app), rm = $('[data-act="rm-photo"]', app);
  const fileInput = $("[data-file]", app), catcher = $(".paste-catch", box);
  const status = (msg, bad) => { photoStatus.textContent = msg; photoStatus.classList.toggle("clay", !!bad); };
  const showPhoto = () => {
    box.classList.toggle("empty", !photo);
    box.style.backgroundImage = photo ? `url("${photo.replace(/["\\]/g, encodeURIComponent)}")` : "";
    rm.hidden = !photo;
  };
  const isPhoto = f => f && (f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(f.name || ""));
  const usePhoto = async file => {
    if (!isPhoto(file)) return status("That isn’t a photo.", true);
    uploading = true; status("Uploading…");
    try { photo = await data.uploadPhoto(file); status(""); showPhoto(); keep(); }
    catch (ex) { console.error(ex); status(ex.message || "Couldn’t upload. Try again.", true); }
    uploading = false;
  };
  const useFiles = files => { const f = files.find(isPhoto); return f ? usePhoto(f) : status("That isn’t a photo.", true); };
  fileInput.onchange = e => { const files = [...e.target.files]; e.target.value = ""; if (files.length) useFiles(files); };
  rm.onclick = () => { photo = ""; showPhoto(); keep(); };
  // a tap opens the phone's own menu (Photo Library / Take Photo / Choose File).
  // On a phone the box holds an editable layer with no keyboard, so holding it brings up Paste.
  box.onclick = () => { catcher.blur(); fileInput.click(); };
  box.onkeydown = e => { if (e.target === box && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); fileInput.click(); } };

  // ---- scan a recipe: 1 to 3 photos of a recipe are read and fill in the form; "Add another page" reads one more ----
  const scanInput = $("[data-scan]", app);
  let adding = false;
  const scan = async files => {
    files = files.filter(isPhoto).slice(0, 3);
    if (!files.length) return say(fillStatus, "That isn’t a photo.");
    say(fillStatus, "");
    const done = busy("Reading the recipe…");
    try {
      const { draft: d } = await data.recipeFromPhotos(files); await done();
      await refill({ ...(adding ? addPage(current(), d) : d), _scanned: true });
    } catch (err) { await done(); console.error(err); say(fillStatus, err.message || "Couldn’t read that photo."); }
  };
  if (scanInput) {
    const more = $('[data-act="add-page"]', app);
    if (more) more.onclick = () => { adding = true; scanInput.click(); };
    scanInput.onchange = e => { const files = [...e.target.files]; e.target.value = ""; if (files.length) scan(files); };
  }
  // Scan and the dish photo take photos the same ways: tap or click, drag one on, hold and Paste (phone), ⌘V (computer)
  const scanBtn = $('[data-act="scan"]', app);
  const targets = [{ el: box, take: useFiles, say: m => status(m, true) }];
  if (scanBtn) targets.push({ el: scanBtn, take: files => { adding = false; return scan(files); }, say: m => say(fillStatus, m) });
  let last = box;   // ⌘V goes to the one last pointed at or used; the dish photo if neither
  for (const t of targets) {
    const c = $(".paste-catch", t.el);
    // a phone may drop the pasted photo into the box as a picture instead of a file: take it from there
    c.addEventListener("input", async () => {
      const img = c.querySelector("img"); c.textContent = "";
      if (!img?.src) return;
      try { const blob = await (await fetch(img.src)).blob(); if (blob.type.startsWith("image/")) t.take([new File([blob], "pasted.jpg", { type: blob.type })]); }
      catch (ex) { console.error(ex); t.say("Couldn’t get that photo. Try again."); }
    });
    t.el.addEventListener("pointerenter", () => { last = t.el; });
    t.el.addEventListener("focusin", () => { last = t.el; });
    // drag a photo from the desktop or another window onto it
    let depth = 0;
    t.el.addEventListener("dragenter", e => { e.preventDefault(); depth++; t.el.classList.add("dragging"); });
    t.el.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
    t.el.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; t.el.classList.remove("dragging"); } });
    t.el.addEventListener("drop", async e => {
      e.preventDefault(); depth = 0; t.el.classList.remove("dragging"); last = t.el;
      const files = [...(e.dataTransfer?.files || [])];
      if (files.length) return t.take(files);
      const url = e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain");   // a photo dragged from a web page
      if (url && /^https?:/i.test(url)) { try { const blob = await data.photoFromLink(url.trim()); await t.take([new File([blob], "dropped.jpg", { type: blob.type })]); } catch (ex) { console.error(ex); t.say("Couldn’t get that photo. Save it, then drop the file."); } }
    });
  }
  if (scanBtn) {
    scanBtn.onclick = () => { $(".paste-catch", scanBtn).blur(); adding = false; scanInput.click(); };
    scanBtn.onkeydown = e => { if (e.target === scanBtn && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); adding = false; scanInput.click(); } };
  }
  // a photo dropped anywhere else shouldn't open in the browser
  const stopDrop = e => { if (!document.body.contains(form)) { window.removeEventListener("dragover", stopDrop); window.removeEventListener("drop", stopDrop); return; } if (!targets.some(t => t.el.contains(e.target))) e.preventDefault(); };
  window.addEventListener("dragover", stopDrop); window.addEventListener("drop", stopDrop);
  // paste: ⌘V / Ctrl+V, or Paste from the hold menu on a phone
  const onPaste = e => {
    if (!document.body.contains(form)) { document.removeEventListener("paste", onPaste); return; }
    const t = targets.find(t => t.el.contains(e.target)) || targets.find(t => t.el === last) || targets[0];
    const items = [...(e.clipboardData?.items || [])].filter(i => i.kind === "file" && i.type.startsWith("image/")).map(i => i.getAsFile()).filter(Boolean);
    const all = items.length ? items : [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/"));
    if (all.length) { e.preventDefault(); $(".paste-catch", t.el).textContent = ""; t.take(all); }
    else if (e.target.classList?.contains("paste-catch")) { e.preventDefault(); t.say("No photo copied. Copy a photo, then hold here and tap Paste."); }
  };
  document.addEventListener("paste", onPaste);

  // ---- fill from a link or pasted text (dims the screen with a whisk while it reads) ----
  const refill = async d => { clearDraft(); await editView(id, app, d); toast("Filled in. Check it over, then save."); };
  const readLink = async url => {
    say(fillStatus, "");
    const done = busy("Reading the recipe…");
    try { const { draft: d, message } = await data.recipeFromLink(url); await done(); await refill(d); if (message) toast(message); window.dispatchEvent(new Event("kitchen:filled")); }
    catch (err) { await done(); console.error(err); say(fillStatus, err.message || "Couldn’t read that link."); window.dispatchEvent(new Event("kitchen:fill-failed")); }
  };
  // the tour's "Fill it in": puts its recipe link in the box and reads it
  if (!id) {
    const fromTour = ev => { if (!F.source_url.isConnected) return window.removeEventListener("kitchen:tour-fill", fromTour); F.source_url.value = ev.detail; readLink(ev.detail); };
    window.addEventListener("kitchen:tour-fill", fromTour);
  }
  // adding a recipe: pasting a link is enough, it's read right away (B-83). Editing: the link is just saved.
  F.source_url.addEventListener("paste", e => {
    if (id) return;
    const text = (e.clipboardData?.getData("text") || "").trim();
    if (!/^https?:\/\/\S+$/i.test(text)) return;
    e.preventDefault(); F.source_url.value = text; readLink(text);
  });
  F.source_url.addEventListener("keydown", e => {
    if (e.key !== "Enter") return; e.preventDefault();
    if (id) return;
    const v = F.source_url.value.trim(); if (!v) return;
    if (/^https?:\/\//i.test(v)) readLink(v); else say(fillStatus, "Paste the full link, starting with https://");
  });
  // a whole recipe pasted into Ingredients or Method is split into both (and the name, if it's empty) (B-38)
  for (const area of [F.ingredients, F.steps]) area.addEventListener("paste", e => {
    const text = e.clipboardData?.getData("text") || "";
    const t = parseRecipeText(text);
    if (!(t.ingredients.length && t.steps.length) || text.split("\n").length < 4) return pasteInto(area, text, e);
    e.preventDefault();
    if (!F.title.value.trim() && t.title) { F.title.value = t.title; grow(F.title); }
    if (!F.servings.value.trim() && t.servings) F.servings.value = t.servings;
    if (!F.total_minutes.value.trim() && t.time) F.total_minutes.value = t.time;
    F.ingredients.value = toIngredients(t.ingredients).map((g, i, all) => (g.section && g.section !== all[i - 1]?.section ? `${g.section}:\n` : "") + lineText(g)).join("\n");
    F.steps.value = splitSteps(t.steps).join("\n");
    $$("textarea.grow", form).forEach(grow);
    keep(); toast("Split into ingredients and method. Check it over, then save.");
  });
  // just ingredients, or just the method, pasted into its own box (B-250, B-251):
  // ingredients: aisle and part headings ("Dairy", "For the sauce") become sections; method: one step per sentence, no "1." numbers
  function pasteInto(area, text, e) {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2 && !(area === F.steps && splitSteps(lines).length > 1)) return;
    const out = area === F.ingredients
      ? lines.map(l => { const h = ingredientHeading(l); return h ? `${h}:` : l.replace(/^[-•*▢□]\s*/, ""); })
      : splitSteps(lines.map(l => l.replace(/^(step\s*)?\d+[.)]\s*/i, "")).filter(l => !/^\d+[.)]?$/.test(l)));
    const joined = out.join("\n"); if (joined === text.trim()) return;
    e.preventDefault();
    area.setRangeText(joined, area.selectionStart, area.selectionEnd, "end");
    grow(area); keep();
  }
  // the boxes grow with what's typed
  $$("textarea.grow", form).forEach(t => { grow(t); t.addEventListener("input", () => grow(t)); });

  // ---- the recipe as typed so far ----
  const current = () => ({
    id, title: F.title.value, servings: F.servings.value, total_minutes: toMinutes(F.total_minutes.value), image_url: photo, tags: [...selected],
    ingredients: (() => { let section = null;
      return F.ingredients.value.split("\n").map(l => {
        const h = isHeading(l) ? l.trim().replace(/:\s*$/, "") : ingredientHeading(l);   // "Dairy" counts too, with or without ":"
        if (h) { section = h; return null; }
        const same = unchanged.get(l.trim()); if (same) return { ...same, section };
        const g = parseIngredient(l); return g && { ...g, section, item: linked.get(String(g.name).trim().toLowerCase()) }; }).filter(Boolean); })(),
    steps: F.steps.value.split("\n"), notes: F.notes.value, source_url: F.source_url.value.trim(), source_notes: F.source_notes ? F.source_notes.value : (r.source_notes || ""),
  });
  // keep a new recipe in this browser while it's being written
  let timer = null;
  function keep() { if (id) return; clearTimeout(timer); timer = setTimeout(() => saveDraft(current()), 300); }
  form.addEventListener("input", keep);
  if (!id && draft) saveDraft(current());
  if (restored) toast("Picked up where you left off.", { label: "Start over", run: () => { clearDraft(); editView(null, app); } });
  $('[data-act="cancel"]', app).onclick = () => { if (!id) clearDraft(); };

  form.addEventListener("submit", async e => {
    e.preventDefault(); addTyped();
    const err = $(".error", app); err.textContent = "";
    if (!F.title.value.trim()) { err.textContent = "Add a name."; F.title.focus(); return; }
    if (uploading) { err.textContent = "The photo is still uploading."; return; }
    const btn = $('button[type="submit"]', form); btn.disabled = true;
    try { const newId = await data.saveRecipe(current()); clearTimeout(timer); if (!id) clearDraft(); toast("Saved."); location.hash = `#/recipe/${encodeURIComponent(newId)}`; }
    catch (ex) { console.error(ex); err.textContent = "Couldn’t save. " + (ex.message || "Try again."); btn.disabled = false; }
  });
}

// Another page of the same recipe: keep what's there, add what's new, fill what's empty.
function addPage(cur, d) {
  const key = s => String(s || "").trim().toLowerCase();
  const ings = cur.ingredients.filter(g => g && g.name);
  const have = new Set(ings.map(g => key(g.name)));
  const steps = cur.steps.filter(s => s.trim()), seen = new Set(steps.map(key));
  return {
    ...cur,
    title: cur.title.trim() ? cur.title : d.title,
    servings: cur.servings || d.servings, total_minutes: cur.total_minutes || d.total_minutes,
    notes: cur.notes.trim() ? cur.notes : d.notes, source_notes: cur.source_notes || d.source_notes,
    tags: [...new Set([...(cur.tags || []), ...(d.tags || [])])],
    ingredients: [...ings, ...(d.ingredients || []).filter(g => g && g.name && !have.has(key(g.name)))],
    steps: [...steps, ...(d.steps || []).filter(s => s && !seen.has(key(s)))],
  };
}

// Dims the screen with a stirring whisk until done() is called (B-42).
function busy(text) {
  const el = document.createElement("div");
  el.className = "busy"; el.setAttribute("role", "status");
  el.innerHTML = `<div class="busy-panel">${whiskIcon()}<span class="t-label">${esc(text)}</span></div>`;
  document.body.appendChild(el);
  const start = Date.now();   // shows for at least 2 seconds, so the whisk can be seen
  return () => new Promise(res => setTimeout(() => { el.remove(); res(); }, Math.max(0, 2000 - (Date.now() - start))));
}

// "45", "45 min", "1 hr", "1 hr 30 min", "1:30" → minutes ("" stays empty)
function toMinutes(v) {
  v = String(v || "").trim().toLowerCase(); if (!v) return "";
  const hm = v.match(/^(\d+):(\d{1,2})$/); if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const h = v.match(/(\d+(?:\.\d+)?)\s*h/), m = v.match(/(\d+)\s*m/);
  if (h || m) return Math.round((h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0));
  const n = v.match(/\d+/); return n ? Number(n[0]) : "";
}

function loadDraft() { try { const d = JSON.parse(localStorage.getItem(DRAFT) || "null"); return d && (d.title || d.ingredients?.length || d.steps?.some(Boolean)) ? d : null; } catch { return null; } }
function saveDraft(d) { try { localStorage.setItem(DRAFT, JSON.stringify({ ...d, id: null })); } catch {} }
function clearDraft() { try { localStorage.removeItem(DRAFT); } catch {} }
