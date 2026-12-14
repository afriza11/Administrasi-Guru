# Administrasi Guru

Aplikasi web administrasi guru untuk sekolah: login pengguna, jurnal harian pembelajaran,
daftar hadir, nilai siswa, foto kegiatan belajar, guru wali (penanganan siswa), budaya positif,
dan master data siswa.

Backend **Node.js murni tanpa dependensi eksternal**, database **SQLite** bawaan Node
(`node:sqlite`), frontend HTML/CSS/JavaScript.

## Kebutuhan

- **Node.js 22 atau lebih baru** (wajib - menggunakan modul bawaan `node:sqlite`)
- Browser modern
- Tidak perlu `npm install` - proyek ini tidak punya dependensi npm

## Instalasi

```bash
# 1. Clone repositori
git clone https://github.com/afriza11/Administrasi-Guru.git
cd Administrasi-Guru

# 2. Buat akun pengguna pertama (pilih salah satu)
node seed.js                      # akun demo: admin@example.com / Admin123
# atau
node manage.js add guru@sekolah.id "Nama Guru" "KataSandi"

# 3. Jalankan server
node server.js                    # atau: npm start
```

Buka **http://localhost:3000** di browser lalu login.

Database (`data/app.db`) dan folder `uploads/` dibuat otomatis saat server pertama kali
dijalankan, dan skema/migrasi tabel dijalankan otomatis.

## Konfigurasi

Lewat variabel lingkungan (opsional):

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `3000` | Port server |
| `HOST` | semua interface | Set `127.0.0.1` bila di belakang reverse proxy (nginx/Caddy) |

Contoh: `PORT=8080 HOST=127.0.0.1 node server.js`

## Kelola pengguna

```bash
node manage.js list
node manage.js add    <email> <nama> <password>
node manage.js edit   <email> <namaBaru>
node manage.js passwd <email> <passwordBaru>
node manage.js delete <email>
node manage.js force-logout <email>
node manage.js show   <email>
```

## Data & backup

- `data/app.db` - database SQLite (seluruh data aplikasi)
- `uploads/` - foto yang diunggah pengguna

Cadangkan kedua lokasi tersebut secara berkala, misalnya:

```bash
tar czf backup-$(date +%F).tgz data uploads
```

## Menjalankan sebagai service (opsional, Linux/VPS)

Contoh unit systemd `/etc/systemd/system/aplikasi-guru.service`:

```ini
[Unit]
Description=Aplikasi Guru
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/aplikasi-guru
Environment=PORT=3000
Environment=HOST=127.0.0.1
ExecStart=/usr/bin/node server.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aplikasi-guru
```

Untuk HTTPS, arahkan reverse proxy (Caddy/nginx) ke `127.0.0.1:3000`.

## Catatan keamanan

- Jangan pernah meng-commit private key SSH, `.env`, atau file rahasia lain ke repositori
  (`.ppk` dan `.env` sudah masuk `.gitignore`).
- Ganti kata sandi akun demo bila dipakai di lingkungan nyata.
