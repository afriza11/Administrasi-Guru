# Administrasi Guru

Aplikasi web administrasi guru untuk sekolah: login pengguna, jurnal harian pembelajaran,
daftar hadir, nilai siswa, foto kegiatan belajar, guru wali (penanganan siswa), budaya positif,
dan master data siswa.

Backend **Rust** (axum + SQLite lewat rusqlite), frontend HTML/CSS/JavaScript.

## Kebutuhan

- **Rust toolchain** (cargo & rustc) - https://rustup.rs
- Browser modern

## Instalasi

```bash
# 1. Clone repositori
git clone https://github.com/afriza11/Administrasi-Guru.git
cd Administrasi-Guru

# 2. Build
cargo build --release

# 3. Buat akun pengguna pertama (pilih salah satu)
cargo run --release -- seed        # akun demo: admin@example.com / Admin123
# atau
cargo run --release -- user add guru@sekolah.id "Nama Guru" "KataSandi"

# 4. Jalankan server
cargo run --release               # atau: ./target/release/aplikasi-guru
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

Contoh: `PORT=8080 HOST=127.0.0.1 ./target/release/aplikasi-guru`

## Kelola pengguna

```bash
./target/release/aplikasi-guru user list
./target/release/aplikasi-guru user add    <email> <nama> <password> [role]
./target/release/aplikasi-guru user edit   <email> <namaBaru>
./target/release/aplikasi-guru user role   <email> <roleBaru>
./target/release/aplikasi-guru user passwd <email> <passwordBaru>
./target/release/aplikasi-guru user delete <email>
./target/release/aplikasi-guru user force-logout <email>
./target/release/aplikasi-guru user show   <email>
```

Role yang tersedia: `guru` dan `administrator`.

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
ExecStart=/opt/aplikasi-guru/target/release/aplikasi-guru
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aplikasi-guru
```

Untuk HTTPS, arahkan reverse proxy (Caddy/nginx) ke `127.0.0.1:3000`.
