# AGENTS.md: mengirim report lewat report-bot (untuk agy / agent lain)

Dokumen ini untuk **agent** (Antigravity/agy, Claude Code, Codex) dan developer yang membuat report harian, lalu ingin mengirimnya ke grup **Telegram** dan **WhatsApp** memakai bot bersama di server `report-server`.

Agent cukup **membuat bundle** dan **meng-upload**-nya. Pengiriman, urutan, jeda, kirim ulang, dan notifikasi gagal diurus report-bot.

## Aturan untuk agent (WAJIB)

1. **Jangan pernah meminta, menyimpan, atau menulis token bot, password, cookie, atau QR WhatsApp.** Agent tidak membutuhkannya. Token hanya ada di server.
2. **Agent tidak memilih tujuan kiriman.** Grup tujuan diatur admin di `reports/<report>.json`. Manifest hanya memilih `mode`, yaitu `test` (chat uji) atau `live` (grup report).
3. **Selalu kirim `mode: "test"` lebih dulu.** `live` hanya boleh dipakai setelah manusia (PIC) mengecek hasil tes di HP dan menyetujuinya.
4. **Satu bundle = satu kiriman.** Jangan meng-upload ulang bundle yang sama dengan id baru hanya karena "belum masuk". Cek dulu status: `ssh report-server python3 report-bot/bin/rbot status <report>`.
5. **Tidak boleh ada data pribadi** (no HP, NIK, alamat rumah, koordinat) di teks atau gambar, kecuali PIC report sudah menyatakan grup tujuan berhak menerimanya.
6. **Jangan mengubah file di server** di luar `report-bot/outbox/<report>/`.

## Kontrak bundle

Struktur folder lokal yang dibuat agent:

```
my-bundle/
├── manifest.json
├── summary.txt          # teks chat, UTF-8, ≤ 4000 karakter
├── infografis.png       # foto (tampil langsung di chat)
├── report.pdf           # dokumen
└── data.xlsx            # dokumen
```

`manifest.json`:

```json
{
  "report": "sales-daily",
  "mode": "test",
  "items": [
    { "type": "photo",    "file": "infografis.png", "caption": "" },
    { "type": "text",     "file": "summary.txt" },
    { "type": "document", "file": "report.pdf" },
    { "type": "document", "file": "data.xlsx" }
  ]
}
```

| Field | Wajib | Aturan |
|-------|-------|--------|
| `report` | ya | Sama persis dengan nama report yang didaftarkan admin: huruf kecil, angka, `-` |
| `mode` | ya | `test` atau `live` |
| `items` | ya | 1–10 item, dikirim **berurutan** |
| `items[].type` | ya | `photo` (.png/.jpg) · `text` (.txt UTF-8, 1–4000 karakter) · `document` (file apa saja) |
| `items[].file` | ya | Nama file **di dalam folder bundle**, tanpa subfolder, tanpa symlink, tidak diawali titik |
| `items[].caption` | tidak | ≤ 1000 karakter. Ditampilkan di Telegram; di WhatsApp diabaikan, jadi taruh teks penting di item `text` |
| `channels` | tidak | `["telegram"]`, `["whatsapp"]`, atau keduanya (default: semua yang dikonfigurasi) |

Batas ukuran file: **50 MB** (batas Telegram). Kalau `channels: ["whatsapp"]`, batasnya 90 MB.

Urutan yang disarankan (sama seperti report utama): **foto → teks → PDF → Excel**. Pesan pertama yang terlihat di grup sebaiknya foto ringkasan.

## Upload

Dari laptop Windows (butuh akses SSH ke `report-server`):

```powershell
powershell -File rbot-upload.ps1 -Report sales-daily -Bundle .\my-bundle
# opsional: -Id 2026-12-19_pagi   -SendNow (kirim sekarang, tanpa menunggu timer)
```

Dari Linux/macOS, atau langsung di report-server:

```bash
./rbot-upload.sh sales-daily ./my-bundle            # via ssh ke report-server
RBOT_SERVER=local ./rbot-upload.sh sales-daily ./my-bundle   # kalau job berjalan di report-server
```

Yang dilakukan skrip:

1. Meng-upload file ke folder sementara.
2. Memindahkannya ke `outbox/<report>/<id>/`.
3. **Memvalidasi** manifest dan file.
4. Membuat file `READY`.

Kalau validasi gagal, skrip berhenti dengan pesan `INVALID: …`. Perbaiki, lalu upload ulang dengan id baru.

Dispatcher berjalan **setiap 2 menit**. Bundle yang `READY` dikirim ke semua tujuan untuk mode itu.

## Cek hasil

```bash
ssh report-server python3 report-bot/bin/rbot status sales-daily
# waktu | report | bundle | state | mode | error
```

| State | Arti |
|-------|------|
| `pending` | Sebagian belum terkirim, dicoba lagi tiap 2 menit. Kalau WhatsApp sedang terputus, bundle menunggu sampai tersambung. |
| `done` | Semua item terkirim ke semua tujuan |
| `failed` | Gagal 20× berturut-turut; PIC dan admin dapat ⚠️ di Telegram |
| `invalid` | Bundle ditolak (lihat pesan error) |
| `expired` | READY lebih dari 36 jam sebelum bisa dikirim, jadi tidak dikirim supaya grup tidak menerima data basi |

Kirim ulang aman: item yang sudah terkirim ke suatu tujuan **tidak dikirim lagi**.

## Contoh: job harian yang dibuat agy

```text
1. Tarik/olah data → hitung KPI.
2. Tulis summary.txt (≤ 15 baris; angka utama, perubahan vs kemarin, per branch).
3. Render infografis.png (lebar 1080 px), report.pdf.
4. Tulis manifest.json (mode "test" sampai PIC menyetujui, lalu "live").
5. Jalankan rbot-upload.ps1 -Report <nama> -Bundle <folder> -Id <YYYY-MM-DD>.
6. Cek `rbot status <nama>` → done.
```

Pakai **id = tanggal data** (mis. `2026-12-19`). Dengan begitu, kalau job ikut jalan dua kali, upload kedua ditolak (folder sudah ada) dan grup tidak menerima laporan dobel.

## Mendaftarkan report baru (admin)

Minta admin report-bot, saat ini pemilik akun admin server, untuk:

1. Membuat `~/report-bot/reports/<nama>.json` dari `reports/_TEMPLATE.json.example`: tujuan `live`, tujuan `test`, PIC.
2. **Telegram:** masukkan bot ke grup tujuan, lalu cari chat id grup (`-100…`, lewat @RawDataBot).
3. **WhatsApp:** masukkan nomor bot ke grup tujuan, lalu cek nama persisnya: `~/claude2whatsapp/deploy/podman/bin/wa check "Nama Grup"`.
4. Memberi tim akses upload (SSH ke report-server), atau menjalankan job tim di report-server.
