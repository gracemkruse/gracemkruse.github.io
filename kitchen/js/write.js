// Writing on a recipe (Figma 12 "Explore · Notes & Or", W1–W4).
// Hold a line (or right-click it on a computer) → a small card: edit the line to change the recipe, type under it to add a note.
// Changes show what changed: the old words grey and crossed out, your words in green. Notes sit under their line in grey.
// The tip (chef hat in a green circle) is only on screen while there's a tip to give.
import { esc } from "./ui.js";
import { icon } from "./icons.js";

// Hold for half a second, or right-click. A quick tap still does the line's usual job (ticking a step).
export function holdable(el, open) {
  let timer = null, x = 0, y = 0, fired = false;
  const cancel = () => clearTimeout(timer);
  el.addEventListener("pointerdown", e => {
    if (e.button || e.target.closest("textarea, input")) return;
    fired = false; x = e.clientX; y = e.clientY; cancel();
    timer = setTimeout(() => { fired = true; navigator.vibrate?.(8); open(); }, 500);
  });
  el.addEventListener("pointermove", e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 8) cancel(); });
  for (const k of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(k, cancel);
  // the click that ends a hold shouldn't also tick the step or follow the link
  el.addEventListener("click", e => { if (fired) { e.preventDefault(); e.stopImmediatePropagation(); fired = false; } }, true);
  el.addEventListener("contextmenu", e => { e.preventDefault(); cancel(); if (!fired) open(); fired = true; setTimeout(() => (fired = false), 600); });
}

// Word-by-word change from `was` to `now`: removed words grey and crossed out, then the new words in green.
export function diffHtml(was, now) {
  const A = String(was || "").split(/\s+/).filter(Boolean), B = String(now || "").split(/\s+/).filter(Boolean);
  const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [], push = (t, w) => { const last = out[out.length - 1]; if (last && last.t === t) last.w.push(w); else out.push({ t, w: [w] }); };
  let i = 0, j = 0;
  while (i < n && j < m) { if (A[i] === B[j]) { push("=", A[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) push("-", A[i++]); else push("+", B[j++]); }
  while (i < n) push("-", A[i++]); while (j < m) push("+", B[j++]);
  return out.map(x => { const t = esc(x.w.join(" ")); return x.t === "=" ? t : x.t === "-" ? `<s class="was">${t}</s>` : `<span class="now">${t}</span>`; }).join(" ");
}

// The card that opens in place of a held line. line = null for a note on its own (Notes for next time).
// onSave({ line, note }) saves; onUndo puts the line back the way the recipe had it.
let closeOpen = null;
export function writeCard(row, { line = null, note = "", original = null, lineClass = "t-instr", placeholder = "Type to add a note", onSave, onUndo }) {
  closeOpen?.();
  const dim = document.createElement("div"); dim.className = "write-dim";
  const card = document.createElement("div"); card.className = "write-card"; card.setAttribute("role", "dialog"); card.setAttribute("aria-label", line == null ? "Note" : "Write on this line");
  card.innerHTML = `
    ${line == null ? "" : `<textarea class="w-line ${lineClass}" rows="1" aria-label="The line (edit it to change the recipe)">${esc(line)}</textarea>
    <span class="w-hint t-instr grey">Tap to edit</span>`}
    <textarea class="w-note t-note" rows="1" placeholder="${esc(placeholder)}" aria-label="Note">${esc(note || "")}</textarea>
    <div class="w-actions">
      ${original && onUndo ? `<button type="button" class="btn-text grey t-label" data-w="undo">Back to the original</button>` : ""}
      <span class="spacer"></span>
      <button type="button" class="btn-text grey t-label" data-w="cancel">Cancel</button>
      <button type="button" class="btn-text t-label" data-w="save">Save</button>
    </div>`;
  const lift = row.closest(".detail-ings, .detail-method");
  // the dim goes in the same layer as the page (on phones the page scrolls in its own box), so the card can sit above it
  row.hidden = true; row.after(card); (row.closest(".app") || document.body).appendChild(dim); lift?.classList.add("lifted");
  const grow = t => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; };
  card.querySelectorAll("textarea").forEach(t => { grow(t); t.addEventListener("input", () => grow(t)); });
  const close = () => { card.remove(); dim.remove(); row.hidden = false; lift?.classList.remove("lifted"); document.removeEventListener("keydown", key); closeOpen = null; window.dispatchEvent(new Event("kitchen:wrote")); };
  closeOpen = close;
  window.dispatchEvent(new Event("kitchen:write"));   // the tour waits for this
  const lineEl = card.querySelector(".w-line"), noteEl = card.querySelector(".w-note");
  const save = async () => {
    const b = card.querySelector('[data-w="save"]'); b.disabled = true;
    try { await onSave({ line: lineEl ? lineEl.value.replace(/\s*\n\s*/g, " ").trim() : null, note: noteEl.value.trim() }); close(); }
    catch (e) { console.error(e); b.disabled = false; card.querySelector(".w-error")?.remove(); card.insertAdjacentHTML("beforeend", `<p class="w-error t-label clay">${esc(e.message || "Couldn’t save. Try again.")}</p>`); }
  };
  const key = e => { if (e.key === "Escape") close(); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save(); };
  document.addEventListener("keydown", key);
  dim.onclick = close;
  card.querySelector('[data-w="cancel"]').onclick = close;
  card.querySelector('[data-w="save"]').onclick = save;
  const undo = card.querySelector('[data-w="undo"]');
  if (undo) undo.onclick = async () => { try { await onUndo(); close(); } catch (e) { console.error(e); } };
  card.scrollIntoView({ block: "center", behavior: "smooth" });
  noteEl.focus({ preventScroll: true });
  tipLearned();
  return close;
}

// ---- Tip: "Tap and hold any line…" ----
// Shown when a recipe opens, in the first 3 recipes you open, for everyone (people who used the app before too).
// Never again after Got it or your first hold.
// The chef hat and its circle are both green, and only on screen while the tip is.
const TIP = "kitchen-tip-hold-2";   // -2: started over 12/18 so everyone sees it, not only people who tick a step
const tipState = () => { try { return JSON.parse(localStorage.getItem(TIP) || "{}"); } catch { return {}; } };
const saveTip = s => { try { localStorage.setItem(TIP, JSON.stringify(s)); } catch {} };
export function maybeTip(recipeId) {
  const s = tipState(); s.seen ||= [];
  if (s.done || s.seen.length >= 3 || s.seen.includes(recipeId) || document.querySelector(".tip, .tour-card")) return;
  s.seen.push(recipeId); saveTip(s);
  const words = matchMedia("(hover: hover) and (pointer: fine)").matches
    ? "Click and hold any line, or right-click it, to add a note or change it."
    : "Tap and hold any line to add a note or change it.";
  const tip = document.createElement("div"); tip.className = "tip"; tip.setAttribute("role", "status");
  tip.innerHTML = `<div class="tip-bubble"><p class="t-instr">${words}</p><button class="btn-text grey t-label" data-got>Got it</button></div>
    <span class="tip-badge" aria-hidden="true">${icon("chef")}</span>`;
  document.body.appendChild(tip);
  tip.querySelector("[data-got]").onclick = () => tipLearned();
  setTimeout(() => hideTip(), 12000);
}
function hideTip() { const t = document.querySelector(".tip"); if (!t) return; t.classList.add("out"); setTimeout(() => t.remove(), 400); }
export function tipLearned() { const s = tipState(); if (!s.done) { s.done = true; saveTip(s); } hideTip(); }
// leaving the recipe takes the tip with it
window.addEventListener("hashchange", () => { document.querySelector(".tip")?.remove(); closeOpen?.(); });
