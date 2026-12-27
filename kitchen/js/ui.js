// Small UI helpers shared by the views.
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let toastTimer;
// toast("Removed.", { label: "Undo", run: () => … }) shows an action button for a few seconds.
export function toast(msg, action = null) {
  const t = $("#toast"); t.hidden = false;
  t.innerHTML = esc(msg) + (action ? ` <button class="toast-act t-label">${esc(action.label)}</button>` : "");
  if (action) t.querySelector(".toast-act").onclick = () => { t.hidden = true; clearTimeout(toastTimer); action.run(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), action ? 5000 : 2600);
}

// "https://cooking.nytimes.com/recipes/…" → "NYT Cooking"; unknown sites → their name ("ottolenghi.co.uk" → "Ottolenghi").
const SOURCES = {
  "cooking.nytimes.com": "NYT Cooking", "nytimes.com": "New York Times", "bonappetit.com": "Bon Appétit", "seriouseats.com": "Serious Eats",
  "smittenkitchen.com": "Smitten Kitchen", "mollybaz.com": "Molly Baz", "cookieandkate.com": "Cookie and Kate", "dishingouthealth.com": "Dishing Out Health",
  "epicurious.com": "Epicurious", "food52.com": "Food52", "thekitchn.com": "The Kitchn", "halfbakedharvest.com": "Half Baked Harvest",
  "budgetbytes.com": "Budget Bytes", "minimalistbaker.com": "Minimalist Baker", "alisoneroman.com": "Alison Roman", "alison-roman.com": "Alison Roman",
  "foodandwine.com": "Food & Wine", "allrecipes.com": "Allrecipes", "bbcgoodfood.com": "BBC Good Food", "theguardian.com": "The Guardian",
  "washingtonpost.com": "Washington Post", "eatingwell.com": "EatingWell", "simplyrecipes.com": "Simply Recipes", "loveandlemons.com": "Love and Lemons",
  "pinchofyum.com": "Pinch of Yum", "skinnytaste.com": "Skinnytaste", "sallysbakingaddiction.com": "Sally’s Baking Addiction", "kingarthurbaking.com": "King Arthur Baking",
  "foodnetwork.com": "Food Network", "delish.com": "Delish", "tasty.co": "Tasty", "instagram.com": "Instagram", "youtube.com": "YouTube", "tiktok.com": "TikTok",
  "ottolenghi.co.uk": "Ottolenghi", "nigella.com": "Nigella", "jamieoliver.com": "Jamie Oliver", "101cookbooks.com": "101 Cookbooks",
};
// A real web address (not a cookbook note Notion's export disguised as "https://app.notion.comcook this book, 84").
export const isWebLink = u => /^https?:\/\/[^\/\s]+\.[a-z]{2,}(\/|$)/i.test(String(u || "")) && !/^https:\/\/app\.notion\.com[^\/]/i.test(u);
// The cookbook note hiding in such a fake link: "https://app.notion.comsalt_fat_acid_heat_340" → "salt fat acid heat 340"
export const notionNote = u => String(u || "").replace(/^https:\/\/app\.notion\.com/i, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
export function sourceName(url) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, ""); } catch { return ""; }
  if (SOURCES[host]) return SOURCES[host];
  const parent = host.split(".").slice(-2).join(".");
  if (SOURCES[parent]) return SOURCES[parent];
  const word = host.replace(/\.(co\.uk|com\.au|com|org|net|co|uk|io|blog)$/, "").split(".").pop();
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : host;
}

// Recipe names show as typed. Names stored all in lower case (most of the Notion import) show in Title Case,
// keeping short words like "and", "with", "of" small. Saving a recipe in Edit keeps whatever you type.
const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "into", "of", "on", "or", "the", "to", "with", "&"]);
export function niceTitle(t) {
  t = String(t ?? ""); if (t !== t.toLowerCase()) return t;
  const words = t.split(" ");
  return words.map((w, i) => (i && i < words.length - 1 && SMALL.has(w)) ? w : w.replace(/(^|[-(“"])(\p{Ll})/gu, (m, p, c) => p + c.toUpperCase())).join(" ");
}

// Cook time written out: "45 minutes", "2 hours", "1½ hours", "1 hr 15 min".
export function duration(m) {
  if (m < 60) return `${m} minutes`;
  const h = Math.floor(m / 60), r = m % 60;
  if (!r) return `${h} hour${h > 1 ? "s" : ""}`;
  if (r === 30) return `${h}½ hours`;
  return `${h} hr ${r} min`;
}

// Ingredient names show in sentence case: first letter capital, the rest lowercase ("Olive Oil" → "Olive oil").
// Display only; the stored name is untouched.
export const sentence = s => (s = String(s ?? "").trim()) && s[0].toUpperCase() + s.slice(1).toLowerCase();

export function minutes(m) {
  if (!m) return "";
  if (m < 60) return `${m}′`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} hr ${r}′` : `${h} hr`;
}

// "2 tbsp", "½ cup", "1" — keep fractions friendly
export function amount(a, unit) {
  if (a == null && !unit) return "";
  let n = "";
  if (a != null) n = kitchenNumber(a);
  return [n, unit].filter(Boolean).join(" ");
}

// 2.333 → "2⅓", 0.125 → "⅛", 13.6 → "14": the nearest size you'd measure
const FRACS = [[0, ""], [0.125, "⅛"], [0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"], [1, ""]];
function kitchenNumber(a) {
  if (a >= 10) { const r = Math.round(a * 2) / 2; return Math.floor(r) + (r % 1 ? "½" : ""); }
  let whole = Math.floor(a), f = a - whole;
  let [v, mark] = FRACS.reduce((best, x) => Math.abs(x[0] - f) < Math.abs(best[0] - f) ? x : best);
  if (v === 1) { whole += 1; mark = ""; }
  if (!whole && !mark) return a > 0 ? "⅛" : "0";
  return (whole ? String(whole) : "") + mark;
}

// A recipe made ½×, 2×, 7×…: the amount times that, moved up to a handier unit when it gets big (12 tsp → 4 tbsp, 56 oz → 3½ lb).
export function scaleAmount(a, unit, t = 1) {
  if (a == null || t === 1) return { amount: a, unit };
  let n = a * t, u = unit || "";
  const k = u.trim().toLowerCase().replace(/\.$/, "");
  const is = (...w) => w.includes(k);
  // only move up when it comes out to an even kitchen size (14 tbsp stays 14 tbsp, not "about ¾ cup")
  const even = x => Math.abs(x - parseKitchen(kitchenNumber(x))) < 0.02;
  if (is("tsp", "teaspoon", "teaspoons") && n >= 3 && even(n / 3)) { n /= 3; u = "tbsp"; }
  if ((is("tbsp", "tablespoon", "tablespoons") || u === "tbsp") && n >= 8 && even(n / 16)) { n /= 16; u = "cup"; }
  else if (is("oz", "ounce", "ounces") && n >= 16 && even(n / 16)) { n /= 16; u = "lb"; }
  return { amount: n, unit: countWord(u, n) };
}

const FRAC_OF = Object.fromEntries(FRACS.filter(f => f[1]).map(([v, m]) => [m, v]));
const parseKitchen = s => { const m = String(s).match(/^(\d*)(\D?)$/); return m ? (Number(m[1]) || 0) + (FRAC_OF[m[2]] || 0) : Number(s); };
// cup → cups, can → cans, pinch → pinches when there's more than one (and back when there's one or less)
const COUNTS = new Set("cup can clove sprig bunch head pinch slice piece stalk package packet jar bottle bag box stick sheet handful dash drop fillet link strip ear knob rib block tin carton container pound ounce quart pint gallon inch teaspoon tablespoon tube envelope loaf".split(" "));
function countWord(u, n) {
  const k = u.trim(), one = k.replace(/(ch|sh|x)es$/i, "$1").replace(/([^s])s$/i, "$1");
  if (!COUNTS.has(one.toLowerCase())) return u;
  return n > 1 ? (/(ch|sh|x)$/i.test(one) ? one + "es" : one + "s") : one;
}

// "½", "2", "7" for a times
export const timesLabel = t => kitchenNumber(t);

// Warm gradient placeholder until a real photo is added (stable per recipe).
const TONES = [["#7E2F22", "#E0A07A"], ["#6B3A22", "#D49A63"], ["#4F5A2E", "#C2C08A"], ["#5A4632", "#D2B48C"], ["#3E4A3A", "#B5B99A"], ["#7A5530", "#E6C28E"]];
export function photoStyle(r, preview = false) {
  const url = preview && r.image_thumb ? r.image_thumb : r.image_url;   // gallery uses the small preview when there is one
  if (url) return `background-image:url('${esc(url)}')`;
  let h = 0; for (const c of String(r.id || r.title)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = TONES[h % TONES.length];
  return `background-image:linear-gradient(160deg, ${a}, ${b})`;
}

// ---------- Dates (local, Monday-start weeks) ----------
export function iso(d) { const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0"); return `${y}-${m}-${day}`; }
export function fromIso(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
export function weekStart(d = new Date()) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const dow = (x.getDay() + 6) % 7; return addDays(x, -dow); }
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"], DOW = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
export function dayLabel(d) { return `${DOW[(d.getDay() + 6) % 7]} ${d.getDate()}`; }
export function rangeLabel(start) { const end = addDays(start, 6); return start.getMonth() === end.getMonth() ? `${MON[start.getMonth()]} ${start.getDate()} — ${end.getDate()}` : `${MON[start.getMonth()]} ${start.getDate()} — ${MON[end.getMonth()]} ${end.getDate()}`; }
export function monthDay(d) { return `${MON[d.getMonth()]} ${d.getDate()}`; }

// ---------- Bottom sheet ----------
// center: true → a panel in the middle on every screen; "wide" → bottom sheet on phones, middle from iPad up.
export function sheet(innerHtml, label, { center = false } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-wrap" + (center === true ? " center" : center === "wide" ? " center-wide" : "");
  wrap.innerHTML = `<div class="sheet-scrim" data-close></div><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(label)}">${innerHtml}</div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  wrap.querySelectorAll("[data-close]").forEach(el => el.addEventListener("click", close));
  return { el: wrap.querySelector(".sheet"), close };
}

export const pref = {
  get(k, d) { try { return localStorage.getItem("kitchen-pref-" + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("kitchen-pref-" + k, v); } catch {} },
};

// Swipe a row left to remove it, the same gesture as Meal Plan. Works with a finger, a pen or a mouse drag,
// and can start anywhere on the row, the name included (a drag never counts as a tap).
// wrap holds .swipe-under ("Remove") behind row; onRemove runs once the row slides away.
export function swipeToRemove(wrap, row, onRemove) {
  const LIMIT = 88; let x0 = 0, y0 = 0, dx = 0, mode = null, dragged = false;
  const set = (x, animate) => { row.style.transition = animate ? "transform .2s ease" : "none"; row.style.transform = x ? `translateX(${x}px)` : ""; wrap.classList.toggle("swiping-left", x < 0); };
  row.addEventListener("pointerdown", e => { if ((e.pointerType === "mouse" && e.button !== 0) || e.target.closest("input, textarea, [contenteditable]")) return; x0 = e.clientX; y0 = e.clientY; dx = 0; mode = "maybe"; dragged = false; });
  row.addEventListener("pointermove", e => {
    if (!mode) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (mode === "maybe") { if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { mode = null; return; } if (Math.abs(mx) < 10) return; mode = "drag"; dragged = true; try { row.setPointerCapture(e.pointerId); } catch {} }
    e.preventDefault(); dx = Math.max(-220, Math.min(0, mx)); set(dx, false);
  });
  const end = () => { if (mode !== "drag") { mode = null; return; } mode = null;
    if (dx <= -LIMIT) { set(-wrap.offsetWidth, true); setTimeout(onRemove, 180); } else set(0, true); };
  row.addEventListener("pointerup", end); row.addEventListener("pointercancel", end);
  // the tap that ends a drag doesn't open the name or tick the box
  row.addEventListener("click", e => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);
  row.addEventListener("dragstart", e => e.preventDefault());   // links and pictures don't get dragged away by the mouse
  trackpadSwipe(row, { move: x => { dx = Math.max(-220, Math.min(0, x)); set(dx, false); }, end: () => { if (dx <= -LIMIT) { set(-wrap.offsetWidth, true); setTimeout(onRemove, 180); } else set(0, true); dx = 0; } });
}

// Two-finger swipe on a laptop trackpad does what a finger swipe does on a phone.
// Sideways scrolling over the row moves it; when the fingers stop, end() decides.
export function trackpadSwipe(row, { start = () => {}, move, end }) {
  let acc = 0, active = false, timer = 0;
  row.addEventListener("wheel", e => {
    if (!active && (Math.abs(e.deltaX) < 4 || Math.abs(e.deltaX) <= Math.abs(e.deltaY))) return;   // up/down scrolling is left alone
    e.preventDefault();
    if (!active) { active = true; acc = 0; start(); }
    acc -= e.deltaX; move(acc);
    clearTimeout(timer); timer = setTimeout(() => { active = false; end(acc); }, 140);
  }, { passive: false });
}

// Cheers (B-242): two flutes clink, a little sparkle, then the toast. 2 seconds on screen, like every animation.
export function cheers(msg) {
  document.querySelector(".cheers")?.remove();
  const flute = side => `<svg class="flute ${side}" viewBox="0 0 28 66" width="28" height="66" aria-hidden="true">
    <path d="M5 10 L23 10 L22 26 C21 32 17 35 14 35 C11 35 7 32 6 26 Z" fill="#d4dc73" fill-opacity=".6"/>
    <path d="M4 1 L24 1 L22 26 C21 33 17 36 14 36 C11 36 7 33 6 26 Z M14 36 L14 64 M6 64 L22 64" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <circle cx="12" cy="22" r="1.2" fill="none" stroke="currentColor"/><circle cx="17" cy="16" r="1.2" fill="none" stroke="currentColor"/></svg>`;
  const el = document.createElement("div"); el.className = "cheers"; el.setAttribute("aria-hidden", "true");
  el.innerHTML = `${flute("l")}<svg class="spark" viewBox="0 0 40 20" width="40" height="20"><path d="M20 18 L20 2 M10 18 L3 8 M30 18 L37 8" stroke="var(--chartreuse, #8a9a1b)" stroke-width="1.5" fill="none"/></svg>${flute("r")}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2000);
  toast(msg);
}

// "3:40 pm tomorrow": when a shared list ends
export const untilText = at => { const d = new Date(at), tmrw = new Date(); tmrw.setDate(tmrw.getDate() + 1);
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return d.toDateString() === new Date().toDateString() ? t + " today" : d.toDateString() === tmrw.toDateString() ? t + " tomorrow" : t + " " + d.toLocaleDateString([], { weekday: "short" }); };
