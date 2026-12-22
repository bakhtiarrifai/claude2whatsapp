# report-bot

Layanan kirim bersama: **satu bot Telegram + satu nomor WhatsApp** untuk banyak report harian.
Tim (atau agent seperti Claude Code, Codex, Antigravity) cukup membuat *bundle* (file report + `manifest.json`)
lalu meng-upload-nya; report-bot yang mengirim ke grup yang sudah didaftarkan admin.

- **Untuk tim / agent:** baca [`AGENTS.md`](AGENTS.md). Buat bundle, lalu `client/rbot-upload.ps1` atau `client/rbot-upload.sh`.
- **Admin:** daftarkan report di `reports/<nama>.json` (contoh: `reports/_TEMPLATE.json.example`).

## Pasang (admin, di server)

Butuh: server Linux, Python 3, wa-studio dari repo ini yang sudah jalan (`deploy/podman/README.md`), dan bot Telegram.

```bash
ln -s ~/claude2whatsapp/report-bot ~/report-bot          # path yang dipakai skrip upload & systemd
mkdir -p ~/report-bot/{outbox,state,secrets,logs} && chmod 700 ~/report-bot/{outbox,state,secrets,logs}
printf 'TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n' "<token>" "<chat id admin>" > ~/report-bot/secrets/telegram.env
chmod 600 ~/report-bot/secrets/telegram.env
# wa-studio harus melihat outbox: tambahkan ke wa-studio.service ->  Environment=RBOT_OUTBOX=%h/report-bot/outbox
cp ~/report-bot/systemd/report-bot.* ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now report-bot.timer
cp ~/report-bot/reports/_TEMPLATE.json.example ~/report-bot/reports/demo.json   # isi tujuan test dulu
```

Folder `outbox/`, `state/`, `secrets/`, `logs/` dan `reports/*.json` tidak pernah di-commit (`.gitignore`).

```
report-bot/
├── bin/rbot              dispatcher + CLI (python3 stdlib)
├── reports/<nama>.json   tujuan live/test per report (admin)
├── outbox/<nama>/<id>/   bundle dari tim (manifest.json + file + READY)
├── state/<nama>/<id>/    status.json + penanda per item terkirim
├── secrets/telegram.env  token bot + chat admin (0600)
└── logs/rbot.log
```

| Perintah | Fungsi |
|----------|--------|
| `python3 bin/rbot reports` | Daftar report + tujuan |
| `python3 bin/rbot status [report]` | Status bundle |
| `python3 bin/rbot validate <dir>` | Cek bundle tanpa kirim |
| `python3 bin/rbot send <dir>` | Kirim sekarang |
| `systemctl --user list-timers` | `report-bot.timer`, tiap 2 menit |

Variabel lingkungan (opsional): `RBOT_HOME` (default folder ini), `RBOT_WA` (default `../deploy/podman/bin/wa`),
`RBOT_WA_LOCK` (default `$WA_DATA/.send.lock`, `WA_DATA` default `~/wa-studio-data`).

## Cara kerjanya

- **Tujuan hanya diatur admin.** Bundle menyebut nama report; grup tujuannya dari `reports/<nama>.json`. Mode `test` selalu ke chat uji.
- **Satu pengirim WhatsApp pada satu waktu.** Semua pengiriman WA memakai lock `$WA_DATA/.send.lock`; pengirim lain di server sebaiknya memakai lock yang sama (`flock`).
- **Idempotent.** Setiap item yang terkirim ditandai; percobaan ulang hanya mengirim yang belum.
- **WhatsApp terputus:** bundle menunggu sampai tersambung lagi (tidak dihitung sebagai gagal).
- **Gagal 3×:** ⚠️ ke chat admin (atau `alert_telegram` report). Setelah 20×, bundle berhenti dicoba.
- **Bundle READY lebih dari 36 jam:** tidak dikirim (`expired`).
- **Jangan masukkan data pribadi** (no HP, alamat, koordinat) ke teks report kecuali grup tujuan memang berhak melihatnya.
