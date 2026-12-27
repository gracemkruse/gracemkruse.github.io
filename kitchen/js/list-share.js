import * as data from "./data.js";
import { myName } from "./account.js";
// Share the shopping list (B-240): what's still to buy, as a one-page PDF, through the share sheet.
// A snapshot: if the list changes, share it again. (Live sharing comes later: Figma 03 · F24.)
import { color, base, text, label, wrap, FONT } from "./views/share.js";
import { toast, amount } from "./ui.js";

const W = 816, MIN_H = 1056, M = 48, COLW = 336, GAP = 48, ROW = 24, BOX = 10;
const FILE = "Shopping list.pdf";

// items: [{ name, qty, category }] already in aisle order; dates: "Dec 23 — Jan 4"
export function listPage(items, dates, order) {
  const groups = [];
  for (const c of order) { const g = items.filter(i => i.category === c); if (g.length) groups.push([c, g]); }
  const rest = items.filter(i => !order.includes(i.category)); if (rest.length) groups.push(["Other", rest]);
  const ctx0 = document.createElement("canvas").getContext("2d");
  // a group: label (12) + 8, then rows; 24 between groups. Two columns, filled left first.
  const hOf = ([, g]) => 20 + g.reduce((h, i) => h + ROW * lines(ctx0, i).length, 0) + 24;
  const total = groups.reduce((h, g) => h + hOf(g), 0);
  const top = M + 44 + 16 + 12 + 40;
  let split = groups.length, acc = 0;
  for (let k = 0; k < groups.length; k++) { if (acc >= total / 2) { split = k; break; } acc += hOf(groups[k]); }
  const cols = [groups.slice(0, split), groups.slice(split)];
  const colH = cols.map(c => c.reduce((h, g) => h + hOf(g), 0));
  const height = Math.max(MIN_H, top + Math.max(...colH) + M);

  const s = 2, c = document.createElement("canvas"); c.width = W * s; c.height = height * s;
  const ctx = c.getContext("2d"); ctx.scale(s, s);
  const ink = color("--ink"), green = color("--chartreuse"), grey = color("--grey");
  ctx.fillStyle = color("--white"); ctx.fillRect(0, 0, W, height);
  text(ctx, "Shopping List", M, base(M, 44, 40), FONT.title, ink);
  label(ctx, dates, M, base(M + 44 + 16, 12, 8), green);
  cols.forEach((col, ci) => {
    const x = M + ci * (COLW + GAP); let y = top;
    for (const [name, g] of col) {
      label(ctx, name, x, base(y, 12, 8), green); y += 20;
      for (const i of g) {
        ctx.strokeStyle = ink; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + (ROW - BOX) / 2 + 0.5, BOX, BOX);
        const ls = lines(ctx, i);
        ls.forEach((l, k) => text(ctx, l, x + 24, base(y + k * ROW, ROW, 12), FONT.ing, ink));
        if (i.qty) { ctx.font = FONT.ing; const w = ctx.measureText(i.qty).width; text(ctx, i.qty, x + COLW - w, base(y, ROW, 12), FONT.ing, grey); }
        y += ROW * ls.length;
      }
      y += 24;
    }
  });
  if (!items.length) text(ctx, "Nothing to buy.", M, base(top, ROW, 12), FONT.ing, grey);
  return { jpeg: c.toDataURL("image/jpeg", 0.92), w: W, h: height };
}
const lines = (ctx, i) => { ctx.font = FONT.ing; const qw = i.qty ? ctx.measureText(i.qty).width + 16 : 0; return wrap(ctx, i.name, FONT.ing, COLW - 24 - qw); };

// A PDF with the page as one picture, the size of the page (816 px = 8.5 in).
export function pdfFrom({ jpeg, w, h }) {
  const bin = atob(jpeg.split(",")[1]), img = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) img[i] = bin.charCodeAt(i);
  const pw = w * 0.75, ph = h * 0.75, enc = new TextEncoder();
  const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  const parts = [], offsets = []; let len = 0;
  const add = x => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  add("%PDF-1.4\n");
  const obj = (n, body, stream) => { offsets[n] = len; add(`${n} 0 obj\n${body}\n`); if (stream) { add("stream\n"); add(stream); add("\nendstream\n"); } add("endobj\n"); };
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${w * 2} /Height ${h * 2} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>`, img);
  obj(5, `<< /Length ${draw.length} >>`, draw);
  const xref = len;
  add(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

// The Share button: the PDF is made as soon as the list shows, so a tap can open the share sheet at once
// (phones only allow it straight after a tap). No share sheet for files (most computers): it downloads.
export function wireListShare(button, getItems, dates, order, liveItems) {
  let file = null, link = null;
  const make = async () => { await Promise.all([FONT.title, FONT.label, FONT.ing].map(f => document.fonts.load(f))); file = new File([pdfFrom(listPage(getItems(), dates, order))], FILE, { type: "application/pdf" }); };
  let ready = new Promise(r => setTimeout(r, 300)).then(make);
  ready.catch(e => console.error(e));
  data.listShare().then(l => { link = l; }).catch(e => console.error(e));
  const sent = () => link?.save(liveItems(), dates).catch(e => console.error(e));
  button.onclick = async () => {
    if (!file) { try { await ready; } catch { toast("Couldn’t make the list. Try again."); return; } }
    const name = await myName();
    const text = link ? `${name} shared a shopping list with you, for 24 hours. Open it in Kitchen: ${data.shareUrl(link.token)}` : undefined;
    if (navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file], title: "Shopping list", ...(text ? { text } : {}) }).then(sent)
        .catch(e => { if (e.name === "NotAllowedError") toast("Ready. Tap Share again."); else if (e.name !== "AbortError") toast("Couldn’t share. Try again."); });
    } else {
      const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = FILE; a.click();
      if (text) { await navigator.clipboard?.writeText(data.shareUrl(link.token)).catch(() => {}); sent(); toast("Saved the PDF. Link copied: it works for 24 hours."); }
      else toast("Saved the list as a PDF.");
    }
  };
}
