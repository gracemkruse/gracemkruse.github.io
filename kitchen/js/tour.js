// How it works: a welcome card, then 10 steps on the real screens, then "You're all set" (Figma 03 · F22).
// The screen dims except the thing to tap, which gets a green ring; a white card beside it says what to do.
// A step moves on when you actually do the thing (Next only where there's nothing to tap).
// Starts by itself for a new account; your initial → How it works replays it.
import * as data from "./data.js";
import { esc } from "./ui.js";

const KEY = "kitchen-tour";   // current step index while a tour is running (this device); 0 = the welcome card
const N = 10;
// Each step: where it happens, what to ring, the words, and what moves it on.
//   target: a selector, or a list of selectors ringed together.
//   advance: an app event name ("kitchen:planned" …), { route } to wait for a page, or "next" for a button.
//   next: true also shows Next on a step that waits for an event.
//   then: where to go once it's done, so the next step's screen opens by itself.
const STEPS = [
  { welcome: true },
  { route: /^#\/recipes/, target: ".fab", home: "#/recipes", text: "Tap Add recipe to save your own.", advance: { route: /^#\/add$/ } },
  { route: /^#\/add$/, target: [".scan-btn", 'input[name="source_url"]'], home: "#/add", text: "Scan a cookbook page, paste a link, or type it in below. Try it later. Tap Next.", advance: "next", then: "#/recipes" },
  { route: /^#\/recipes/, target: ".cards .card, .cards .tile", home: "#/recipes", text: "Tap a recipe to open it.", advance: { route: /^#\/recipe\/[^/]+$/ } },
  { route: /^#\/recipe\/[^/]+$/, target: '[data-act="week"]', home: "recipe", text: "Tap + This week, then pick a day.", advance: "kitchen:planned" },
  { route: /^#\/recipe\/[^/]+$/, target: "[data-step]", home: "recipe", text: "Tap a step to check it off. Hold a line to add a note or change it.", advance: "kitchen:wrote", next: true, then: "#/week" },
  { route: /^#\/week/, target: ".meal-swipe", home: "#/week", text: "Here’s your week. Tap a meal to open it. Swipe left to move or remove it.", advance: "next", then: "#/list" },
  { route: /^#\/list$/, target: ".srow [data-status]", home: "#/list", text: "Everything your meals need is here. Tap a status to say what you have.", advance: "kitchen:status" },
  { route: /^#\/list/, target: ".switch", home: "#/list", text: "Tap Start shopping to see what to buy.", advance: { route: /^#\/list\?mode=shop$/ } },
  { route: /^#\/list\?mode=shop$/, target: ".srow .box", home: "#/list?mode=shop", text: "Tap an item as it goes in your cart.", advance: "kitchen:cart" },
  { route: /^#\/list\?mode=shop$/, target: ".done-bar [data-finish]", home: "#/list?mode=shop", text: "Tap Done shopping when you’re finished. What you bought is marked in stock.", advance: "kitchen:finished" },
];

let i = -1, el = null, ring = null, onEvt = null, checked = false;
// After you do a step, the tour waits a moment so you can see what it did before the next card shows.
const PAUSE_EVENT = 1400, PAUSE_PAGE = 700;
let pauseUntil = 0, pauseTimer = 0, navPending = false, lastRecipe = "";
const get = () => { try { return Number(localStorage.getItem(KEY) ?? -1); } catch { return -1; } };
const set = v => { try { v < 0 ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, String(v)); } catch {} };
const stepNo = k => STEPS.slice(1, k + 1).length;   // 1…8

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
  el = document.createElement("div");
  el.className = "tour-card" + (center ? " center" : ""); el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "How it works");
  el.innerHTML = inner + (center ? "" : `<i class="tour-pointer" aria-hidden="true"></i>`);
  document.body.appendChild(el);
  el.querySelector("[data-skip]")?.addEventListener("click", () => finish(false));
  el.querySelector("[data-next]")?.addEventListener("click", next);
}

function show() {
  hide();
  const wait = pauseUntil - performance.now();
  if (wait > 0) { clearTimeout(pauseTimer); pauseTimer = setTimeout(() => { i = get(); show(); }, wait); return; }
  if (i >= STEPS.length) return finish(true);
  const s = STEPS[i];
  if (s.welcome) {
    if (!/^#\/recipes/.test(location.hash || "#/recipes")) return;
    dimAll();
    card(`<p class="t-page tour-hello">Welcome to the Kitchen</p>
      <p class="t-recipe grey">Save your recipes, plan your meals, and grocery shop.</p>
      <button class="btn-primary t-label" type="button" data-next>Show me around</button>
      <button class="btn-text grey t-label tour-skip" type="button" data-skip>Skip</button>`, true);
    return;
  }
  if (!s.route.test(location.hash || "#/recipes")) {
    // you opened something else mid-step (a meal on Meal Plan, say): a card offers the way back
    if (navPending) return;   // the tour is opening the next page itself
    dimAll();
    card(`<div class="tour-top"><span class="t-label grey">${stepNo(i)} of ${N}</span><button class="btn-text grey t-label" type="button" data-skip>Skip</button></div>
      <p class="t-recipe">Tap Next to keep going with the tour.</p>
      <button class="btn-primary t-label" type="button" data-back>Next</button>`, true);
    el.querySelector("[data-back]").onclick = () => {
      if (s.advance === "next" && s.then) return next();   // nothing left to do on this step: carry on
      const home = s.home === "recipe" ? lastRecipe : s.home; hide(); location.hash = home || "#/recipes";
    };
    return;
  }
  card(`<div class="tour-top"><span class="t-label grey">${stepNo(i)} of ${N}</span><button class="btn-text grey t-label" type="button" data-skip>Skip</button></div>
    <p class="t-recipe">${esc(s.text)}</p>
    ${s.advance === "next" || s.next ? `<button class="btn-primary t-label" type="button" data-next>Next</button>` : ""}`);
  follow(s.target);
  if (typeof s.advance === "string" && s.advance !== "next") { onEvt = () => { hide(); pauseUntil = performance.now() + PAUSE_EVENT; next(); }; window.addEventListener(s.advance, onEvt, { once: true }); }
}

// a dim layer with no hole (welcome and done)
function dimAll() { ring = document.createElement("div"); ring.className = "tour-ring all"; document.body.appendChild(ring); }

// The ring finds its target again every frame (pages redraw themselves after a tap); the card sits right under it,
// or above it when there's no room below.
function follow(sel) {
  ring = document.createElement("div"); ring.className = "tour-ring"; ring.hidden = true; document.body.appendChild(ring);
  const started = performance.now(); let lost = 0;
  const mine = ring;   // each step runs its own loop; it stops once the step changes
  const loop = () => {
    if (!ring || !el || ring !== mine) return;
    const ts = (Array.isArray(sel) ? sel : [sel]).map(q => document.querySelector(q)).filter(x => x && x.isConnected);
    const t = ts[0];
    // step aside while a picker, menu or note card is open (picking a day, a status…)
    const busy = document.querySelector(".sheet-wrap, .status-menu, .write-card");
    // bring it into view (again for a moment, in case the page jumps back to the top as it draws)
    if (t && t.isConnected && !busy && performance.now() - started < 1200) { const q = t.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight - 80) t.scrollIntoView({ block: "center" }); }
    let r = null;
    if (t && !busy) { const rs = ts.map(x => x.getBoundingClientRect()).filter(q => q.width); if (rs.length) { const L = Math.min(...rs.map(q => q.left)), T = Math.min(...rs.map(q => q.top)), R = Math.max(...rs.map(q => q.right)), B = Math.max(...rs.map(q => q.bottom)); r = { left: L, top: T, right: R, bottom: B, width: R - L, height: B - T }; } }
    if (r) lost = 0; else if (!busy) lost ||= performance.now();
    // nothing to point at (an empty list, say): the card sits in the middle with Next, so nobody gets stuck
    if (!r && !busy && lost && performance.now() - lost > 1500) {
      ring.hidden = false; ring.className = "tour-ring all"; ring.removeAttribute("style"); el.hidden = false; el.classList.add("center"); el.removeAttribute("style");
      el.querySelector(".tour-pointer")?.remove();
      if (!el.querySelector("[data-next]")) { const nb = document.createElement("button"); nb.className = "btn-primary t-label"; nb.type = "button"; nb.textContent = "Next"; nb.onclick = next; el.appendChild(nb); }
      return;
    }
    if (r && r.width) {
      ring.hidden = false; el.hidden = false;
      Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
      const w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 24;
      const below = r.bottom + 6 + gap, above = r.top - 6 - gap - h;
      const top = Math.min(below + h <= vh - 8 ? below : Math.max(8, above), vh - h - 8);
      const left = Math.min(Math.max(16, r.left + r.width / 2 - w / 2), vw - w - 16);
      Object.assign(el.style, { left: `${left}px`, top: `${top}px` });
      el.classList.toggle("up", top < r.top);
      const p = el.querySelector(".tour-pointer"); if (p) p.style.left = `${Math.min(Math.max(24, r.left + r.width / 2 - left), w - 24) - 7}px`;
    } else { ring.hidden = true; el.hidden = true; }
    requestAnimationFrame(loop);
  };
  loop();
}

function hide() {
  el?.remove(); el = null; ring?.remove(); ring = null;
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
    <button class="btn-primary t-label" type="button" data-next>Start cooking</button>`, true);
  el.querySelector("[data-next]").onclick = () => { hide(); location.hash = "#/recipes"; };
}

// Routes that wait for a page move on when that page opens.
window.addEventListener("hashchange", () => {
  navPending = false;
  if (/^#\/recipe\/[^/]+$/.test(location.hash)) lastRecipe = location.hash;
  const s = STEPS[get()]; if (!s) return;
  if (s.advance && s.advance.route && s.advance.route.test(location.hash)) { set(get() + 1); pauseUntil = performance.now() + PAUSE_PAGE; }
});
