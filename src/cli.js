#!/usr/bin/env node
// Scripted access to the running wa-studio daemon (inside the server container), for scheduled reports.
//   status [--qr /data/qr.png]   groups   history [n]
//   send <chat> <textfile>       send-file <chat> <file>...   check <chat>
import { readFileSync, writeFileSync } from "node:fs";
import { call, health } from "./client.js";

// Never let client.js spawn a second daemon: the container's own daemon is the only one. Wait for it instead.
for (let i = 0; !(await health()); i++) {
  if (i >= 60) { console.error("ERROR: wa-studio daemon not answering on 127.0.0.1"); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1000));
}

const [cmd, ...a] = process.argv.slice(2);
const out = (x) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
try {
  if (cmd === "status") {
    const s = await call("status");
    const qi = a.indexOf("--qr");
    if (s.qr_png && qi >= 0) { writeFileSync(a[qi + 1], Buffer.from(s.qr_png, "base64"), { mode: 0o600 }); s.qr_png = `saved to ${a[qi + 1]}`; }
    else if (s.qr_png) s.qr_png = "(present; use --qr <file>)";
    out(s);
  } else if (cmd === "groups") out(await call("groups"));
  else if (cmd === "history") out(await call("history", { limit: Number(a[0] ?? 10) }));
  else if (cmd === "check") out(await call("send", { chat: a[0], text: "x", dry_run: true }));
  else if (cmd === "send") out(await call("send", { chat: a[0], text: readFileSync(a[1], "utf8").trim() }));
  else if (cmd === "send-file") out(await call("send_file", { chat: a[0], files: a.slice(1) }));
  else { console.error("usage: status [--qr f] | groups | history [n] | check <chat> | send <chat> <textfile> | send-file <chat> <file>..."); process.exit(2); }
} catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); }
