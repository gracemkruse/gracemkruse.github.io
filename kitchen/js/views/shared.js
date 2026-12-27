// A share link: #/s/<token> (B-242, Figma 03 · F25). Share always sends the PDF too.
// Signed in:  a recipe opens right away, read-only, with "From Mom · Add to my recipes" at the bottom.
//             Adding puts a copy in your recipes (cheers). If you already have it: "In your recipes · Open yours".
//             A list asks once: "Add Mom's list" → it's a tab on your Shopping List for the rest of its 24 hours.
// No account: join first (shows what's waiting), then straight to what was shared, then the tutorial.
import * as data from "../data.js";
import { icon, whiskIcon } from "../icons.js";
import { esc, $, toast, cheers, untilText, minutes, amount, photoStyle, sourceName, isWebLink, niceTitle, sentence } from "../ui.js";
import { accountButton, wireAccount } from "../account.js";
import { codeView } from "./login.js";

// Opening a link can take a few seconds: the whisk stirs meanwhile (only if it's slow; once shown, it stays 2 seconds).
export async function sharedView(token, app) {
  document.getElementById("tabbar").hidden = true;   // until we know you're signed in
  let shownAt = 0, el = null;
  const t = setTimeout(() => {
    el = document.createElement("div"); el.className = "busy";
    el.innerHTML = `<div class="busy-panel">${whiskIcon()}<span class="t-label">Getting it ready…</span></div>`;
    document.body.appendChild(el); shownAt = Date.now();
  }, 300);
  try { await open(token, app); }
  finally {
    clearTimeout(t);
    if (shownAt) await new Promise(res => setTimeout(res, Math.max(0, 2000 - (Date.now() - shownAt))));
    el?.remove();
    afterWhisk?.(); afterWhisk = null;
  }
}
let afterWhisk = null;   // a cheers waits until the whisk is gone
async function open(token, app) {
  const signedIn = await data.hasSession();
  // signed in: ask for the recipe at the same time as the quick look, so it opens sooner (a list link just says no)
  const full = signedIn ? data.shareCall("recipe", { token }) : null; full?.catch(() => {});
  const peek = (await data.shareCall("peek", { token }).catch(() => null)) || { state: "gone" };
  const bar = document.getElementById("tabbar");
  bar.hidden = !signedIn;   // signed in: the usual tabs, on Recipes (or Shopping List for a list)
  bar.querySelectorAll("a").forEach(a => a.classList.toggle("active", a.dataset.tab === (peek.kind === "list" ? "list" : "recipes")));
  if (!signedIn) return joinFirst(token, peek, app);
  await data.seedIfNew();   // a brand-new account gets its starter recipes first
  if (peek.state !== "ok") return gone(peek, app);
  if (peek.kind === "list") return listInvite(token, peek, app);
  return recipe(token, app, full);
}

// ---------- no account: join first ----------
function joinFirst(token, peek, app) {
  if (peek.state !== "ok") return gone(peek, app, true);
  const what = peek.kind === "list" ? "a shopping list" : niceTitle(peek.title);
  app.innerHTML = `
    <form class="login join" autocomplete="on" novalidate>
      ${peek.kind === "recipe" && peek.photo ? `<div class="join-photo" style="${photoStyle({ image_url: peek.photo })}"></div>` : ""}
      <div>
        <div class="t-label grey">Kitchen</div>
        <h1 class="t-page" style="margin:8px 0 0">${esc(peek.from)} shared ${esc(what)} with you</h1>
      </div>
      <label class="input-line" data-name><input class="t-item" name="name" placeholder="Your name" autocomplete="given-name" required></label>
      <label class="input-line"><input class="t-item" type="email" name="email" placeholder="Email" autocomplete="email" inputmode="email" required></label>
      <p class="error t-label" aria-live="assertive"></p>
      <button class="btn-primary t-label" type="submit">Sign up</button>
      <button class="btn-text grey t-label" type="button" data-mode>Already have an account? Sign in</button>
      <p class="t-instr grey">We’ll email you a 6-digit code. No password to remember.</p>
    </form>`;
  const form = $(".login", app), err = $(".error", app), btn = $('button[type="submit"]', form);
  const after = () => { sessionStorage.setItem("kitchen-just-joined", token); location.hash = `#/s/${token}`; render(); };
  const render = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const back = () => { location.hash = `#/s/${token}`; render(); };
  let signIn = false;
  const mode = $("[data-mode]", app), nameRow = $("[data-name]", app);
  mode.onclick = () => { signIn = !signIn; nameRow.hidden = signIn; btn.textContent = signIn ? "Sign in" : "Sign up"; mode.textContent = signIn ? "New to Kitchen? Sign up" : "Already have an account? Sign in"; err.textContent = ""; (signIn ? form.email : form.name).focus(); };
  form.addEventListener("submit", async e => {
    e.preventDefault(); err.textContent = ""; btn.disabled = true;
    const email = form.email.value.trim();
    if (signIn) {
      try { await data.sendCode(email); codeView(app, email, { label: "Kitchen", after: back }); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
      return;
    }
    try {
      await data.join({ share: token, email, name: form.name.value });
      codeView(app, email, { label: "Join Kitchen", after });
    } catch (ex) {
      // already has an account: just sign in
      if (/already has an account/i.test(ex.message)) {
        try { await data.sendCode(email); codeView(app, email, { label: "Kitchen", after: back }); return; }
        catch (e2) { err.textContent = e2.message; }
      } else err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

function gone(peek, app, out = false) {
  const msg = peek.kind === "list" ? `${esc(peek.from)}’s list has ended.` : peek.from ? "This recipe isn’t available anymore." : "This link doesn’t work anymore.";
  app.innerHTML = `
    <div class="login share-gone">
      <div><div class="t-label grey">Kitchen</div><h1 class="t-page" style="margin:8px 0 0">${msg}</h1></div>
      <p class="t-instr">${peek.from ? `The PDF ${esc(peek.from)} sent still has it.` : ""}</p>
      <a class="btn-primary t-label" href="${out ? "#/login" : "#/recipes"}">${out ? "Sign in" : "Go to my recipes"}</a>
    </div>`;
}

// ---------- a list: add it as a tab ----------
async function listInvite(token, peek, app) {
  app.innerHTML = `
    <div class="login">
      <div><div class="t-label grey">Kitchen</div><h1 class="t-page" style="margin:8px 0 0">${esc(peek.from)} shared a shopping list</h1></div>
      <p class="t-instr">Live until ${esc(untilText(peek.expires_at))}. Tick things off and they go in ${esc(peek.from)}’s cart.</p>
      <button class="btn-primary t-label" type="button" data-add>Add ${esc(peek.from)}’s list</button>
      <a class="btn-text grey t-label" href="#/recipes">No thanks</a>
    </div>`;
  const add = async () => {
    try { const r = await data.shareCall("join", { token }); location.hash = r?.own ? "#/list" : "#/list?tab=shared"; }
    catch (e) { console.error(e); toast(e.code === "ended" ? "This list has ended." : "Couldn’t add the list. Try again."); }
  };
  $("[data-add]", app).onclick = add;
  if (sessionStorage.getItem("kitchen-just-joined") === token) { sessionStorage.removeItem("kitchen-just-joined"); add(); }
}

// ---------- a recipe: look, then add ----------
async function recipe(token, app, full) {
  let res;
  try { res = await (full || data.shareCall("recipe", { token })); }
  catch (e) { return gone({ kind: "recipe", from: "" }, app); }
  const { recipe: r, from } = res; let mine = res.mine;
  // just joined from this link: it goes straight into your recipes, then the tour
  if (!mine && sessionStorage.getItem("kitchen-just-joined") === token) {
    sessionStorage.removeItem("kitchen-just-joined");
    try { const a = await data.shareCall("add", { token }); location.hash = `#/recipe/${encodeURIComponent(a.id)}`; afterWhisk = () => cheers(`${niceTitle(r.title)} is in your recipes`); return; }
    catch (e) { console.error(e); }
  }
  const link = isWebLink(r.source_url) ? r.source_url : null;
  const facts = [
    r.servings ? ["serves", "Serves", esc(r.servings)] : null,
    r.total_minutes ? ["time", "Time", esc(minutes(r.total_minutes).replace("′", " min"))] : null,
    link ? ["source", "Source", `<a href="${esc(link)}" target="_blank" rel="noopener">${esc(sourceName(link) || "Link")}</a>`] : null,
    r.tags.length ? ["", "Tags", `<span class="pills">${r.tags.map(t => `<span class="pill t-ing">${esc(t)}</span>`).join("")}</span>`, "tags"] : null,
  ].filter(Boolean);
  const line = g => { const name = sentence(g.label || g.name) + (g.alts?.length ? ` or ${g.alts.join(" or ")}` : "") + (g.prep ? `, ${g.prep}` : "");
    return `<div class="ing-row"><span class="qty t-ing">${esc(amount(g.amount, g.unit))}</span><span class="name t-ing">${esc(name)}</span>${g.note ? `<p class="line-note t-note">${esc(g.note)}</p>` : ""}</div>`; };
  const bar = () => mine
    ? `<span class="t-label green">${icon("check", true)} In your recipes</span><a class="btn-text t-label" href="#/recipe/${encodeURIComponent(mine)}">${res.mine ? "Open yours" : "Open"}</a>`
    : `<span class="t-label grey">From ${esc(from)}</span><button class="btn-primary t-label" type="button" data-add>Add to my recipes</button>`;
  app.innerHTML = `
    <article class="detail shared">
      <div class="topline"><a class="btn-text grey t-label" href="#/recipes">${icon("back", true)} Recipes</a>${accountButton()}</div>
      <h1 class="t-page page-title recipe-name">${esc(niceTitle(r.title))}</h1>
      <div class="detail-body">
        <div class="detail-hero">
          <div class="photo" style="${photoStyle(r)}" role="img" aria-label="${esc(r.title)}"></div>
          <div class="facts">${facts.map(([ic, k, v, key = ic]) => `<div class="fact${key === "tags" ? " wide" : ""}"><div class="k t-label">${ic ? icon(ic, true) : ""} ${k}</div><div class="t-item">${v}</div></div>`).join("")}</div>
        </div>
        <aside class="detail-ings" aria-label="Ingredients">
          <div class="section-head"><span class="t-label">Ingredients</span>${r.servings ? `<span class="t-label grey">For ${esc(r.servings)}</span>` : ""}</div>
          ${r.ingredients.map((g, i) => `${g.section && g.section !== r.ingredients[i - 1]?.section ? `<div class="t-label grey ing-section">${esc(g.section)}</div>` : ""}${line(g)}`).join("")}
        </aside>
        <section class="detail-method">
          ${r.steps.length ? `<div class="section-head"><span class="t-label">Method</span></div><ol class="steps">${r.steps.map((s, i) => `<li><div class="step"><span class="n t-label">${String(i + 1).padStart(2, "0")}</span><span class="t-instr">${esc(s)}</span></div></li>`).join("")}</ol>` : ""}
          ${r.notes ? `<p class="notes t-instr grey">${esc(r.notes)}</p>` : ""}
        </section>
      </div>
      <div class="share-bar">${bar()}</div>
    </article>`;
  wireAccount(app);
  const wire = () => { const b = $("[data-add]", app); if (!b) return;
    b.onclick = async () => {
      b.disabled = true;
      try { const a = await data.shareCall("add", { token }); mine = a.id; $(".share-bar", app).innerHTML = bar(); cheers("Added to your recipes"); }
      catch (e) { console.error(e); toast("Couldn’t add it. Try again."); b.disabled = false; }
    }; };
  wire();
}
