/**
 * db.js - Pengaturan database SQLite untuk login.
 * Menggunakan node:sqlite (bawaan Node 22+), tanpa paket eksternal.
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const fs = require("node:fs");

// Folder untuk menyimpan file database
const dataDir = path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new DatabaseSync(path.join(dataDir, "app.db"));

// Pragma agar SQLite aman untuk akses bersamaan
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

// Tabel pengguna
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'guru',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Migrasi: tambahkan kolom role bila database lama belum memilikinya
{
  const cols = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  if (!cols.includes("role")) {
    db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'guru'");
  }
}

// Normalisasi role: hanya 'administrator' dan 'guru' yang sah.
// Role lama ('user' atau lainnya) diubah menjadi 'guru'.
db.exec("UPDATE users SET role = 'guru' WHERE role NOT IN ('administrator', 'guru')");

// Tabel sesi (token login)
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

// Tabel upaya login (untuk batas percobaan / anti brute force)
db.exec(`
  CREATE TABLE IF NOT EXISTS login_attempts (
    ip TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    last_attempt INTEGER NOT NULL
  );
`);

// Tabel barang masuk (Terima Barang)
db.exec(`
  CREATE TABLE IF NOT EXISTS terima_barang (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    no_dokumen TEXT,
    nama_barang TEXT NOT NULL,
    jumlah INTEGER NOT NULL DEFAULT 0,
    asal TEXT,
    catatan TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Tabel barang keluar (Kirim Barang)
db.exec(`
  CREATE TABLE IF NOT EXISTS kirim_barang (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    no_dokumen TEXT,
    nama_barang TEXT NOT NULL,
    jumlah INTEGER NOT NULL DEFAULT 0,
    tujuan TEXT,
    catatan TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Tabel dokumen lainnya
db.exec(`
  CREATE TABLE IF NOT EXISTS dokumen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenis TEXT NOT NULL,
    judul TEXT NOT NULL,
    catatan TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Tabel jurnal harian pembelajaran (halaman Jurnal)
// Setiap baris dimiliki oleh satu user (user_id) agar jurnal antar user terpisah.
db.exec(`
  CREATE TABLE IF NOT EXISTS jurnal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tanggal TEXT NOT NULL,
    jam_mulai TEXT NOT NULL,
    jam_selesai TEXT NOT NULL DEFAULT '',
    kelas TEXT NOT NULL,
    mapel TEXT NOT NULL,
    materi TEXT NOT NULL,
    hadir INTEGER NOT NULL DEFAULT 0,
    sakit INTEGER NOT NULL DEFAULT 0,
    izin INTEGER NOT NULL DEFAULT 0,
    alpa INTEGER NOT NULL DEFAULT 0,
    tugas TEXT,
    evaluasi TEXT,
    keterangan TEXT,
    detail TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Migrasi: tambahkan kolom user_id bila database lama belum memilikinya
{
  const cols = db.prepare("PRAGMA table_info(jurnal)").all().map((c) => c.name);
  if (!cols.includes("user_id")) {
    db.exec("ALTER TABLE jurnal ADD COLUMN user_id INTEGER");
  }
}

// Migrasi: kolom tunggal `jam` dipecah menjadi `jam_mulai` dan `jam_selesai`
{
  const cols = db.prepare("PRAGMA table_info(jurnal)").all().map((c) => c.name);
  if (cols.includes("jam") && !cols.includes("jam_mulai")) {
    db.exec("ALTER TABLE jurnal RENAME COLUMN jam TO jam_mulai");
  }
  if (!cols.includes("jam_selesai")) {
    db.exec("ALTER TABLE jurnal ADD COLUMN jam_selesai TEXT NOT NULL DEFAULT ''");
  }
  // Data lama hanya punya satu jam: isi jam selesai dengan nilai jam mulai.
  db.exec("UPDATE jurnal SET jam_selesai = jam_mulai WHERE jam_selesai = ''");
}

// Migrasi: kolom detail (daftar hadir per siswa, JSON) pada tabel jurnal
{
  const cols = db.prepare("PRAGMA table_info(jurnal)").all().map((c) => c.name);
  if (!cols.includes("detail")) {
    db.exec("ALTER TABLE jurnal ADD COLUMN detail TEXT");
  }
}

// Index agar pencarian jurnal per user cepat
db.exec("CREATE INDEX IF NOT EXISTS idx_jurnal_user ON jurnal(user_id)");

// Tabel master data mata pelajaran
db.exec(`
  CREATE TABLE IF NOT EXISTS mapel (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Materi per mata pelajaran (satu mapel memiliki satu atau lebih materi)
db.exec(`
  CREATE TABLE IF NOT EXISTS mapel_materi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mapel_id INTEGER NOT NULL,
    nama TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (mapel_id) REFERENCES mapel(id) ON DELETE CASCADE
  );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_mapel_materi_mapel ON mapel_materi(mapel_id)");

// Tabel master data siswa (halaman Master Data)
// Tabel master data siswa (halaman Master Data)
// NIS dibatasi UNIQUE (tidak boleh sama); NISN boleh duplikat.
db.exec(`
  CREATE TABLE IF NOT EXISTS siswa (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tahun TEXT NOT NULL,
    nis TEXT NOT NULL UNIQUE,
    nisn TEXT NOT NULL,
    nama TEXT NOT NULL,
    jk TEXT NOT NULL,
    kelas TEXT NOT NULL,
    tempat_lahir TEXT,
    tanggal_lahir TEXT,
    agama TEXT,
    alamat TEXT,
    nama_ayah TEXT,
    nama_ibu TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Migrasi: pastikan NIS punya batasan UNIQUE (NISN boleh duplikat).
// Bila tabel saat ini belum memilikinya, bangun ulang tabel tanpa kehilangan data.
{
  const hasUniqueNis = db.prepare("PRAGMA index_list(siswa)").all()
    .filter((i) => i.unique)
    .some((idx) => {
      const cols = db.prepare(`PRAGMA index_info(${idx.name})`).all().map((c) => c.name);
      return cols.length === 1 && cols[0] === "nis";
    });
  if (!hasUniqueNis) {
    db.exec(`
      BEGIN;
      CREATE TABLE siswa_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tahun TEXT NOT NULL,
        nis TEXT NOT NULL UNIQUE,
        nisn TEXT NOT NULL,
        nama TEXT NOT NULL,
        jk TEXT NOT NULL,
        kelas TEXT NOT NULL,
        tempat_lahir TEXT,
        tanggal_lahir TEXT,
        agama TEXT,
        alamat TEXT,
        nama_ayah TEXT,
        nama_ibu TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO siswa_new (id, tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu, created_at)
        SELECT id, tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu, created_at FROM siswa;
      DROP TABLE siswa;
      ALTER TABLE siswa_new RENAME TO siswa;
      COMMIT;
    `);
  }
}
// Tabel foto Kegiatan Belajar Mengajar (galeri Foto KBM)
db.exec(`
  CREATE TABLE IF NOT EXISTS foto_kbm (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tanggal TEXT,
    kelas TEXT,
    angkatan TEXT,
    mapel TEXT,
    materi TEXT,
    kegiatan TEXT,
    keterangan TEXT,
    file TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_foto_kbm_user ON foto_kbm(user_id);
`);

// Tabel penanganan/pembinaan siswa (halaman Guru Wali)
// Setiap baris dimiliki satu user (user_id). Nama & kelas disalin dari master
// data siswa saat record dibuat agar tetap valid meski master berubah.
db.exec(`
  CREATE TABLE IF NOT EXISTS penanganan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tanggal TEXT NOT NULL,
    siswa_id INTEGER,
    nama TEXT NOT NULL,
    kelas TEXT NOT NULL,
    aspek TEXT,
    permasalahan TEXT NOT NULL,
    arahan TEXT,
    batas_waktu TEXT,
    status TEXT NOT NULL DEFAULT 'Pemantauan',
    koordinasi TEXT,
    keterangan TEXT,
    file TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_penanganan_user ON penanganan(user_id);
`);

// Tabel Budaya Positif (halaman Budaya Positif, per-user)
// Setiap baris boleh memiliki satu foto (file) di uploads/budaya_positif/.
db.exec(`
  CREATE TABLE IF NOT EXISTS budaya_positif (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tanggal TEXT NOT NULL,
    kelas TEXT NOT NULL,
    angkatan TEXT,
    kegiatan TEXT NOT NULL,
    keterangan TEXT,
    file TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_budaya_positif_user ON budaya_positif(user_id);
`);

// Tabel Nilai (halaman Nilai, per-user)
// Mencatat penugasan/penilaian per kelas: tanggal, kelas, mapel, jenis,
// jumlah siswa terisi, dan rata-rata nilai.
db.exec(`
  CREATE TABLE IF NOT EXISTS nilai (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    tanggal TEXT NOT NULL,
    kelas TEXT NOT NULL,
    mapel TEXT NOT NULL,
    materi TEXT,
    jenis TEXT NOT NULL,
    terisi INTEGER NOT NULL DEFAULT 0,
    rata_rata REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_nilai_user ON nilai(user_id);
`);

// Migrasi: kolom detail (JSON daftar nilai per siswa) pada tabel nilai
{
  const cols = db.prepare("PRAGMA table_info(nilai)").all().map((c) => c.name);
  if (!cols.includes("detail")) {
    db.exec("ALTER TABLE nilai ADD COLUMN detail TEXT");
  }
}

// Migrasi: kolom materi (foto_kbm, nilai) dan angkatan (foto_kbm, budaya_positif)
{
  for (const tabel of ["foto_kbm", "nilai"]) {
    const cols = db.prepare(`PRAGMA table_info(${tabel})`).all().map((c) => c.name);
    if (!cols.includes("materi")) {
      db.exec(`ALTER TABLE ${tabel} ADD COLUMN materi TEXT`);
    }
  }
  for (const tabel of ["foto_kbm", "budaya_positif"]) {
    const cols = db.prepare(`PRAGMA table_info(${tabel})`).all().map((c) => c.name);
    if (!cols.includes("angkatan")) {
      db.exec(`ALTER TABLE ${tabel} ADD COLUMN angkatan TEXT`);
    }
  }
}

module.exports = db;
