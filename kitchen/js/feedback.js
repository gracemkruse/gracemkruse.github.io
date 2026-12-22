// Send feedback (beta testers): your initial → Send feedback. One box, three optional kinds, Send.
// The page you're on and your device are added for you. It goes to the feedback table and on to
// the "Feedback" tab of Grace's backlog sheet (send-feedback function).
import * as data from "./data.js";
import { esc, sheet, toast } from "./ui.js";

const KINDS = ["Bug", "Idea", "Confusing"];

// "Recipe · Lentil soup", "Shopping list", …: from the page title on screen
function wherePage() {
  const h = location.hash || "#/recipes";
  const names = [[/^#\/recipe\//, "Recipe"], [/^#\/recipes/, "Recipes"], [/^#\/add/, "Add recipe"], [/^#\/edit/, "Edit recipe"],
    [/^#\/week/, "Meal plan"], [/^#\/list\?mode=shop/, "Shopping list · shopping"], [/^#\/list\?tab=pantry/, "Pantry"], [/^#\/list/, "Shopping list"],
    [/^#\/ingredient/, "Ingredient"], [/^#\/settings/, "Settings"]];
  const name = (names.find(([re]) => re.test(h)) || [, h])[1];
  if (/^(Recipe|Edit recipe|Ingredient)$/.test(name)) {
    const t = document.querySelector(".app h1, .app .title-input");
    const title = (t?.value ?? t?.textContent ?? "").trim();
    if (title) return `${name} · ${title}`;
  }
  return name;
}
function whatDevice() {
  const w = innerWidth, touch = matchMedia("(pointer: coarse)").matches;
  const kind = w < 700 ? "Mobile" : w < 1100 && touch ? "Tablet" : "Desktop";
  return `${kind} · ${w}×${innerHeight}`;
}

export function openFeedback() {
  const page = wherePage(), device = whatDevice();
  let kind = "";
  const { el, close } = sheet(`
    <div class="sheet-head"><span class="t-label">Send feedback</span><button class="t-label grey" type="button" data-close>Cancel</button></div>
    <textarea class="t-item fb-text" rows="4" placeholder="What’s working, what’s not?" aria-label="Your feedback"></textarea>
    <div class="chips">${KINDS.map(k => `<button type="button" class="chip t-ing" data-kind="${k}" aria-pressed="false">${k}</button>`).join("")}</div>
    <p class="t-label grey fb-where">From ${esc(page)}</p>
    <button class="btn-primary t-label" type="button" data-send>Send</button>`, "Send feedback", { center: "wide" });
  const text = el.querySelector(".fb-text"); setTimeout(() => text.focus(), 50);
  el.querySelectorAll("[data-kind]").forEach(b => b.onclick = () => {
    kind = kind === b.dataset.kind ? "" : b.dataset.kind;
    el.querySelectorAll("[data-kind]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.kind === kind)));
  });
  const btn = el.querySelector("[data-send]");
  btn.onclick = async () => {
    const message = text.value.trim();
    if (!message) { text.focus(); toast("Write a little first."); return; }
    btn.disabled = true; btn.textContent = "Sending…";
    try { await data.sendFeedback({ message, type: kind, page, device }); close(); toast("Thanks! Grace will see this."); }
    catch (err) { console.error(err); btn.disabled = false; btn.textContent = "Send"; toast(err.message || "Couldn’t send it. Try again."); }
  };
}

// The Feedback tab: always on the right edge, halfway down, on every signed-in page.
let tab = null;
export function floatFeedback(show) {
  if (!tab) {
    tab = document.createElement("button"); tab.type = "button"; tab.className = "fb-tab t-label"; tab.textContent = "Feedback";
    tab.setAttribute("aria-label", "Send feedback"); tab.onclick = openFeedback; document.body.appendChild(tab);
  }
  tab.hidden = !show;
}
