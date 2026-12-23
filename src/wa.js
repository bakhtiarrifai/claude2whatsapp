// WhatsApp Web driver: reads the screen and clicks the same controls a person would. One action at a time; the
// caller (core.js) serialises calls and enforces the sending pace.
import { getWaPage } from "./browser.js";
import { join } from "node:path";
import { HOME } from "./config.js";

const SEL = {
  qr: 'canvas[aria-label*="QR"], div[data-ref] canvas',
  side: "#side",
  chatList: "#pane-side",
  search: '#side input[role="textbox"], #side [contenteditable="true"][role="textbox"], #side input[type="text"]',
  // Each chat row has the chat name as its first span[title]; a later one holds the last-message preview.
  rows: '#pane-side [role="row"]',
  header: "#main header",
  composer: '#main footer [contenteditable="true"]',
  // Every message bubble carries a data-id; ours has a status label (aria-label "Sent", "Delivered", "Read").
  messages: "#main [role=\"row\"] [data-id]",
};

export class WaError extends Error {}

// WhatsApp wraps some names in bidi marks (U+202A..U+202E, U+2066..U+2069); they are invisible, so ignore them.
const norm = (s) => String(s ?? "").normalize("NFC").replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, "").replace(/\s+/g, " ").trim();
const same = (a, b) => norm(a).toLocaleLowerCase() === norm(b).toLocaleLowerCase();

// "ready" (chats loaded), "qr" (needs linking), "loading", or "offline" (no WhatsApp tab could be opened).
export async function state(page) {
  return page.evaluate((sel) => {
    if (document.querySelector(sel.chatList)) return "ready";
    if (document.querySelector(sel.qr)) return "qr";
    return "loading";
  }, SEL);
}

async function waitState(page, ms = 45000) {
  const end = Date.now() + ms;
  let s = await state(page);
  while (s === "loading" && Date.now() < end) {
    await page.waitForTimeout(500);
    s = await state(page);
  }
  return s;
}

export async function status() {
  const page = await getWaPage();
  const s = await waitState(page);
  const out = { state: s };
  if (s === "qr") {
    out.hint = "Scan QR di jendela browser WhatsApp Studio: WhatsApp di HP → Perangkat tertaut → Tautkan perangkat.";
    const qr = page.locator(SEL.qr).first();
    out.qr_png = (await qr.screenshot({ timeout: 5000 }).catch(() => null))?.toString("base64") ?? null;
  }
  if (s === "loading") out.hint = "WhatsApp Web belum selesai memuat. Coba lagi sebentar lagi.";
  return out;
}

async function readyPage() {
  const page = await getWaPage();
  const s = await waitState(page);
  if (s === "qr") throw new WaError("WhatsApp belum ditautkan. Jalankan `npm run login` (atau buka panel) lalu scan QR dari HP.");
  if (s !== "ready") throw new WaError("WhatsApp Web belum siap (masih memuat). Coba lagi sebentar lagi.");
  return page;
}

async function clearSearch(page) {
  for (const sel of ['#wa-popovers-bucket [aria-label="Close"]', '#wa-popovers-bucket [aria-label="Tutup"]', '#wa-popovers-bucket button']) {
    const x = page.locator(sel).first();
    if (await x.count().catch(() => 0)) { await x.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(300); }
  }
  const box = page.locator(SEL.search).first();
  await box.click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await page.keyboard.press("Backspace");
  return box;
}

async function visibleTitles(page) {
  return page.$$eval(SEL.rows, (rows) => [...new Set(rows.map((r) => r.querySelector("span[title]")?.getAttribute("title")).filter(Boolean))]);
}

// Opens the chat whose name matches exactly (ignoring case and extra spaces). Never picks a "close enough" chat.
async function openChat(page, name) {
  const box = await clearSearch(page);
  await box.pressSequentially(norm(name), { delay: 40 });
  await page.waitForTimeout(1500);
  const titles = await visibleTitles(page);
  const hits = titles.filter((t) => same(t, name));
  if (hits.length === 0) {
    await clearSearch(page);
    // Names sharing a word with the request first; the rest are often just "groups in common".
    const words = norm(name).toLocaleLowerCase().split(" ");
    const near = titles.filter((t) => words.some((w) => norm(t).toLocaleLowerCase().includes(w)));
    throw new WaError(`Chat "${name}" tidak ditemukan. Nama yang mirip: ${(near.length ? near : titles).slice(0, 8).join(", ") || "(tidak ada)"}.`);
  }
  if (hits.length > 1) {
    await clearSearch(page);
    throw new WaError(`Ada ${hits.length} chat bernama "${name}". Ganti nama salah satunya di WhatsApp supaya tidak salah kirim.`);
  }
  // Click the name element itself: search results keep re-rendering, so "the n-th row" can be a different chat
  // by the time the click lands. The header check below still guards against any wrong chat.
  await page.locator(SEL.rows).locator(`span[title=${JSON.stringify(hits[0])}]`).first().click();
  await page.locator(SEL.composer).first().waitFor({ timeout: 15000 });
  const header = norm(await page.locator(SEL.header).first().innerText());
  if (!header.toLocaleLowerCase().includes(norm(hits[0]).toLocaleLowerCase())) {
    throw new WaError(`Chat yang terbuka bukan "${name}" (judul: ${header.slice(0, 60)}). Pesan tidak dikirim.`);
  }
  await clearSearch(page);
  return hits[0];
}

// Types the text (Shift+Enter between lines), sends it with Enter, then waits until WhatsApp shows it as sent.
// dryRun stops after opening and checking the chat.
const TYPING = /(typing|mengetik|recording|merekam)/i;
async function waitQuiet(page) {
  const max = Number(process.env.WA_STUDIO_QUIET_MAX_S ?? 180) * 1000, t0 = Date.now();
  let waited = 0;
  while (Date.now() - t0 < max) {
    const sub = await page.locator("#main header").first().innerText().catch(() => "");
    if (!TYPING.test(sub)) break;
    await page.waitForTimeout(5000); waited += 5;
  }
  return waited;
}

const MENTION = /@\{([^{}]{1,80})\}/g;
const NAMES_FILE = join(HOME, "wa-names.json");  // number -> display name cache
async function lookupName(page, num) {
  const fs = await import("node:fs");
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(NAMES_FILE, "utf8")); } catch {}
  const hit = cache[num];
  if (hit && Date.now() - hit.t < 7 * 864e5) return hit.name;
  const box = page.locator(SEL.search).first();
  await box.click();
  for (let k = 0; k < 8; k++) {
    await page.keyboard.press("Control+A"); await page.keyboard.press("Backspace");
    if (!(await box.innerText().catch(() => "")).trim()) break;
    await page.waitForTimeout(200);
  }
  if ((await box.innerText().catch(() => "")).trim()) throw new Error("compose box could not be cleared (draft left)");
  await page.keyboard.type(num.replace(/^62/, ""), { delay: 25 });
  await page.waitForTimeout(3000);
  // results come in sections ("Chats", "Contacts", then "Groups in common", "Messages"): keep only contact/chat hits
  const titles = await page.evaluate(() => {
    const out = []; let keep = true;
    for (const e of document.querySelectorAll("#pane-side *")) {
      if (e.childElementCount) continue;
      const t = (e.innerText || "").trim();
      if (/^(chats|contacts|chat|kontak)$/i.test(t)) keep = true;
      else if (/^(groups in common|grup yang sama|messages|pesan|groups|grup)$/i.test(t)) keep = false;
      else if (keep && e.getAttribute("title") && e.closest("[role=listitem], [role=row], [role=gridcell]")) out.push(e.getAttribute("title"));
    }
    return out;
  });
  await clearSearch(page);
  const uniq = [...new Set(titles)];
  const name = uniq.length === 1 ? uniq[0] : null;      // ambiguous or not found -> no mention
  cache[num] = { name, t: Date.now(), cand: uniq.slice(0, 3) };
  fs.writeFileSync(NAMES_FILE, JSON.stringify(cache), { mode: 0o600 });
  return name;
}
async function typeMention(page, tok, names) {
  const [key, fallback] = tok.split("|").map((x) => x.trim());
  const isAll = key === "all", isNum = /^62\d{7,13}$/.test(key);
  const label = isAll ? "all" : isNum ? (names[key] || null) : key;
  if (!label) { await page.keyboard.insertText("@" + (fallback || key)); return false; }
  const query = isAll ? "all" : label.split(/\s+/)[0];   // a space closes the mention list: search by the first word, pick the exact name
  await page.keyboard.type("@" + query, { delay: 40 });
  // Contacts without a profile photo carry an icon whose text ("ic-person-filled") comes before the name in
  // textContent, so match the visible innerText exactly. Big groups can take a moment to fill the list: wait up to 4 s.
  const sel = isAll ? 'button:has([data-testid="mention-all-list-item"])' : 'button:has([data-testid="contact-mention-list-item"])';
  let btn = null;
  for (const t0 = Date.now(); Date.now() - t0 < 4000; await page.waitForTimeout(250)) {
    const items = page.locator(sel);
    if (isAll) { if (await items.count()) { btn = items.first(); break; } continue; }
    const texts = await items.evaluateAll((els) => els.map((e) => (e.innerText || "").trim()));
    const i = texts.findIndex((x) => x === label || x.split("\n")[0].trim() === label);
    if (i >= 0) { btn = items.nth(i); break; }
  }
  if (btn) { await btn.click({ timeout: 5000 }); await page.waitForTimeout(400); return true; }
  for (let i = 0; i < query.length; i++) await page.keyboard.press("Backspace");   // keep the "@", type the rest as text
  // Escape only closes an open mention list; with no list (private chat) it would close the chat itself
  if (await page.locator('[data-testid="contact-mention-list-item"], [data-testid="mention-all-list-item"]').count()) await page.keyboard.press("Escape").catch(() => {});
  await page.keyboard.insertText(isAll ? "all" : (fallback || label));
  return false;
}

export async function send(name, text, { dryRun = false } = {}) {
  const page = await readyPage();
  const names = {};
  for (const m of String(text).matchAll(MENTION)) { const k = m[1].split("|")[0].trim(); if (/^62\d{7,13}$/.test(k) && !(k in names)) names[k] = await lookupName(page, k); }
  const chat = await openChat(page, name);
  if (dryRun) return { chat, status: "dry-run: chat ditemukan dan dibuka, tidak ada yang diketik atau dikirim", mentions_resolved: Object.values(names).filter(Boolean).length, mentions_unresolved: Object.values(names).filter((x) => !x).length };
  const waitedTyping = await waitQuiet(page);
  const composer = page.locator(SEL.composer).first();
  await composer.click();
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  let mentioned = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i) await page.keyboard.press("Shift+Enter");
    let last = 0;
    for (const m of lines[i].matchAll(MENTION)) {
      if (m.index > last) await page.keyboard.insertText(lines[i].slice(last, m.index));
      if (await typeMention(page, m[1], names)) mentioned++;
      last = m.index + m[0].length;
    }
    if (lines[i].slice(last)) await page.keyboard.insertText(lines[i].slice(last));
  }
  const typed = norm(await composer.innerText());
  if (!typed) throw new WaError("Kotak pesan tetap kosong setelah mengetik. Pesan tidak dikirim.");
  await page.keyboard.press("Enter");

  // Sent = a new message of ours whose status label (Pending → Sent → Delivered → Read) has moved past pending.
  const end = Date.now() + 30000;
  let tick = "pending";
  while (Date.now() < end) {
    await page.waitForTimeout(700);
    const r = await page.evaluate(([sel, probe]) => {
      // The message list is virtualised, so counting bubbles is unreliable. Find ours among the newest few by its
      // text and status label (only our own messages have one); a reply may already have arrived below it.
      const STATUS = /^(pending|sent|delivered|read|menunggu|terkirim|diterima|dibaca)$/;
      const labelsOf = (e) => [...e.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label").trim().toLowerCase());
      const mine = [...document.querySelectorAll(sel)].slice(-6).reverse()
        .find((e) => e.innerText.replace(/\s+/g, " ").includes(probe) && labelsOf(e).some((l) => STATUS.test(l)));
      if (!mine) return null;
      const labels = labelsOf(mine);
      if (labels.some((l) => /^(read|dibaca)$/.test(l))) return "read";
      if (labels.some((l) => /^(delivered|diterima)$/.test(l))) return "delivered";
      if (labels.some((l) => /^(sent|terkirim)$/.test(l))) return "sent";
      return "pending";
    }, [SEL.messages, norm(lines.map((l) => l.split(MENTION)[0]).find((l) => l.trim().length >= 8) ?? "").slice(0, 60)]);
    if (r) tick = r;
    if (r && r !== "pending") break;
  }
  const left = norm(await composer.innerText().catch(() => ""));
  if (left) throw new WaError("Pesan masih ada di kotak ketik setelah Enter; WhatsApp tidak mengirimnya. Cek jendela browser.");
  return { chat, status: tick, waited_typing_s: waitedTyping, mentions: mentioned };
}

// Attachments: the "+" (Attach) button in the chat footer opens a menu whose "Document" entry owns a hidden
// <input type=file accept="*">. Documents keep their file name and are not recompressed, so PPTX/PDF/XLSX go as-is.
const ATTACH = [
  '#main footer [aria-label="Attach"]', '#main footer [title="Attach"]', '#main footer [aria-label="Lampirkan"]',
  '#main footer button:has(span[data-icon="plus-rounded"])', '#main footer button:has(span[data-icon="plus"])',
  '#main footer span[data-icon="attach-menu-plus"]', '#main footer span[data-icon="clip"]',
].join(", ");
const PREVIEW_SEND = [
  'div[role="button"][aria-label^="Send "]', 'div[role="button"][aria-label^="Kirim "]', // "Send 2 selected"
  'div[role="button"][aria-label="Send"]', 'div[role="button"][aria-label="Kirim"]',
  'span[data-icon="send"]', 'span[data-icon="wds-ic-send-filled"]',
].join(", ");

// Sends files as WhatsApp documents to one chat (same exact-name and header checks as send). Waits until a bubble
// with each file name shows a status past "pending" (upload done).
export async function sendFiles(name, paths, { dryRun = false } = {}) {
  const { basename } = await import("node:path");
  const page = await readyPage();
  const chat = await openChat(page, name);
  if (dryRun) return { chat, status: "dry-run: chat ditemukan dan dibuka, tidak ada file yang dikirim" };
  const waitedTyping = await waitQuiet(page);
  const media = paths.every((x) => /\.(png|jpe?g|webp)$/i.test(x));
  try {
    await page.locator(ATTACH).first().click({ timeout: 8000 });
    await page.waitForTimeout(800);
    const input = page.locator('input[type="file"][accept="*"]').first();
    if (media) {
      // Photos are not pre-rendered inputs: the "Photos & videos" menu item opens a file chooser (inline photo, not document/sticker).
      const item = page.locator('[role="menuitem"][aria-label="Photos & videos"], [role="menuitem"][aria-label="Foto & video"], [role="menuitem"][aria-label="Foto & Video"]').first();
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 10000 }), item.click({ timeout: 8000 })]);
      await chooser.setFiles(paths, { timeout: 300000 });
    } else if (await input.count()) {
      await input.setInputFiles(paths, { timeout: 300000 });
    } else {
      const item = page.locator('[role="menuitem"][aria-label="Document"], [role="menuitem"][aria-label="Dokumen"]').first();
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 10000 }), item.click({ timeout: 8000 })]);
      await chooser.setFiles(paths, { timeout: 300000 });
    }
    const sendBtn = page.locator(PREVIEW_SEND).last();
    await sendBtn.waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(800);
    await sendBtn.click();
  } catch (e) {
    await page.screenshot({ path: `${process.env.HOME}/.wa-studio/last-file-error.png` }).catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    // Leaving the preview asks "Discard selection?"; confirm it so the chat is usable again (nothing is sent).
    await page.locator('[role="dialog"]').getByRole("button", { name: /^(Discard|Buang)$/ }).click({ timeout: 3000 }).catch(() => {});
    throw new WaError(`Gagal melampirkan/mengirim file (${e.message.split("\n")[0]}). Screenshot: ~/.wa-studio/last-file-error.png`);
  }
  if (media) { await page.waitForTimeout(12000); return { chat, files: paths.map((x) => basename(x)), status: "photo sent", waited_typing_s: waitedTyping }; }
  const names = paths.map((p) => basename(p));
  const end = Date.now() + 120000;
  let ticks = {};
  while (Date.now() < end) {
    await page.waitForTimeout(1000);
    ticks = await page.evaluate(([sel, probes]) => {
      const STATUS = /^(pending|sent|delivered|read|menunggu|terkirim|diterima|dibaca)$/;
      const labelsOf = (e) => [...e.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label").trim().toLowerCase());
      const recent = [...document.querySelectorAll(sel)].slice(-10);
      const out = {};
      for (const p of probes) {
        const mine = recent.reverse().find((e) => e.innerText.includes(p) && labelsOf(e).some((l) => STATUS.test(l)));
        recent.reverse();
        if (!mine) { out[p] = null; continue; }
        const l = labelsOf(mine);
        out[p] = l.some((x) => /^(read|dibaca)$/.test(x)) ? "read" : l.some((x) => /^(delivered|diterima)$/.test(x)) ? "delivered"
          : l.some((x) => /^(sent|terkirim)$/.test(x)) ? "sent" : "pending";
      }
      return out;
    }, [SEL.messages, names]);
    if (Object.values(ticks).every((t) => t && t !== "pending")) break;
  }
  return { chat, files: names, status: ticks };
}

// Group names, from WhatsApp's own "Groups" filter while scrolling the chat list.
export async function groups() {
  const page = await readyPage();
  await clearSearch(page);
  const chip = page.locator("#side button, #side [role='tab']").filter({ hasText: /^\s*(Groups|Grup)(\s|\d|$)/ }).first();
  const filtered = await chip.click({ timeout: 4000 }).then(() => true, () => false);
  await page.waitForTimeout(1200);
  const names = new Set();
  const pane = page.locator(SEL.chatList);
  for (let i = 0; i < 60; i++) {
    const before = names.size;
    for (const t of await visibleTitles(page)) names.add(t);
    const atEnd = await pane.evaluate((el) => {
      const at = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
      el.scrollTop += el.clientHeight * 0.8;
      return at;
    });
    await page.waitForTimeout(400);
    if (atEnd && names.size === before) break;
  }
  await pane.evaluate((el) => (el.scrollTop = 0));
  if (filtered) {
    await page.locator("#side button, #side [role='tab']").filter({ hasText: /^\s*(All|Semua)\s*$/ }).first().click({ timeout: 4000 }).catch(() => {});
  }
  return {
    groups: [...names].sort((a, b) => a.localeCompare(b)),
    note: filtered ? undefined : "Filter Grup tidak ditemukan; daftar ini berisi semua chat, bukan hanya grup.",
  };
}
