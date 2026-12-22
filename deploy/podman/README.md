# wa-studio di server Linux (headless, Podman rootless)

Untuk report terjadwal: server menyala 24 jam, tanpa layar, mengirim ke grup WhatsApp dari nomor khusus.

## Yang perlu disiapkan

- Server Linux dengan Podman rootless dan `loginctl enable-linger $USER` (agar service user jalan tanpa login).
- Nomor WhatsApp **khusus** (mis. eSIM) yang aktif di WhatsApp Business di sebuah HP, dan sudah dimasukkan ke grup
  tujuan. HP perlu online minimal sekali per ~14 hari, kalau tidak WhatsApp memutus perangkat tertaut.
- Jangan pakai nomor pribadi: folder sesi (`WA_DATA`) memberi akses penuh ke akun itu.

## Pasang

```bash
git clone https://github.com/bakhtiarrifai/claude2whatsapp ~/claude2whatsapp
cd ~/claude2whatsapp
deploy/podman/bin/wa build                 # image localhost/wa-studio:current
cp deploy/podman/wa-studio.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now wa-studio
deploy/podman/bin/wa status --qr /data/qr.png   # QR tersimpan di $WA_DATA/qr.png (~/wa-studio-data)
```

Scan QR dari HP: WhatsApp Business → Perangkat tertaut → Tautkan perangkat. QR berganti tiap ~20 detik; ambil ulang
kalau kedaluwarsa. Setelah tertaut, `status` menunjukkan `"state": "ready"`.

## Kirim

File yang dikirim harus ada di `WA_FILES_DIR` (default `~/reports`, terlihat sebagai `/reports` di container).

```bash
W=deploy/podman/bin/wa
$W check "Nama Grup"                              # dry-run: cari & buka chat, tidak mengirim
$W send-file "Nama Grup" /reports/2026-12-18/infografis.png   # gambar saja -> foto inline
$W send "Nama Grup" /reports/2026-12-18/summary.txt           # teks dari file
$W send-file "Nama Grup" /reports/2026-12-18/report.pdf       # dokumen
$W history 10
```

Perilaku tambahan versi ini:
- Menunggu selama ada yang sedang mengetik/merekam di chat itu (maks `WA_STUDIO_QUIET_MAX_S`, default 180 detik).
- Batch berisi gambar saja dikirim lewat "Foto & video" (tampil sebagai foto, bukan dokumen/stiker).
- `WA_STUDIO_USER_AGENT` dipakai sebagai user agent browser (WhatsApp menolak "HeadlessChrome").
- File besar (mis. Excel 25 MB) diberi waktu upload sampai 5 menit.
- Popup tips WhatsApp Web (mis. "View recent calls…") ditutup otomatis sebelum mencari chat.
- Kotak ketik dikosongkan sepenuhnya sebelum mengetik; kalau masih ada draft sisa, pengiriman dibatalkan (tidak ada teks dobel).
- Batas bawaan tetap berlaku: jeda minimal 20 detik antar pesan, maksimal 30 pesan per jam.

### Mention di pesan teks

Tulis token di file teks yang dikirim dengan `send`:

| Token | Hasil |
|-------|-------|
| `@{all}` | mention "semua anggota" grup (semua dapat notifikasi) |
| `@{Nama Kontak}` | mention kontak dengan nama persis seperti di WhatsApp bot |
| `@{628123456789\|Nama}` | mention lewat nomor; nama tampilan dicari otomatis (cache 7 hari di `$WA_DATA/wa-names.json`), `Nama` dipakai kalau gagal |

Mention hanya bisa ke anggota grup. Kalau orangnya bukan anggota (atau di chat pribadi), token ditulis sebagai teks
biasa `@Nama` dan pesan tetap terkirim. Contoh: `cc @{628123456789|Budi} @{all}`. Simpan daftar nomor di server, bukan di repo.

### report-bot

Untuk banyak report/tim dengan satu bot Telegram + satu nomor WA, lihat [`report-bot/`](../../report-bot/README.md):
tim meng-upload bundle, admin yang menentukan grup tujuan.

## Catatan teknis

- Browser: `chrome-headless-shell` dari image Playwright (Chrome penuh crash di container rootless).
- `--user 0:0` = user server Anda di dalam user namespace (bukan root host). `--userns keep-id` sengaja tidak dipakai:
  pada image ini pembuatan container jadi lambat (menit) dan boros disk.
- `--network pasta:-4`: IPv4 saja; lewat IPv6 Chromium mendapat `ERR_NETWORK_CHANGED` di beberapa jaringan.
- Daemon hanya listen di 127.0.0.1 di dalam container; perintah dijalankan lewat `podman exec`.
