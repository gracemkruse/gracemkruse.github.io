// Your initial, top right of Recipes, This Week and the Shopping List. Tap → a small menu:
// Settings · How it works · Send feedback · Sign out.
import * as data from "./data.js";
import { openFeedback } from "./feedback.js";
import { esc } from "./ui.js";
import { icon } from "./icons.js";
import { startTour } from "./tour.js";

let me = null;   // { email, name } for this session
async function who() { return (me ||= await data.me()); }

// Feedback sits right beside your initial, so it's on every page and moves with it.
export function accountButton() {
  return `<span class="account-pair"><button class="fb-btn t-label" type="button" data-feedback-btn aria-label="Send feedback">${icon("feedback", true)}<span class="fb-word">Feedback</span></button><button class="account-btn t-label" type="button" data-account aria-label="Account menu" aria-haspopup="menu"><span data-initial></span></button></span>`;
}

export async function wireAccount(root) {
  const fb = root.querySelector("[data-feedback-btn]"); if (fb) fb.onclick = openFeedback;
  const btn = root.querySelector("[data-account]"); if (!btn) return;
  const m = await who();
  btn.querySelector("[data-initial]").textContent = (m.name || m.email || "·").trim().charAt(0).toUpperCase();
  btn.onclick = () => openMenu(btn, m);
}

function openMenu(btn, m) {
  const wrap = document.createElement("div");
  wrap.className = "account-wrap";
  const r = btn.getBoundingClientRect();
  wrap.innerHTML = `<div class="account-scrim" data-close></div>
    <div class="account-menu" role="menu" style="top:${Math.round(r.bottom + 8)}px;right:${Math.round(window.innerWidth - r.right)}px">
      <div class="account-who">${m.name ? `<div class="t-item">${esc(m.name)}</div>` : ""}<div class="t-label grey">${esc(m.email || "")}</div></div>
      <a class="t-item" role="menuitem" href="#/settings">Settings</a>
      <button class="t-item" role="menuitem" type="button" data-tour>How it works</button>
      <button class="t-item" role="menuitem" type="button" data-feedback>Send feedback</button>
      <button class="t-item grey" role="menuitem" type="button" data-signout>Sign out</button>
    </div>`;
  document.body.appendChild(wrap);
  btn.setAttribute("aria-expanded", "true");
  const close = () => { wrap.remove(); btn.setAttribute("aria-expanded", "false"); document.removeEventListener("keydown", onKey); window.removeEventListener("hashchange", close); };
  const onKey = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  window.addEventListener("hashchange", close);
  wrap.querySelector("[data-close]").onclick = close;
  wrap.querySelectorAll("a[role=menuitem]").forEach(a => a.addEventListener("click", close));
  wrap.querySelector("[data-tour]").onclick = () => { close(); startTour(); };
  wrap.querySelector("[data-feedback]").onclick = () => { close(); openFeedback(); };
  wrap.querySelector("[data-signout]").onclick = async () => { close(); await data.signOut(); me = null; location.hash = "#/login"; };
}

// The initial is always on screen: when the page's own one has scrolled away (or the page has none,
// like Add & edit), a copy stays in the top right corner.
let float = null, raf = 0;
export function floatAccount(show) {
  if (!float) {
    float = document.createElement("div"); float.className = "account-float"; float.hidden = true;
    float.innerHTML = accountButton(); document.body.appendChild(float); wireAccount(float);
    const check = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    document.addEventListener("scroll", check, true); window.addEventListener("resize", check);
    new MutationObserver(check).observe(document.getElementById("app"), { childList: true, subtree: true });
    float._check = check;
  }
  float._on = show; float._check();
}
function place() {
  if (!float) return;
  const own = document.querySelector("#app [data-account]");
  const top = window.matchMedia("(min-width: 900px)").matches ? 64 : 0;
  let gone = true;
  if (own) { const r = own.getBoundingClientRect(); gone = !r.width || r.top < top || r.top > innerHeight; }
  float.hidden = !(float._on && gone);
}

// your name, for "Grace shared … with you"
export async function myName() { const m = await who().catch(() => ({})); return (m.name || "").trim().split(/\s+/)[0] || "Someone"; }
