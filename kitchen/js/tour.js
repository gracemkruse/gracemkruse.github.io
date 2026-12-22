// How it works: a welcome card, then 8 steps on the real screens, then "You're all set" (Figma 03 · F22).
// The screen dims except the thing to tap, which gets a green ring; a white card beside it says what to do.
// A step moves on when you actually do the thing (Next only where there's nothing to tap).
// Starts by itself for a new account; your initial → How it works replays it.
import * as data from "./data.js";
import { esc } from "./ui.js";

const KEY = "kitchen-tour";   // current step index while a tour is running (this device); 0 = the welcome card
const N = 8;
// Each step: where it happens, what to ring, the words, and what moves it on.
//   advance: an app event name ("kitchen:planned" …), { route } to wait for a page, or "next" for a button.
//   then: where to go once it's done, so the next step's screen opens by itself.
const STEPS = [
  { welcome: true },
  { route: /^#\/recipes/, target: ".fab", text: "Tap + to add your own recipe. Paste a link, scan a page, or type it in.", advance: "next" },
  { route: /^#\/recipes/, target: ".cards .card, .cards .tile", text: "Tap a recipe to open it.", advance: { route: /^#\/recipe\/[^/]+$/ } },
  { route: /^#\/recipe\/[^/]+$/, target: '[data-act="week"]', text: "Tap + This week to add it to your meal plan, then pick a day.", advance: "kitchen:planned", then: "#/list" },
  { route: /^#\/list$/, target: ".srow [data-status]", text: "Tap a status to say what’s in your pantry and what’s out.", advance: "kitchen:status" },
  { route: /^#\/list/, target: ".switch", text: "Tap Start shopping to see what you need to buy.", advance: { route: /^#\/list\?mode=shop$/ } },
  { route: /^#\/list\?mode=shop$/, target: ".done-bar [data-finish]", text: "Tap Done shopping when you’re finished.", advance: "next", then: "#/recipes" },
  { route: /^#\/recipes/, target: ".cards .card, .cards .tile", text: "Tap a recipe to cook.", advance: { route: /^#\/recipe\/[^/]+$/ } },
  { route: /^#\/recipe\/[^/]+$/, target: "[data-step]", text: "Tap and hold a line to add a comment or edit the recipe.", advance: "kitchen:write" },
];

let i = -1, el = null, ring = null, onEvt = null, checked = false;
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
  if (!s.route.test(location.hash || "#/recipes")) return;   // wait for the right page
  card(`<div class="tour-top"><span class="t-label grey">${stepNo(i)} of ${N}</span><button class="btn-text grey t-label" type="button" data-skip>Skip</button></div>
    <p class="t-recipe">${esc(s.text)}</p>
    ${s.advance === "next" ? `<button class="btn-primary t-label" type="button" data-next>Next</button>` : ""}`);
  follow(s.target);
  if (typeof s.advance === "string" && s.advance !== "next") { onEvt = () => next(); window.addEventListener(s.advance, onEvt, { once: true }); }
}

// a dim layer with no hole (welcome and done)
function dimAll() { ring = document.createElement("div"); ring.className = "tour-ring all"; document.body.appendChild(ring); }

// The ring finds its target again every frame (pages redraw themselves after a tap); the card sits right under it,
// or above it when there's no room below.
function follow(sel) {
  ring = document.createElement("div"); ring.className = "tour-ring"; ring.hidden = true; document.body.appendChild(ring);
  const started = performance.now();
  const loop = () => {
    if (!ring || !el) return;
    const t = document.querySelector(sel);
    // step aside while a picker, menu or note card is open (picking a day, a status…)
    const busy = document.querySelector(".sheet-wrap, .status-menu, .write-card");
    // bring it into view (again for a moment, in case the page jumps back to the top as it draws)
    if (t && t.isConnected && !busy && performance.now() - started < 1200) { const q = t.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight - 80) t.scrollIntoView({ block: "center" }); }
    const r = t && t.isConnected && !busy ? t.getBoundingClientRect() : null;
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
  if (then && location.hash !== then) location.hash = then;   // the app shows the next step once that page draws
  else show();
}

async function finish(done) {
  hide(); set(-1);
  try { await data.updateProfile({ onboarded_at: new Date().toISOString() }); } catch (e) { console.error(e); }
  if (!done) return;
  // still writing on a line: say "all set" once that card closes
  if (document.querySelector(".write-card")) { window.addEventListener("kitchen:wrote", () => allSet(), { once: true }); return; }
  allSet();
}

function allSet() {
  dimAll();
  card(`<p class="t-recipe">You’re all set. Find this again under your initial, top right.</p>
    <button class="btn-primary t-label" type="button" data-next>Start cooking</button>`, true);
  el.querySelector("[data-next]").onclick = () => { hide(); location.hash = "#/recipes"; };
}

// Routes that wait for a page move on when that page opens.
window.addEventListener("hashchange", () => {
  const s = STEPS[get()]; if (!s) return;
  if (s.advance && s.advance.route && s.advance.route.test(location.hash)) { set(get() + 1); }
});
