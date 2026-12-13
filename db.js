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
    jam TEXT NOT NULL,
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

// Index agar pencarian jurnal per user cepat
db.exec("CREATE INDEX IF NOT EXISTS idx_jurnal_user ON jurnal(user_id)");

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

module.exports = db;
