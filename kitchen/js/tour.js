// How it works: a welcome card, then 11 steps on the real screens, then "You're all set" (Figma 03 · F22).
// The screen dims except the thing to tap, which gets a green ring; a white card beside it says what to do.
// A step moves on when you actually do the thing (Next only where there's nothing to tap).
// Starts by itself for a new account; your initial → How it works replays it.
import * as data from "./data.js";
import { esc, toast } from "./ui.js";
import { openFeedback } from "./feedback.js";

const KEY = "kitchen-tour";   // current step index while a tour is running (this device); 0 = the welcome card
// The recipe a new account adds during the tour (so nobody needs a link of their own).
export const TOUR_LINK = "https://www.bonappetit.com/recipe/curried-lentil-tomato-and-coconut-soup";
// Each step: where it happens, what to ring, the words, and what moves it on.
//   target: a selector, or a list of selectors ringed together.
//   advance: an app event name ("kitchen:planned" …), { route } to wait for a page, or "next" for a button.
//   next: true also shows Next on a step that waits for an event.
//   then: where to go once it's done, so the next step's screen opens by itself.
//   jump: how many steps a route advance moves on (2 skips the step after it).
//   spare: only used when the step before it couldn't be done; it keeps the step number before it.
//   fill: the card's button fills in the tour recipe instead of Next.
//   light: no dim, so you can see the page (only the green ring and the card).
//   center: nothing is ringed; the card sits in the middle (its own button does the step).
const STEPS = [
  { welcome: true, then: "#/recipes" },   // after joining from a share link it can show on that recipe; Show me around goes to Recipes
  { route: /^#\/recipes/, target: ".fab", home: "#/recipes", text: "Tap Add recipe to save your own.", advance: { route: /^#\/add$/ } },
  { route: /^#\/add$/, center: true, home: "#/add", text: "Here’s a recipe to try. Tap Fill it in. Later you can paste any link, scan a cookbook page, or type one in.", advance: "kitchen:filled", fill: true },
  { route: /^#\/add$/, target: ".form-actions .btn-primary", home: "#/add", text: "Look it over, then tap Save recipe.", advance: { route: /^#\/recipe\/[^/]+$/ }, jump: 2, light: true },
  { route: /^#\/recipes/, target: ".cards .card, .cards .tile", home: "#/recipes", text: "Tap a recipe to open it.", advance: { route: /^#\/recipe\/[^/]+$/ }, spare: true },
  { route: /^#\/recipe\/[^/]+$/, target: '[data-act="week"]', home: "recipe", text: "Tap + This week and pick a day. Its ingredients go on your shopping list.", advance: "kitchen:planned" },
  { route: /^#\/recipe\/[^/]+$/, target: "[data-step]", home: "recipe", text: "Tap a step to check it off as you cook.", advance: "kitchen:step", next: true },
  { route: /^#\/recipe\/[^/]+$/, target: "[data-step]", home: "recipe", text: "Hold a line to add a note or change it.", advance: "kitchen:wrote", next: true, then: "#/week" },
  { route: /^#\/week/, target: ".meal-swipe", home: "#/week", text: "Here’s your week. Every meal here builds your shopping list. Swipe a meal left to move or remove it.", advance: "kitchen:swiped", then: "#/list" },
  { route: /^#\/list$/, target: ".srow [data-status]", home: "#/list", text: "Your shopping list, made from your planned meals. Tap a status to say what you already have.", advance: "kitchen:status" },
  { route: /^#\/list/, target: ".switch", home: "#/list", text: "Tap Start shopping. You’ll only see what you need to buy, not what’s already in stock.", advance: { route: /^#\/list\?mode=shop$/ } },
  { route: /^#\/list\?mode=shop$/, target: ".srow .box", home: "#/list?mode=shop", text: "Tap an item as it goes in your cart.", advance: "kitchen:cart" },
  { route: /^#\/list\?mode=shop$/, target: ".done-bar [data-finish]", home: "#/list?mode=shop", text: "Tap Done shopping when you’re finished. What you bought is marked in stock.", advance: "kitchen:finished" },
];
const N = STEPS.filter(x => !x.welcome && !x.spare).length;
const SPARE = STEPS.findIndex(x => x.spare);

let i = -1, el = null, ring = null, onEvt = null, checked = false, cleanups = [], lastRect = null;
// After you do a step, the tour waits a moment so you can see what it did before the next card shows.
const PAUSE_EVENT = 1400, PAUSE_PAGE = 700;
let pauseUntil = 0, pauseTimer = 0, navPending = false, lastRecipe = "";
const get = () => { try { return Number(localStorage.getItem(KEY) ?? -1); } catch { return -1; } };
const set = v => { try { v < 0 ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, String(v)); } catch {} };
const stepNo = k => STEPS.slice(1, k + 1).filter(x => !x.spare).length || 1;

// Called by the app after every page renders.
export async function tourCheck() {
  i = get();
  if (i < 0 && !data.isDemo && !checked) {
    checked = true;   // once per session: a new account (no onboarded_at yet) starts the tour
    const p = await data.getProfile().catch(() => null);
    if (p && !p.onboarded_at) { i = 0; set(0); }
  }
  if (i >= 0) show(); else hide();
}

export function startTour() { set(0); location.hash = "#/recipes"; setTimeout(tourCheck, 50); }

function card(inner, center) {
  el = document.createElement("div"); el.style.visibility = "hidden";
  el.className = "tour-card" + (center ? " center" : ""); el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "How it works");
  el.innerHTML = inner;
  if (center) { el.style.visibility = ""; el.classList.add("in"); }
  document.body.appendChild(el);
  el.querySelector("[data-skip]")?.addEventListener("click", () => finish(false));
  el.querySelector("[data-next]")?.addEventListener("click", next);
}

function show() {
  hide(true);
  const wait = pauseUntil - performance.now();
  if (wait > 0) { clearTimeout(pauseTimer); pauseTimer = setTimeout(() => { i = get(); show(); }, wait); return; }
  if (i >= STEPS.length) return finish(true);
  const s = STEPS[i];
  if (s.welcome) {
    if (!/^#\/recipe/.test(location.hash || "#/recipes")) return;
    dimAll();
    card(`<p class="t-page tour-hello">Welcome to the Kitchen</p>
      <p class="t-recipe grey">Save your recipes, plan your meals, and get your shopping list made for you.</p>
      <button class="btn-primary t-label" type="button" data-next>Show me around</button>
      <button class="btn-text grey t-label tour-skip" type="button" data-skip>Skip</button>`, true);
    return;
  }
  if (!s.route.test(location.hash || "#/recipes")) {
    // you opened something else mid-step: the tour steps aside and picks up when you're back.
    // On a look-around step (Meal Plan), opening a meal counts as trying it: the next step waits on its own page.
    if (navPending) return;   // the tour is opening the next page itself
    if (s.then && /^#\/week/.test(String(s.home))) { set(++i); }
    hide();
    return;
  }
  if (s.center) dimAll();
  card(`<div class="tour-top"><span class="t-label grey">${stepNo(i)} of ${N}</span><button class="btn-text grey t-label" type="button" data-skip>Skip</button></div>
    <p class="t-recipe">${esc(s.text)}</p>
    ${s.fill ? `<button class="btn-primary t-label" type="button" data-fill>Fill it in</button>` : s.advance === "next" || s.next ? `<button class="btn-primary t-label" type="button" data-next>Next</button>` : ""}`, !!s.center);
  if (s.center) el.style.textAlign = "left";
  if (s.fill) {
    el.querySelector("[data-fill]").onclick = () => { el.hidden = true; window.dispatchEvent(new CustomEvent("kitchen:tour-fill", { detail: TOUR_LINK })); };   // the whisk shows while it reads
    // the link couldn't be read (no connection, the site changed…): use a recipe you already have instead
    const failed = () => { hide(true); set(SPARE); toast("Couldn’t read that link right now. Let’s use one of your recipes."); setTimeout(() => { location.hash = "#/recipes"; }, 1200); };
    window.addEventListener("kitchen:fill-failed", failed, { once: true });
    cleanups.push(() => window.removeEventListener("kitchen:fill-failed", failed));
  }
  if (!s.center) follow(s.target);
  if (typeof s.advance === "string" && s.advance !== "next") { onEvt = () => { hide(true); pauseUntil = performance.now() + PAUSE_EVENT; next(); }; window.addEventListener(s.advance, onEvt, { once: true }); }
}

// One dim layer stays up for the whole tour; between steps its hole glides from one thing to the next.
function getRing() {
  if (!ring) { ring = document.createElement("div"); ring.className = "tour-ring all fade"; document.body.appendChild(ring); }
  return ring;
}
// the hole shrinks to a point (in the middle of the last thing, or the screen) so the screen is evenly dim
function closeHole() {
  const r = getRing(); if (r.classList.contains("all")) return;
  const c = lastRect || { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  r.classList.add("glide");
  Object.assign(r.style, { left: `${c.left + c.width / 2}px`, top: `${c.top + c.height / 2}px`, width: "0px", height: "0px", borderColor: "transparent", borderWidth: "0px" });
}
// a dim layer with no hole (welcome, done, and "keep going")
function dimAll() { const r = getRing(); if (r.classList.contains("all")) return; closeHole(); setTimeout(() => { if (ring === r && r.style.width === "0px") { r.className = "tour-ring all"; r.removeAttribute("style"); } }, 320); }

// The ring finds its target again every frame (pages redraw themselves after a tap); the card sits right under it,
// or above it when there's no room below.
function follow(sel) {
  const ring = getRing();
  if (ring.classList.contains("all")) {   // open the hole from the middle of the screen
    ring.className = "tour-ring";
    Object.assign(ring.style, { left: `${innerWidth / 2}px`, top: `${innerHeight / 2}px`, width: "0px", height: "0px", borderColor: "transparent", borderWidth: "0px" });
  }
  const started = performance.now(); let lost = 0, glideUntil = 0, placed = false;
  const mine = el;   // each step runs its own loop; it stops once the step's card changes
  const loop = () => {
    if (!el || el !== mine) return;
    const ts = (Array.isArray(sel) ? sel : [sel]).map(q => document.querySelector(q)).filter(x => x && x.isConnected);
    const t = ts[0];
    // step aside while a picker, menu or note card is open (picking a day, a status…)
    const busy = document.querySelector(".sheet-wrap, .status-menu, .write-card, .busy");   // also while the whisk reads a recipe
    // bring it into view (again for a moment, in case the page jumps back to the top as it draws)
    if (t && t.isConnected && !busy && performance.now() - started < 1200) { const q = t.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight - 80) t.scrollIntoView({ block: "center" }); }
    // while a picker or note card is open the dim fades away too, so it never covers what you're typing
    ring.classList.toggle("away", !!busy && !document.querySelector(".busy"));
    ring.classList.toggle("light", !!STEPS[i]?.light); el.classList.toggle("slim", !!STEPS[i]?.light);
    let r = null;
    if (t && !busy) { const rs = ts.map(x => x.getBoundingClientRect()).filter(q => q.width); if (rs.length) { const L = Math.min(...rs.map(q => q.left)), T = Math.min(...rs.map(q => q.top)), R = Math.max(...rs.map(q => q.right)), B = Math.max(...rs.map(q => q.bottom)); r = { left: L, top: T, right: R, bottom: B, width: R - L, height: B - T }; } }
    if (r) lost = 0; else if (!busy) lost ||= performance.now();
    // nothing to point at (an empty list, say): the card sits in the middle with Next, so nobody gets stuck
    if (!r && !busy && lost && performance.now() - lost > 1500) {
      ring.className = "tour-ring all"; ring.removeAttribute("style"); el.hidden = false; el.classList.add("center"); el.removeAttribute("style");
      if (!el.querySelector("[data-next]")) { const nb = document.createElement("button"); nb.className = "btn-primary t-label"; nb.type = "button"; nb.textContent = "Next"; nb.onclick = next; el.appendChild(nb); }
      return;
    }
    if (r && r.width) {
      // the first time a step finds its target, the hole glides there; after that it follows the page exactly
      if (!placed) { placed = true; glideUntil = performance.now() + 380; ring.classList.add("glide"); }
      else if (performance.now() > glideUntil) ring.classList.remove("glide");
      lastRect = r;
      Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px`, borderColor: "", borderWidth: "" });
      el.hidden = false;
      const w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 24;
      const below = r.bottom + 6 + gap, above = r.top - 6 - gap - h;
      const top = Math.min(below + h <= vh - 8 ? below : Math.max(8, above), vh - h - 8);
      const left = Math.min(Math.max(16, r.left + r.width / 2 - w / 2), vw - w - 16);
      Object.assign(el.style, { left: `${left}px`, top: `${top}px` });
      el.classList.toggle("up", top < r.top);
      // the card fades in once the hole has nearly arrived
      if (el.style.visibility === "hidden" && performance.now() > glideUntil - 120) { el.style.visibility = ""; el.classList.add("in"); }
    } else { el.hidden = true; if (placed) { placed = false; closeHole(); } }
    requestAnimationFrame(loop);
  };
  loop();
}

// keep = true: only the card goes (it fades out) and the dim stays for the next step
function hide(keep = false) {
  if (el) { const old = el; el = null; old.classList.remove("in"); old.classList.add("out"); setTimeout(() => old.remove(), 160); }
  if (keep) closeHole();
  else if (ring) { const r = ring; ring = null; lastRect = null; r.classList.add("fade", "gone"); setTimeout(() => r.remove(), 260); }
  cleanups.forEach(f => f()); cleanups = [];
  if (onEvt) { for (const s of STEPS) if (typeof s.advance === "string") window.removeEventListener(s.advance, onEvt); onEvt = null; }
}

function next() {
  const then = STEPS[i]?.then;
  set(++i);
  if (then && location.hash !== then) {
    // after an action, stay on this page for the pause, then open the next step's page
    const wait = pauseUntil - performance.now();
    navPending = true;
    if (wait > 0) { pauseTimer = setTimeout(() => { location.hash = then; }, wait); pauseUntil = 0; }
    else location.hash = then;   // the app shows the next step once that page draws
  } else show();
}

async function finish(done) {
  hide(); set(-1); clearTimeout(pauseTimer); pauseUntil = 0;
  try { await data.updateProfile({ onboarded_at: new Date().toISOString() }); } catch (e) { console.error(e); }
  if (!done) return;
  // still writing on a line: say "all set" once that card closes
  if (document.querySelector(".write-card")) { window.addEventListener("kitchen:wrote", () => allSet(), { once: true }); return; }
  // after Done shopping: let the veggie toss play first
  const wait = () => document.querySelector(".celebrate") ? setTimeout(wait, 200) : allSet();
  wait();
}

function allSet() {
  dimAll();
  card(`<p class="t-recipe">You’re all set. Find this again under your initial, top right.</p>
    <button class="btn-primary t-label" type="button" data-next>Start cooking</button>
    <button class="btn-text grey t-label" type="button" data-feedback>Send feedback</button>`, true);
  el.querySelector("[data-next]").onclick = () => { hide(); location.hash = "#/recipes"; };
  el.querySelector("[data-feedback]").onclick = () => { hide(); openFeedback(); };
}

// Routes that wait for a page move on when that page opens.
window.addEventListener("hashchange", () => {
  navPending = false;
  if (/^#\/recipe\/[^/]+$/.test(location.hash)) lastRecipe = location.hash;
  const s = STEPS[get()]; if (!s) return;
  if (s.advance && s.advance.route && s.advance.route.test(location.hash)) { set(get() + (s.jump || 1)); pauseUntil = performance.now() + PAUSE_PAGE; }
});
